import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { connectDB } from '@core/db';
import { School, SchoolMember } from '@/models/School';
import { isUsableSchoolDomain, normalizeDomain, normalizeEmail, slugify } from '@/lib/schools/core';
import { allSchoolOverviews } from '@/lib/schools/admin-data';

// Owner view (back office): every school, and creating one.
export async function GET() {
  if (!(await getServerSession(authOptions))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json({ schools: await allSchoolOverviews() });
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { name?: string; domains?: string; adminEmail?: string; adminName?: string; notes?: string };

  const name = (body.name || '').trim();
  if (name.length < 3) return NextResponse.json({ error: 'Give the school a name.' }, { status: 400 });
  const domains = [...new Set((body.domains || '').split(/[\s,]+/).map(normalizeDomain).filter(Boolean))];
  const bad = domains.find((d) => !isUsableSchoolDomain(d));
  if (bad) return NextResponse.json({ error: `"${bad}" cannot be a school domain (public mail hosts are not allowed).` }, { status: 400 });
  const adminEmail = normalizeEmail(body.adminEmail || '');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(adminEmail)) return NextResponse.json({ error: 'Give the first administrator’s email.' }, { status: 400 });

  await connectDB();
  if (await SchoolMember.exists({ email: adminEmail })) return NextResponse.json({ error: 'That administrator already belongs to a school account.' }, { status: 400 });
  const taken = domains.length ? await School.findOne({ domains: { $in: domains } }).select('name') : null;
  if (taken) return NextResponse.json({ error: `A domain is already used by ${taken.name}.` }, { status: 400 });

  let slug = slugify(name) || 'school';
  if (await School.exists({ slug })) slug = `${slug}-${Date.now().toString(36).slice(-4)}`;
  const school = await School.create({ name, slug, domains, notes: body.notes?.trim() || undefined });
  await SchoolMember.create({
    schoolId: school._id, email: adminEmail, name: body.adminName?.trim() || undefined, role: 'admin', status: 'active',
    addedBy: session.user?.email || 'owner',
  });
  return NextResponse.json({ ok: true, id: String(school._id) }, { status: 201 });
}
