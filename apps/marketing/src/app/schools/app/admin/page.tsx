import { redirect } from 'next/navigation';
import { currentSchoolContext } from '@/lib/schools/session';
import { schoolOverview } from '@/lib/schools/admin-data';
import { SCHOOL_TOOL_LABELS, type SchoolTool } from '@/lib/schools/core';
import { MembersPanel } from '@/components/schools/MembersPanel';

function date(iso: string | null): string {
  return iso ? new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : '';
}

export default async function SchoolAdminPage() {
  const ctx = await currentSchoolContext();
  if (!ctx) redirect('/schools');
  if (ctx.member.role !== 'admin' || ctx.school.plan === 'personal') redirect('/schools/app');
  const o = await schoolOverview(ctx.school);

  const plan =
    o.plan === 'licensed'
      ? `Licensed${o.licensedUntil ? ` until ${date(o.licensedUntil)}` : ''}`
      : o.pilotEndsAt
        ? `Free pilot until ${date(o.pilotEndsAt)}`
        : `Free pilot, ${o.pilotDays} days from the first sign-in`;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">School admin</h1>
        <p className="mt-1 text-sm text-slate-600">{plan}</p>
      </div>

      <section className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-500">Checks this month</p>
          <p className="mt-1 text-3xl font-bold text-slate-900 tabular-nums">{o.checksThisMonth}</p>
        </div>
        {(o.tools as SchoolTool[]).map((t) => (
          <div key={t} className="rounded-2xl border border-slate-200 bg-white p-5">
            <p className="text-sm text-slate-500">{SCHOOL_TOOL_LABELS[t]}</p>
            <p className="mt-1 text-3xl font-bold text-slate-900 tabular-nums">{o.byTool[t] ?? 0}</p>
          </div>
        ))}
      </section>
      {o.plan === 'pilot' && (
        <p className="text-sm text-slate-600">The pilot includes {o.pilotCheckCeiling.toLocaleString('en-US')} checks; {o.checksTotal.toLocaleString('en-US')} used so far.</p>
      )}

      <MembersPanel school={o} endpoint="/api/schools/admin" selfEmail={ctx.member.email} />
    </div>
  );
}
