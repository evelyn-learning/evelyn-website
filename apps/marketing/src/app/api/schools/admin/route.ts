import { NextRequest, NextResponse } from 'next/server';
import { schoolContextFromRequest } from '@/lib/schools/session';
import { applyMemberAction, type MemberAction } from '@/lib/schools/members';
import { RETENTION_CHOICES } from '@/lib/schools/core';

// The school's own administrator: member list and retention period.
export async function POST(req: NextRequest) {
  const ctx = await schoolContextFromRequest(req).catch(() => null);
  if (!ctx) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (ctx.member.role !== 'admin') return NextResponse.json({ error: 'Only a school administrator can do that.' }, { status: 403 });

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

  if (body.action === 'retention') {
    const days = Number(body.days);
    if (!(RETENTION_CHOICES as readonly number[]).includes(days)) return NextResponse.json({ error: 'Choose one of the listed periods.' }, { status: 400 });
    ctx.school.retentionDays = days;
    await ctx.school.save();
    return NextResponse.json({ ok: true });
  }

  if (['add', 'approve', 'remove', 'role'].includes(String(body.action))) {
    if ((body.action === 'remove' || body.action === 'role') && body.memberId === String(ctx.member._id)) {
      return NextResponse.json({ error: 'Ask another administrator to change your own entry.' }, { status: 400 });
    }
    const result = await applyMemberAction(String(ctx.school._id), ctx.member.email, body as unknown as MemberAction);
    return result.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: result.error }, { status: 400 });
  }

  return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
}
