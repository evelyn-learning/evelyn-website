// Member-list changes, shared by the school's own admin page and our owner
// view. Every function is scoped to one school id.
import { connectDB } from '@core/db';
import { SchoolMember } from '@/models/School';
import { SCHOOL_ROLES, normalizeEmail, type SchoolRole } from './core';

export type MemberAction =
  | { action: 'add'; email: string; role?: string; name?: string }
  | { action: 'approve'; memberId: string }
  | { action: 'remove'; memberId: string }
  | { action: 'role'; memberId: string; role: string };

export async function applyMemberAction(schoolId: string, by: string, input: MemberAction): Promise<{ ok: true } | { ok: false; error: string }> {
  await connectDB();
  const role = (r?: string): SchoolRole => ((SCHOOL_ROLES as readonly string[]).includes(r ?? '') ? (r as SchoolRole) : 'teacher');

  if (input.action === 'add') {
    const email = normalizeEmail(input.email || '');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, error: 'That does not look like an email address.' };
    const existing = await SchoolMember.findOne({ email });
    if (existing && String(existing.schoolId) !== schoolId) return { ok: false, error: 'That person already belongs to another school account.' };
    if (existing) {
      existing.status = 'active';
      existing.role = role(input.role);
      await existing.save();
      return { ok: true };
    }
    await SchoolMember.create({ schoolId, email, name: input.name?.trim() || undefined, role: role(input.role), status: 'active', addedBy: by });
    return { ok: true };
  }

  const member = await SchoolMember.findOne({ _id: input.memberId, schoolId });
  if (!member) return { ok: false, error: 'Member not found.' };

  if (input.action === 'approve') {
    member.status = 'active';
  } else if (input.action === 'role') {
    member.role = role(input.role);
  } else {
    member.status = 'removed';
  }
  // A school must keep at least one administrator.
  if (member.isModified('role') || member.isModified('status')) {
    const otherAdmins = await SchoolMember.countDocuments({ schoolId, role: 'admin', status: 'active', _id: { $ne: member._id } });
    const stillAdmin = member.role === 'admin' && member.status === 'active';
    if (otherAdmins === 0 && !stillAdmin) {
      const wasAdmin = await SchoolMember.exists({ _id: member._id, role: 'admin', status: 'active' });
      if (wasAdmin) return { ok: false, error: 'A school needs at least one administrator.' };
    }
  }
  await member.save();
  return { ok: true };
}
