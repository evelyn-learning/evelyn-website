// School workspace — pure rules (no database, no request). Design:
// docs/superpowers/specs/2026-12-09-school-workspace-design.md.
//
// A school is an institution account: its email domains, a plan, a list of
// members. Anyone signs in with Google; who they are in the school comes
// from the member list, never from the domain alone (students and teachers
// share a domain).
import { createHmac, randomInt, timingSafeEqual } from 'crypto';

export const SCHOOL_TOOLS = ['plagiarism', 'essay'] as const;
export type SchoolTool = (typeof SCHOOL_TOOLS)[number];
export const SCHOOL_TOOL_LABELS: Record<SchoolTool, string> = {
  plagiarism: 'Plagiarism & AI Detection',
  essay: 'AI Essay Scoring',
};

export const SCHOOL_ROLES = ['admin', 'teacher'] as const;
export type SchoolRole = (typeof SCHOOL_ROLES)[number];
export const MEMBER_STATUSES = ['active', 'pending', 'removed'] as const;
export type MemberStatus = (typeof MEMBER_STATUSES)[number];

// `personal` is one person's own account (Praveen 12-11): no pilot, no
// licence, a balance of checks bought in packs. It is stored as a school
// with a single member so that sign-in, the tools and the counting are the
// same code.
export const SCHOOL_PLANS = ['pilot', 'licensed', 'suspended', 'personal'] as const;
export type SchoolPlan = (typeof SCHOOL_PLANS)[number];

export const DEFAULT_PILOT_DAYS = 30;
/** A pilot stops at this many checks; a licence is unlimited (Praveen 12-09). */
export const DEFAULT_PILOT_CHECK_CEILING = 2000;
/** Licensed schools are never blocked; past this we get an alert. About where
 *  a $4 student costs more in model spend than the school pays. */
export const FAIR_USE_CHECKS_PER_STUDENT_PER_YEAR = 100;
export const DEFAULT_RETENTION_DAYS = 30;

/** The one pack an individual can buy (Praveen 12-11): no subscription. */
export const PERSONAL_PACK = { id: 'checks-20', checks: 20, usd: 5 } as const;
export const PERSONAL_PACK_LABEL = `${PERSONAL_PACK.checks} checks for $${PERSONAL_PACK.usd}`;
export const RETENTION_CHOICES = [0, 7, 30, 90, 365] as const;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function emailDomain(email: string): string {
  const at = email.lastIndexOf('@');
  return at < 0 ? '' : normalizeEmail(email.slice(at + 1));
}

export function normalizeDomain(domain: string): string {
  return domain.trim().toLowerCase().replace(/^@/, '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
}

/** Free mail hosts can never be a school's domain: everyone would match. */
const PUBLIC_MAIL = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'yahoo.com', 'icloud.com', 'live.com', 'aol.com', 'proton.me', 'protonmail.com']);
export function isUsableSchoolDomain(domain: string): boolean {
  const d = normalizeDomain(domain);
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) && !PUBLIC_MAIL.has(d);
}

// ── Plan state ────────────────────────────────────────────────────────────

export interface PlanFacts {
  plan: SchoolPlan;
  pilotDays: number;
  /** Set at the first sign-in of any member, not when we create the school. */
  pilotStartedAt?: Date | null;
  pilotCheckCeiling: number;
  licensedUntil?: Date | null;
  /** Checks run since the pilot started (pilot), or ever (personal) — ignored for a licence. */
  checksUsed: number;
  /** Personal accounts: checks bought so far. */
  credits?: number;
}

export type AccessState =
  | { ok: true; plan: 'pilot'; daysLeft: number; checksLeft: number }
  | { ok: true; plan: 'licensed'; until: Date | null }
  | { ok: true; plan: 'personal'; checksLeft: number }
  | { ok: false; reason: 'suspended' | 'pilot_ended' | 'pilot_checks_used' | 'licence_ended' | 'no_checks' };

export function pilotEndsAt(f: Pick<PlanFacts, 'pilotStartedAt' | 'pilotDays'>): Date | null {
  if (!f.pilotStartedAt) return null;
  return new Date(f.pilotStartedAt.getTime() + f.pilotDays * 86_400_000);
}

export function accessState(f: PlanFacts, now: Date = new Date()): AccessState {
  if (f.plan === 'suspended') return { ok: false, reason: 'suspended' };
  if (f.plan === 'personal') {
    const left = Math.max(0, (f.credits ?? 0) - f.checksUsed);
    return left > 0 ? { ok: true, plan: 'personal', checksLeft: left } : { ok: false, reason: 'no_checks' };
  }
  if (f.plan === 'licensed') {
    if (f.licensedUntil && f.licensedUntil.getTime() < now.getTime()) return { ok: false, reason: 'licence_ended' };
    return { ok: true, plan: 'licensed', until: f.licensedUntil ?? null };
  }
  const ends = pilotEndsAt(f);
  if (ends && ends.getTime() < now.getTime()) return { ok: false, reason: 'pilot_ended' };
  const checksLeft = f.pilotCheckCeiling - f.checksUsed;
  if (checksLeft <= 0) return { ok: false, reason: 'pilot_checks_used' };
  const daysLeft = ends ? Math.max(0, Math.ceil((ends.getTime() - now.getTime()) / 86_400_000)) : f.pilotDays;
  return { ok: true, plan: 'pilot', daysLeft, checksLeft };
}

