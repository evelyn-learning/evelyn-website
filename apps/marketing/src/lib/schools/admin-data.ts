// What the school admin page and our owner view both show. Counts only:
// no student work is read here.
import { connectDB } from '@core/db';
import { PersonalPurchase, School, SchoolMember, SchoolUsage, type ISchool } from '@/models/School';
import { accessState, pilotEndsAt, type AccessState } from './core';

export interface MemberRow {
  id: string;
  email: string;
  name: string;
  role: string;
  status: string;
  lastLoginAt: string | null;
  checksThisMonth: number;
  checksTotal: number;
}

export interface SchoolOverview {
  id: string;
  name: string;
  slug: string;
  domains: string[];
  plan: string;
  access: AccessState;
  pilotDays: number;
  pilotStartedAt: string | null;
  pilotEndsAt: string | null;
  pilotCheckCeiling: number;
  licensedUntil: string | null;
  licensedStudents: number | null;
  tools: string[];
  retentionDays: number;
  notes: string;
  checksThisMonth: number;
  checksTotal: number;
  byTool: Record<string, number>;
  lastActivityAt: string | null;
  members: MemberRow[];
}

const iso = (d?: Date | null) => (d ? new Date(d).toISOString() : null);

export async function schoolOverview(school: ISchool, now: Date = new Date()): Promise<SchoolOverview> {
  await connectDB();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const [members, perMember, byToolRows, last, pilotUsed] = await Promise.all([
    SchoolMember.find({ schoolId: school._id, status: { $ne: 'removed' } }).sort({ role: 1, email: 1 }).lean(),
    SchoolUsage.aggregate<{ _id: unknown; total: number; month: number }>([
      { $match: { schoolId: school._id } },
      { $group: { _id: '$memberId', total: { $sum: 1 }, month: { $sum: { $cond: [{ $gte: ['$at', monthStart] }, 1, 0] } } } },
    ]),
    SchoolUsage.aggregate<{ _id: string; n: number }>([
      { $match: { schoolId: school._id, at: { $gte: monthStart } } },
      { $group: { _id: '$tool', n: { $sum: 1 } } },
    ]),
    SchoolUsage.findOne({ schoolId: school._id }).sort({ at: -1 }).select('at').lean(),
    school.plan === 'pilot'
      ? SchoolUsage.countDocuments({ schoolId: school._id, ...(school.pilotStartedAt ? { at: { $gte: school.pilotStartedAt } } : {}) })
      : Promise.resolve(0),
  ]);
  const counts = new Map(perMember.map((r) => [String(r._id), r]));
  const rows: MemberRow[] = members.map((m) => ({
    id: String(m._id),
    email: m.email,
    name: m.name || '',
    role: m.role,
    status: m.status,
    lastLoginAt: iso(m.lastLoginAt),
    checksThisMonth: counts.get(String(m._id))?.month ?? 0,
    checksTotal: counts.get(String(m._id))?.total ?? 0,
  }));
  return {
    id: String(school._id),
    name: school.name,
    slug: school.slug,
    domains: school.domains,
    plan: school.plan,
    access: accessState({
      plan: school.plan,
      pilotDays: school.pilotDays,
      pilotStartedAt: school.pilotStartedAt,
      pilotCheckCeiling: school.pilotCheckCeiling,
      licensedUntil: school.licensedUntil,
      checksUsed: pilotUsed,
    }, now),
    pilotDays: school.pilotDays,
    pilotStartedAt: iso(school.pilotStartedAt),
    pilotEndsAt: iso(pilotEndsAt(school)),
    pilotCheckCeiling: school.pilotCheckCeiling,
    licensedUntil: iso(school.licensedUntil),
    licensedStudents: school.licensedStudents ?? null,
    tools: school.tools,
    retentionDays: school.retentionDays,
    notes: school.notes || '',
    checksThisMonth: perMember.reduce((a, r) => a + r.month, 0),
    checksTotal: perMember.reduce((a, r) => a + r.total, 0),
    byTool: Object.fromEntries(byToolRows.map((r) => [r._id, r.n])),
    lastActivityAt: iso(last?.at),
    members: rows,
  };
}

export async function allSchoolOverviews(): Promise<SchoolOverview[]> {
  await connectDB();
  // Personal accounts are one-person rows of the same collection; they have their own list.
  const schools = await School.find({ plan: { $ne: 'personal' } }).sort({ createdAt: -1 });
  return Promise.all(schools.map((s) => schoolOverview(s)));
}

export interface PersonalAccountRow {
  id: string;
  email: string;
  createdAt: string | null;
  lastLoginAt: string | null;
  bought: number;
  used: number;
  paidUsd: number;
}

/** Personal accounts for the owner view, newest first: who signed up, what they bought and used. */
export async function personalAccounts(limit = 200): Promise<{ rows: PersonalAccountRow[]; total: number; paying: number; paidUsd: number }> {
  await connectDB();
  const [total, schools, paidAll] = await Promise.all([
    School.countDocuments({ plan: 'personal' }),
    School.find({ plan: 'personal' }).sort({ createdAt: -1 }).limit(limit).lean(),
    PersonalPurchase.aggregate<{ _id: unknown; cents: number }>([
      { $match: { status: 'credited', live: true } },
      { $group: { _id: '$schoolId', cents: { $sum: '$amountCents' } } },
    ]),
  ]);
  const ids = schools.map((s) => s._id);
  const [members, used] = await Promise.all([
    SchoolMember.find({ schoolId: { $in: ids } }).select('schoolId email lastLoginAt').lean(),
    SchoolUsage.aggregate<{ _id: unknown; n: number }>([{ $match: { schoolId: { $in: ids } } }, { $group: { _id: '$schoolId', n: { $sum: 1 } } }]),
  ]);
  const memberOf = new Map(members.map((m) => [String(m.schoolId), m]));
  const usedOf = new Map(used.map((u) => [String(u._id), u.n]));
  const paidOf = new Map(paidAll.map((p) => [String(p._id), p.cents]));
  return {
    total,
    paying: paidAll.length,
    paidUsd: paidAll.reduce((a, p) => a + p.cents, 0) / 100,
    rows: schools.map((s) => ({
      id: String(s._id),
      email: memberOf.get(String(s._id))?.email ?? s.name,
      createdAt: iso(s.createdAt),
      lastLoginAt: iso(memberOf.get(String(s._id))?.lastLoginAt),
      bought: s.credits ?? 0,
      used: usedOf.get(String(s._id)) ?? 0,
      paidUsd: (paidOf.get(String(s._id)) ?? 0) / 100,
    })),
  };
}
