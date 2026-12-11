import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { currentSchoolContext } from '@/lib/schools/session';
import { PERSONAL_PACK } from '@/lib/schools/core';
import { EmailCodeSignIn } from '@/components/schools/EmailCodeSignIn';

export const metadata: Metadata = {
  title: 'Personal account | Plagiarism & AI Detection and AI Essay Scoring | Evelyn Learning',
  description: `Check your own writing with Plagiarism & AI Detection and AI Essay Scoring. ${PERSONAL_PACK.checks} checks for $${PERSONAL_PACK.usd}, one payment, no subscription.`,
  alternates: { canonical: 'https://www.evelynlearning.com/account' },
};

const MESSAGES: Record<string, { title: string; body: string }> = {
  pending: {
    title: 'This address is waiting for approval on a school account',
    body: 'Ask your school’s administrator to approve you, or use a different address for a personal account.',
  },
  access_denied: { title: 'Sign-in was cancelled', body: 'Nothing was shared. You can try again whenever you like.' },
};

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ google_error?: string }> }) {
  const ctx = await currentSchoolContext().catch(() => null);
  if (ctx) redirect('/schools/app');
  const { google_error: code } = await searchParams;
  const message = code ? MESSAGES[code] ?? { title: 'Sign-in did not complete', body: 'Please try again, or use the emailed code instead.' } : null;

  return (
    <div className="bg-slate-50">
      <section className="container-wide py-20">
        <div className="mx-auto max-w-xl text-center">
          <p className="text-sm font-semibold uppercase tracking-wide text-primary-600">Personal account</p>
          <h1 className="mt-3 text-4xl font-bold text-slate-900">Check your own writing</h1>
          <p className="mt-4 text-lg text-slate-600">
            Plagiarism &amp; AI Detection and AI Essay Scoring, with the full report each time.
          </p>
          <p className="mt-6 inline-block rounded-2xl border border-slate-200 bg-white px-6 py-4 text-slate-900">
            <span className="text-3xl font-bold">${PERSONAL_PACK.usd}</span>
            <span className="ml-2 text-lg">for {PERSONAL_PACK.checks} checks</span>
            <span className="mt-1 block text-sm text-slate-500">One payment. No subscription. Checks do not expire.</span>
          </p>

          {message && (
            <div className="mt-8 rounded-xl border border-amber-300 bg-amber-50 p-5 text-left">
              <p className="font-semibold text-amber-900">{message.title}</p>
              <p className="mt-1 text-sm text-amber-900">{message.body}</p>
            </div>
          )}

          <div className="mt-8 rounded-2xl border border-slate-200 bg-white p-6">
            <h2 className="text-lg font-semibold text-slate-900">Sign in or create your account</h2>
            <p className="mt-1 text-sm text-slate-600">You pay after you sign in. The same steps sign you in next time.</p>
            {/* A plain link: the sign-in route redirects to Google. */}
            <a href="/api/auth/google?dest=personal" className="mt-5 block rounded-xl bg-primary-600 px-6 py-3 font-semibold text-white transition hover:bg-primary-700">
              Continue with Google
            </a>
            <div className="my-5 flex items-center gap-3 text-xs uppercase tracking-wide text-slate-400">
              <span className="h-px flex-1 bg-slate-200" />or<span className="h-px flex-1 bg-slate-200" />
            </div>
            <EmailCodeSignIn />
            <p className="mt-5 text-xs text-slate-500">
              Signing in shares only your name and email address. The text you check is not kept after your result is shown.
            </p>
          </div>

          <p className="mt-8 text-sm text-slate-600">
            Already have an account, personal or school? Sign in above the same way.
          </p>
          <p className="mt-2 text-sm text-slate-600">
            A teacher, librarian or school?{' '}
            <Link href="/schools" className="font-semibold text-primary-600 hover:underline">School accounts</Link> cover every teacher, with a free pilot.
          </p>
        </div>
      </section>
    </div>
  );
}