export const ACCESS_MESSAGES: Record<Exclude<AccessState, { ok: true }>['reason'], string> = {
  suspended: 'This school account is paused. Please contact Evelyn Learning.',
  pilot_ended: 'Your school’s pilot has ended. Please contact Evelyn Learning to continue.',
  pilot_checks_used: 'Your school’s pilot has used all of its checks. Please contact Evelyn Learning to continue.',
  licence_ended: 'Your school’s licence has ended. Please contact Evelyn Learning to renew.',
  no_checks: `You have no checks left. Buy a pack (${PERSONAL_PACK_LABEL}) to continue.`,
};

/** When a saved result is deleted; null = do not save at all. */
export function resultExpiry(retentionDays: number, now: Date = new Date()): Date | null {
  if (!(retentionDays > 0)) return null;
  return new Date(now.getTime() + retentionDays * 86_400_000);
}

// ── Session cookie ────────────────────────────────────────────────────────
// A signed (not encrypted) value: nothing in it is secret, it only has to be
// unforgeable. Every request re-reads the member and the school from the
// database, so removing a member or pausing a school takes effect at once.

export const SCHOOL_COOKIE = 'evelyn_school';
export const SESSION_DAYS = 14;

export interface SchoolSessionPayload {
  /** SchoolMember id */
  m: string;
  /** School id */
  s: string;
  /** Expiry, ms since epoch */
  x: number;
}

function sign(body: string, secret: string): string {
  return createHmac('sha256', `school-session:${secret}`).update(body).digest('base64url');
}

export function encodeSession(payload: SchoolSessionPayload, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${sign(body, secret)}`;
}

export function decodeSession(value: string | undefined | null, secret: string, now: number = Date.now()): SchoolSessionPayload | null {
  if (!value) return null;
  const dot = value.lastIndexOf('.');
  if (dot <= 0) return null;
  const body = value.slice(0, dot);
  const a = Buffer.from(value.slice(dot + 1));
  const b = Buffer.from(sign(body, secret));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SchoolSessionPayload;
    if (typeof p.m !== 'string' || typeof p.s !== 'string' || typeof p.x !== 'number') return null;
    if (p.x < now) return null;
    return p;
  } catch {
    return null;
  }
}

/** The tool a generic model call belongs to, from the workspace page it came from. */
export function toolFromReferer(referer: string | null | undefined): SchoolTool | null {
  if (!referer) return null;
  try {
    const path = new URL(referer).pathname;
    if (path.startsWith('/schools/app/essay')) return 'essay';
    if (path.startsWith('/schools/app')) return 'plagiarism';
  } catch {
    /* not a URL */
  }
  return null;
}

/**
 * The paid tool a public (not signed-in) call came from, when it came from
 * that tool's product page. The browser gives one free check; this is the
 * backstop for a visitor who clears it (a private window, another browser):
 * a few free checks per connection per day.
 */
export const PUBLIC_FREE_CHECKS_PER_DAY = 3;
export const PUBLIC_FREE_LIMIT_MESSAGE =
  'The free checks for today have been used on this connection. Create a personal account at evelynlearning.com/account to keep going.';
export function publicPaidToolFromReferer(referer: string | null | undefined): SchoolTool | null {
  if (!referer) return null;
  try {
    const path = new URL(referer).pathname.replace(/\/+$/, '');
    if (path === '/products/plagiarism-detection') return 'plagiarism';
    if (path === '/products/essay-ai') return 'essay';
  } catch {
    /* not a URL */
  }
  return null;
}

export function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

// ── Sign-in by emailed code ───────────────────────────────────────────────
// For people whose Google account cannot be used (a district often blocks
// outside sign-ins on student accounts). A six-digit code, kept only as a
// keyed hash, good for a few minutes and a few guesses.

export const SIGN_IN_CODE_MINUTES = 15;
export const SIGN_IN_CODE_MAX_ATTEMPTS = 5;

export function isEmailAddress(v: string): boolean {
  return v.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
}

export function newSignInCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export function signInCodeHash(email: string, code: string, secret: string): string {
  return createHmac('sha256', `school-signin-code:${secret}`).update(`${normalizeEmail(email)}:${code.trim()}`).digest('base64url');
}

export function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// ── Pack purchases ────────────────────────────────────────────────────────

/** The part of a Stripe checkout session we read. */
export interface StripeSessionLike {
  id?: string;
  mode?: string;
  payment_status?: string;
  amount_subtotal?: number | null;
  currency?: string | null;
  livemode?: boolean;
  client_reference_id?: string | null;
  metadata?: Record<string, string> | null;
}

/**
 * How many checks a paid session buys for this account; 0 when it is not
 * paid, not ours, for another account, in the other mode, or not the pack's
 * price (a session made by hand with our metadata buys nothing).
 */
export function checksBoughtBy(session: StripeSessionLike, accountId: string, live: boolean): number {
  if (!session.id || session.mode !== 'payment' || session.payment_status !== 'paid') return 0;
  if (session.metadata?.kind !== 'personal_checks' || session.metadata?.pack_id !== PERSONAL_PACK.id) return 0;
  if (session.client_reference_id !== accountId || session.metadata?.account_id !== accountId) return 0;
  if (!!session.livemode !== live) return 0;
  if (session.amount_subtotal !== PERSONAL_PACK.usd * 100 || (session.currency || '').toLowerCase() !== 'usd') return 0;
  return PERSONAL_PACK.checks;
}
