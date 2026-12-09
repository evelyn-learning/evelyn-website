'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { SchoolOverview } from '@/lib/schools/admin-data';

const RETENTION_LABELS: Record<number, string> = { 0: 'Do not keep results', 7: '7 days', 30: '30 days', 90: '90 days', 365: '1 year' };

function when(iso: string | null): string {
  if (!iso) return 'Never';
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

/**
 * Members, usage and retention for one school. Used by the school's own
 * administrator (`endpoint` = /api/schools/admin) and by our owner view
 * (`endpoint` = /api/admin/schools/<id>): same actions, different guard.
 */
export function MembersPanel({ school, endpoint, selfEmail }: { school: SchoolOverview; endpoint: string; selfEmail?: string }) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('teacher');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const call = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setError(data.error || 'That did not work. Please try again.');
      else router.refresh();
      return res.ok;
    } catch {
      setError('That did not work. Please check your connection.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const pending = school.members.filter((m) => m.status === 'pending');
  const active = school.members.filter((m) => m.status === 'active');

  return (
    <div className="space-y-8">
      {error && <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      {pending.length > 0 && (
        <section className="rounded-2xl border border-amber-300 bg-amber-50 p-6">
          <h2 className="text-lg font-semibold text-amber-900">Waiting for approval</h2>
          <p className="mt-1 text-sm text-amber-900">These people signed in with a school address and are not on the list yet. Approve only staff.</p>
          <ul className="mt-4 divide-y divide-amber-200">
            {pending.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                <span className="font-medium text-slate-900">{m.name || m.email}</span>
                {m.name && <span className="text-slate-600">{m.email}</span>}
                <span className="ml-auto flex gap-2">
                  <button disabled={busy} onClick={() => call({ action: 'approve', memberId: m.id })} className="rounded-lg bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-700 disabled:opacity-60">Approve as teacher</button>
                  <button disabled={busy} onClick={() => call({ action: 'remove', memberId: m.id })} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60">Decline</button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <h2 className="text-lg font-semibold text-slate-900">Staff with access</h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="text-xs uppercase text-slate-500">
              <tr>
                <th className="py-2 pr-4 font-medium">Person</th>
                <th className="py-2 pr-4 font-medium">Role</th>
                <th className="py-2 pr-4 font-medium">Last sign-in</th>
                <th className="py-2 pr-4 text-right font-medium">Checks this month</th>
                <th className="py-2 pr-4 text-right font-medium">All time</th>
                <th className="py-2 font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {active.map((m) => {
                const self = !!selfEmail && m.email === selfEmail;
                return (
                  <tr key={m.id}>
                    <td className="py-2 pr-4">
                      <div className="font-medium text-slate-900">{m.name || m.email}</div>
                      {m.name && <div className="text-slate-500">{m.email}</div>}
                    </td>
                    <td className="py-2 pr-4">
                      <select
                        aria-label={`Role of ${m.email}`}
                        value={m.role}
                        disabled={busy || self}
                        onChange={(e) => call({ action: 'role', memberId: m.id, role: e.target.value })}
                        className="rounded-lg border border-slate-300 px-2 py-1 text-sm"
                      >
                        <option value="teacher">Teacher</option>
                        <option value="admin">Administrator</option>
                      </select>
                    </td>
                    <td className="py-2 pr-4 text-slate-600">{when(m.lastLoginAt)}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{m.checksThisMonth}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{m.checksTotal}</td>
                    <td className="py-2 text-right">
                      {!self && (
                        <button disabled={busy} onClick={() => call({ action: 'remove', memberId: m.id })} className="text-sm font-medium text-red-600 hover:underline disabled:opacity-60">Remove</button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {active.length === 0 && (
                <tr><td colSpan={6} className="py-6 text-center text-slate-500">Nobody yet. Add the first person below.</td></tr>
              )}
            </tbody>
          </table>
        </div>

        <form
          className="mt-6 flex flex-wrap items-end gap-3 border-t border-slate-100 pt-6"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await call({ action: 'add', email, role })) setEmail('');
          }}
        >
          <label className="flex-1 text-sm font-medium text-slate-700">
            Add a member of staff by email
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@school.org" className="mt-1 w-full min-w-[220px] rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </label>
          <label className="text-sm font-medium text-slate-700">
            Role
            <select value={role} onChange={(e) => setRole(e.target.value)} className="mt-1 block rounded-lg border border-slate-300 px-3 py-2 text-sm">
              <option value="teacher">Teacher</option>
              <option value="admin">Administrator</option>
            </select>
          </label>
          <button disabled={busy} className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-60">Add</button>
        </form>
        <p className="mt-3 text-xs text-slate-500">They sign in at evelynlearning.com/schools with that Google account. No invitation email is sent.</p>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <h2 className="text-lg font-semibold text-slate-900">How long results are kept</h2>
        <p className="mt-1 text-sm text-slate-600">
          A saved result is visible only to the teacher who ran the check, and is deleted automatically after this period. The submitted text itself is never stored.
        </p>
        <select
          aria-label="Retention period"
          value={school.retentionDays}
          disabled={busy}
          onChange={(e) => call({ action: 'retention', days: Number(e.target.value) })}
          className="mt-4 rounded-lg border border-slate-300 px-3 py-2 text-sm"
        >
          {Object.entries(RETENTION_LABELS).map(([d, label]) => (
            <option key={d} value={d}>{label}</option>
          ))}
        </select>
        <p className="mt-2 text-xs text-slate-500">A change applies to results saved from now on.</p>
      </section>
    </div>
  );
}
