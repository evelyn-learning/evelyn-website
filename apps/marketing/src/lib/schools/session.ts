// School workspace — the server side of a signed-in school member.
import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { randomBytes } from 'crypto';
import { connectDB } from '@core/db';
import { School, SchoolMember, SchoolUsage, type ISchool, type ISchoolMember } from '@/models/School';
import {
  ACCESS_MESSAGES, SCHOOL_COOKIE, SESSION_DAYS, accessState, decodeSession, emailDomain, encodeSession,
  normalizeEmail, type AccessState, type SchoolTool,
} from './core';

function sessionSecret(): string {
  const s = process.env.TOKEN_ENCRYPTION_KEY || process.env.NEXTAUTH_SECRET;
  if (!s) throw new Error('School sessions need TOKEN_ENCRYPTION_KEY (or NEXTAUTH_SECRET).');
  return s;
}

/** The apex and www are different hosts; the cookie has to be read on both. */
function cookieDomain(host: string | null): string | undefined {
  const h = (host || '').split(':')[0];
  return h === 'evelynlearning.com' || h.endsWith('.evelynlearning.com') ? '.evelynlearning.com' : undefined;
}

export function setSchoolCookie(res: NextResponse, host: string | null, memberId: string, schoolId: string) {
  const expires = Date.now() + SESSION_DAYS * 86_400_000;
  res.cookies.set(SCHOOL_COOKIE, encodeSession({ m: memberId, s: schoolId, x: expires }, sessionSecret()), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    domain: cookieDomain(host),
    expires: new Date(expires),
  });
}

export function clearSchoolCookie(res: NextResponse, host: string | null) {
  res.cookies.set(SCHOOL_COOKIE, '', { path: '/', domain: cookieDomain(host), expires: new Date(0) });
}

export interface SchoolContext {
  school: ISchool;
  member: ISchoolMember;
  access: AccessState;
  /** Checks since the pilot started (0 for a licence: not needed). */
  checksUsed: number;
}

async function loadContext(cookieValue: string | undefined): Promise<SchoolContext | null> {
  const payload = decodeSession(cookieValue, sessionSecret());
  if (!payload) return null;
  await connectDB();
  const member = await SchoolMember.findById(payload.m);
  if (!member || member.status !== 'active' || String(member.schoolId) !== payload.s) return null;
  const school = await School.findById(member.schoolId);
  if (!school) return null;
  const checksUsed =
    school.plan === 'pilot'
      ? await SchoolUsage.countDocuments({ schoolId: school._id, ...(school.pilotStartedAt ? { at: { $gte: school.pilotStartedAt } } : {}) })
      : school.plan === 'personal'
        ? await SchoolUsage.countDocuments({ schoolId: school._id })
        : 0;
  const access = accessState({
    plan: school.plan,
    pilotDays: school.pilotDays,
    pilotStartedAt: school.pilotStartedAt,
    pilotCheckCeiling: school.pilotCheckCeiling,
    licensedUntil: school.licensedUntil,
    checksUsed,
    credits: school.credits,
  });
  return { school, member, access, checksUsed };
}

/** For server components (pages). */
export async function currentSchoolContext(): Promise<SchoolContext | null> {
  const jar = await cookies();
  return loadContext(jar.get(SCHOOL_COOKIE)?.value);
}

/** For route handlers. */
export async function schoolContextFromRequest(req: NextRequest): Promise<SchoolContext | null> {
  const value = req.cookies.get(SCHOOL_COOKIE)?.value;
  if (!value) return null;
  return loadContext(value);
}

export type SchoolGate =
  | { kind: 'public' }
  | { kind: 'blocked'; response: NextResponse }
  | { kind: 'school'; ctx: SchoolContext; record: (count?: number) => Promise<void> };

/**
 * Put in front of a tool's API route. A visitor with no school session gets
 * the public demo behaviour (`public`: the caller applies its per-IP limits).
 * A school member skips those limits — a whole school shares one IP address
 * — and each check is counted against the school instead.
 */
