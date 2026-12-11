import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { connectDB } from '@core/db';
import { School } from '@/models/School';
import { applyMemberAction, type MemberAction } from '@/lib/schools/members';
import { RETENTION_CHOICES, SCHOOL_PLANS, isUsableSchoolDomain, normalizeDomain, type SchoolPlan } from '@/lib/schools/core';

// Owner view: change one school's plan, members or settings.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  await connectDB();
  const school = await School.findById(id).catch(() => null);
  if (!school) return NextResponse.json({ error: 'School not found.' }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const by = session.user?.email || 'owner';

  if (['add', 'approve', 'remove', 'role'].includes(String(body.action))) {
    const result = await applyMemberAction(id, by, body as unknown as MemberAction);
    return result.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: result.error }, { status: 400 });
  }

  if (body.action === 'retention') {
    const days = Number(body.days);
    if (!(RETENTION_CHOICES as readonly number[]).includes(days)) return NextResponse.json({ error: 'Choose one of the listed periods.' }, { status: 400 });
    school.retentionDays = days;
  } else if (body.action === 'plan') {
    if (!(SCHOOL_PLANS as readonly string[]).includes(String(body.plan)) || body.plan === 'personal' || school.plan === 'personal') return NextResponse.json({ error: 'Unknown plan.' }, { status: 400 });
    school.plan = body.plan as SchoolPlan;
    if (body.plan === 'licensed') {
      const until = body.licensedUntil ? new Date(String(body.licensedUntil)) : null;
      if (until && Number.isNaN(until.getTime())) return NextResponse.json({ error: 'That date is not valid.' }, { status: 400 });
      school.licensedUntil = until;
      const students = Number(body.licensedStudents);
      school.licensedStudents = Number.isFinite(students) && students > 0 ? Math.round(students) : null;
    }
  } else if (body.action === 'pilot') {
    const days = Number(body.pilotDays);
    const ceiling = Number(body.pilotCheckCeiling);
    if (!(days >= 1 && days <= 365)) return NextResponse.json({ error: 'Pilot length must be 1 to 365 days.' }, { status: 400 });
    if (!(ceiling >= 1 && ceiling <= 1_000_000)) return NextResponse.json({ error: 'Give a ceiling of checks for the pilot.' }, { status: 400 });
    school.pilotDays = Math.round(days);
    school.pilotCheckCeiling = Math.round(ceiling);
  } else if (body.action === 'domains') {
    const domains = [...new Set(String(body.domains || '').split(/[\s,]+/).map(normalizeDomain).filter(Boolean))];
    const bad = domains.find((d) => !isUsableSchoolDomain(d));
    if (bad) return NextResponse.json({ error: `"${bad}" cannot be a school domain.` }, { status: 400 });
    const taken = domains.length ? await School.findOne({ domains: { $in: domains }, _id: { $ne: school._id } }).select('name') : null;
    if (taken) return NextResponse.json({ error: `A domain is already used by ${taken.name}.` }, { status: 400 });
    school.domains = domains;
  } else if (body.action === 'notes') {
    school.notes = String(body.notes || '').slice(0, 2000);
  } else {
    return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  }
  await school.save();
  return NextResponse.json({ ok: true });
}
