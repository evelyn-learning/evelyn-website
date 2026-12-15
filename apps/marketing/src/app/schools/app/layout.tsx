import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { currentSchoolContext } from '@/lib/schools/session';
import { ACCESS_MESSAGES, PERSONAL_PACK, PERSONAL_PACK_LABEL, SCHOOL_TOOL_LABELS } from '@/lib/schools/core';
import { creditPaidPurchases } from '@/lib/schools/personal';
import { BuyChecksButton } from '@/components/schools/BuyChecksButton';
import { SignOutButton } from '@/components/schools/SignOutButton';
import { MemberBrowserId } from '@/components/schools/MemberBrowserId';

export const metadata: Metadata = {
  title: 'School workspace | Evelyn Learning',
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default async function SchoolAppLayout({ children }: { children: React.ReactNode }) {
  let ctx = await currentSchoolContext();
  if (!ctx) redirect('/schools');
  const personal = ctx.school.plan === 'personal';
  // Back from the payment page (or returning after closing it): count any
  // pack that has been paid, then read the balance again.
  if (personal && (await creditPaidPurchases(String(ctx.school._id)).catch(() => 0)) > 0) {
    ctx = (await currentSchoolContext()) ?? ctx;
  }
  const { school, member, access } = ctx;

  const status = access.ok
    ? access.plan === 'pilot'
      ? `Pilot · ${access.daysLeft} day${access.daysLeft === 1 ? '' : 's'} left`
      : access.plan === 'personal'
        ? `${access.checksLeft} check${access.checksLeft === 1 ? '' : 's'} left`
        : 'Licensed'
    : personal
      ? 'No checks left'
      : 'Paused';

  return (
    <div className="min-h-screen bg-slate-50">
      <MemberBrowserId teacherId={member.teacherId ? String(member.teacherId) : null} email={member.email} />
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-primary-600">{personal ? 'Evelyn Learning' : 'Evelyn Learning for Schools'}</p>
            <p className="text-lg font-bold text-slate-900">{personal ? 'Personal account' : school.name}</p>
          </div>
          <nav className="flex flex-wrap gap-1 text-sm font-medium">
            {school.tools.includes('plagiarism') && (
              <Link href="/schools/app" className="rounded-lg px-3 py-2 text-slate-700 hover:bg-slate-100">{SCHOOL_TOOL_LABELS.plagiarism}</Link>
            )}
            {school.tools.includes('essay') && (
              <Link href="/schools/app/essay" className="rounded-lg px-3 py-2 text-slate-700 hover:bg-slate-100">{SCHOOL_TOOL_LABELS.essay}</Link>
            )}
            {member.role === 'admin' && !personal && (
              <Link href="/schools/app/admin" className="rounded-lg px-3 py-2 text-slate-700 hover:bg-slate-100">School admin</Link>
            )}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm text-slate-600">
            <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${access.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>{status}</span>
            {personal && access.ok && (
              <BuyChecksButton label={`Buy ${PERSONAL_PACK.checks} more`} className="rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-primary-700 disabled:opacity-60" />
            )}
            <span className="hidden sm:inline">{member.email}</span>
            <SignOutButton to={personal ? '/account' : '/schools'} />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-8">
        {access.ok ? (
          children
        ) : personal && access.reason === 'no_checks' ? (
          <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-8 text-center">
            <h1 className="text-2xl font-bold text-slate-900">{school.credits > 0 ? 'You have used all your checks' : 'One step left: add checks to your account'}</h1>
            <p className="mt-3 text-slate-600">
              {PERSONAL_PACK_LABEL}. One payment, no subscription. Use them on Plagiarism &amp; AI Detection and AI Essay Scoring; they do not expire.
            </p>
            <div className="mt-6">
              <BuyChecksButton label={`Buy ${PERSONAL_PACK_LABEL}`} />
            </div>
            <p className="mt-6 text-sm text-slate-500">
              Payment is by card on a secure payment page. Questions: <a className="font-medium text-primary-600 hover:underline" href="mailto:info@evelynlearning.com">info@evelynlearning.com</a>
            </p>
          </div>
        ) : (
          <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-8 text-center">
            <h1 className="text-xl font-bold text-slate-900">{ACCESS_MESSAGES[access.reason]}</h1>
            <p className="mt-3 text-sm text-slate-600">
              Write to <a className="font-medium text-primary-600 hover:underline" href="mailto:info@evelynlearning.com">info@evelynlearning.com</a> and we will sort it out.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}
