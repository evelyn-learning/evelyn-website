import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { currentSchoolContext } from '@/lib/schools/session';
import { ACCESS_MESSAGES, SCHOOL_TOOL_LABELS } from '@/lib/schools/core';
import { SignOutButton } from '@/components/schools/SignOutButton';
import { MemberBrowserId } from '@/components/schools/MemberBrowserId';

export const metadata: Metadata = {
  title: 'School workspace | Evelyn Learning',
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default async function SchoolAppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await currentSchoolContext();
  if (!ctx) redirect('/schools');
  const { school, member, access } = ctx;

  const status = access.ok
    ? access.plan === 'pilot'
      ? `Pilot · ${access.daysLeft} day${access.daysLeft === 1 ? '' : 's'} left`
      : 'Licensed'
    : 'Paused';

  return (
    <div className="min-h-screen bg-slate-50">
      <MemberBrowserId teacherId={member.teacherId ? String(member.teacherId) : null} email={member.email} />
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-primary-600">Evelyn Learning for Schools</p>
            <p className="text-lg font-bold text-slate-900">{school.name}</p>
          </div>
          <nav className="flex flex-wrap gap-1 text-sm font-medium">
            {school.tools.includes('plagiarism') && (
              <Link href="/schools/app" className="rounded-lg px-3 py-2 text-slate-700 hover:bg-slate-100">{SCHOOL_TOOL_LABELS.plagiarism}</Link>
            )}
            {school.tools.includes('essay') && (
              <Link href="/schools/app/essay" className="rounded-lg px-3 py-2 text-slate-700 hover:bg-slate-100">{SCHOOL_TOOL_LABELS.essay}</Link>
            )}
            {member.role === 'admin' && (
              <Link href="/schools/app/admin" className="rounded-lg px-3 py-2 text-slate-700 hover:bg-slate-100">School admin</Link>
            )}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm text-slate-600">
            <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${access.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>{status}</span>
            <span className="hidden sm:inline">{member.email}</span>
            <SignOutButton />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-8">
        {access.ok ? (
          children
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
