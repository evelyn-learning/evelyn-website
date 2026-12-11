import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { currentSchoolContext } from '@/lib/schools/session';

export const metadata: Metadata = {
  title: 'Evelyn Learning for Schools | Sign in',
  description:
    'School accounts for Evelyn Learning: Plagiarism & AI Detection and AI Essay Scoring for teachers, with Google sign-in, Google Classroom import and a data agreement for your district.',
  alternates: { canonical: 'https://www.evelynlearning.com/schools' },
};

const MESSAGES: Record<string, { title: string; body: string }> = {
  no_school: {
    title: 'We could not find a school account for that Google account',
    body: 'School accounts are set up for each school. If your school should have one, request a pilot below and we will be in touch.',
  },
  pending: {
    title: 'Your request has gone to your school’s administrator',
    body: 'Your school has an account, and you are not on its list yet. The administrator can approve you from the school’s admin page; then sign in again.',
  },
  access_denied: { title: 'Sign-in was cancelled', body: 'Nothing was shared. You can try again whenever you like.' },
};

export default async function SchoolsPage({ searchParams }: { searchParams: Promise<{ google_error?: string }> }) {
  const ctx = await currentSchoolContext().catch(() => null);
  if (ctx) redirect('/schools/app');
  const { google_error: code } = await searchParams;
  const message = code ? MESSAGES[code] ?? { title: 'Sign-in did not complete', body: 'Please try again. If it keeps happening, contact us.' } : null;

  return (
    <div className="bg-slate-50">
      <section className="container-wide py-20">
        <div className="mx-auto max-w-3xl text-center">
          <p className="text-sm font-semibold uppercase tracking-wide text-primary-600">Evelyn Learning for Schools</p>
          <h1 className="mt-3 text-4xl font-bold text-slate-900 md:text-5xl">Your school&apos;s account</h1>
          <p className="mt-4 text-lg text-slate-600">
            Plagiarism &amp; AI Detection and AI Essay Scoring for your teachers. Sign in with your school Google account;
            there are no access codes and nothing to install.
          </p>

          {message && (
            <div className="mx-auto mt-8 max-w-xl rounded-xl border border-amber-300 bg-amber-50 p-5 text-left">
              <p className="font-semibold text-amber-900">{message.title}</p>
              <p className="mt-1 text-sm text-amber-900">{message.body}</p>
            </div>
          )}

          <div className="mt-8 flex flex-wrap justify-center gap-3">
            {/* A plain link: the sign-in route redirects to Google. */}
            <a
              href="/api/auth/google?dest=schools"
              className="rounded-xl bg-primary-600 px-6 py-3 font-semibold text-white transition hover:bg-primary-700"
            >
              Sign in with Google
            </a>
            <Link
              href="/contact?product=school-pilot&demo=true"
              className="rounded-xl border border-slate-300 bg-white px-6 py-3 font-semibold text-slate-700 transition hover:bg-slate-100"
            >
              Request a pilot for your school
            </Link>
          </div>
          <p className="mt-4 text-sm text-slate-500">
            Signing in shares only your name and email address. Connecting Google Classroom is a separate, optional step inside.
          </p>
          <p className="mt-2 text-sm text-slate-500">
            Not with a school? <Link href="/account" className="font-semibold text-primary-600 hover:underline">Get a personal account</Link>.
          </p>
        </div>

        <div className="mx-auto mt-16 grid max-w-5xl gap-6 md:grid-cols-3">
          {[
            { t: 'Built for teachers', b: 'Check one paper or a whole class set. Passage-level flags with reasons, not only a score. Import straight from Google Classroom.' },
            { t: 'Your school decides', b: 'A school administrator keeps the list of teachers and chooses how long results are kept, from not at all to a year.' },
            { t: 'Student work stays private', b: 'Results are visible only to the teacher who ran the check. Student work is never used to train AI models. A data agreement comes first.' },
          ].map((c) => (
            <div key={c.t} className="rounded-2xl border border-slate-200 bg-white p-6">
              <h2 className="text-lg font-semibold text-slate-900">{c.t}</h2>
              <p className="mt-2 text-sm text-slate-600">{c.b}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
