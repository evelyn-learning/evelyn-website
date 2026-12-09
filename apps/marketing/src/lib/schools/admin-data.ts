// What the school admin page and our owner view both show. Counts only:
// no student work is read here.
import { connectDB } from '@core/db';
import { School, SchoolMember, SchoolUsage, type ISchool } from '@/models/School';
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
  const schools = await School.find().sort({ createdAt: -1 });
  return Promise.all(schools.map((s) => schoolOverview(s)));
}