export async function schoolGate(req: NextRequest, tool: SchoolTool, source: string): Promise<SchoolGate> {
  let ctx: SchoolContext | null = null;
  try {
    ctx = await schoolContextFromRequest(req);
  } catch (err) {
    console.error('[schools] session check failed:', err);
  }
  if (!ctx) return { kind: 'public' };
  if (!ctx.access.ok) {
    return { kind: 'blocked', response: NextResponse.json({ error: ACCESS_MESSAGES[ctx.access.reason] }, { status: 403 }) };
  }
  if (!ctx.school.tools.includes(tool)) {
    return { kind: 'blocked', response: NextResponse.json({ error: 'This tool is not part of your school’s plan.' }, { status: 403 }) };
  }
  // A personal account pays per check: a class set from Classroom is a
  // school feature, and one request there can run a whole class.
  if (isPersonal(ctx) && source === 'classroom') {
    return { kind: 'blocked', response: NextResponse.json({ error: 'Google Classroom import is part of school accounts.' }, { status: 403 }) };
  }
  const { school, member } = ctx;
  return {
    kind: 'school',
    ctx,
    record: async (count = 1) => {
      if (count <= 0) return;
      try {
        const at = new Date();
        await SchoolUsage.insertMany(Array.from({ length: count }, () => ({ schoolId: school._id, memberId: member._id, tool, source, at })));
      } catch (err) {
        console.error('[schools] usage record failed:', err);
      }
    },
  };
}

function isPersonal(ctx: SchoolContext): boolean {
  return ctx.school.plan === 'personal';
}

export type SignInResult =
  | { kind: 'member'; member: ISchoolMember; school: ISchool }
  | { kind: 'pending'; school: ISchool }
  | { kind: 'no_school' };

/**
 * Who is this Google account in the school workspace?
 * - On a school's member list and active → signed in. The pilot clock starts
 *   at the school's first sign-in.
 * - Not listed, but the email is on a school's domain → recorded as a pending
 *   request the school's admin can approve. The domain alone never grants
 *   access: students usually share it.
 */
export async function resolveSignIn(
  emailRaw: string,
  name: string | undefined,
  teacherId: string | null,
  opts: { personal?: boolean } = {}
): Promise<SignInResult> {
  await connectDB();
  const email = normalizeEmail(emailRaw);
  const now = new Date();
  const member = await SchoolMember.findOne({ email });
  if (member) {
    const school = await School.findById(member.schoolId);
    if (!school) return { kind: 'no_school' };
    if (member.status !== 'active') return member.status === 'pending' ? { kind: 'pending', school } : { kind: 'no_school' };
    member.lastLoginAt = now;
    if (!member.firstLoginAt) member.firstLoginAt = now;
    if (name && !member.name) member.name = name;
    if (teacherId) member.teacherId = teacherId as unknown as ISchoolMember['teacherId'];
    await member.save();
    if (school.plan === 'pilot' && !school.pilotStartedAt) {
      school.pilotStartedAt = now;
      await school.save();
    }
    return { kind: 'member', member, school };
  }
  // Signing in for a personal account: anyone may have one, whatever their
  // email's domain (a student on a school domain is not asking to join the
  // school's staff list).
  if (opts.personal) {
    const made = await createPersonalAccount(email, name, teacherId, now);
    return { kind: 'member', member: made.member, school: made.school };
  }
  const domain = emailDomain(email);
  const school = domain ? await School.findOne({ domains: domain }) : null;
  if (!school) return { kind: 'no_school' };
  await SchoolMember.create({ schoolId: school._id, email, name, role: 'teacher', status: 'pending', addedBy: 'self' });
  return { kind: 'pending', school };
}

/** The Teacher id history and Classroom calls must use for this member. */
export function memberTeacherId(ctx: SchoolContext): string | null {
  return ctx.member.teacherId ? String(ctx.member.teacherId) : null;
}

/** A personal account: a school row of plan `personal` with this one member. Nothing is kept by default. */
async function createPersonalAccount(email: string, name: string | undefined, teacherId: string | null, now: Date) {
  const school = await School.create({
    name: email,
    slug: `personal-${randomBytes(8).toString('hex')}`,
    domains: [],
    plan: 'personal',
    credits: 0,
    retentionDays: 0,
  });
  try {
    const member = await SchoolMember.create({
      schoolId: school._id, email, name, role: 'admin', status: 'active', addedBy: 'self',
      teacherId: teacherId || null, firstLoginAt: now, lastLoginAt: now,
    });
    return { school, member };
  } catch (err) {
    // Two sign-ins at once for the same new email: the unique index lets one
    // through. Drop this empty account and use the one that won.
    await School.deleteOne({ _id: school._id });
    const member = await SchoolMember.findOne({ email });
    const theirs = member ? await School.findById(member.schoolId) : null;
    if (!member || !theirs) throw err;
    return { school: theirs, member };
  }
}
