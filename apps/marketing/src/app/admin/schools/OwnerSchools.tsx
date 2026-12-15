'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { SchoolOverview } from '@/lib/schools/admin-data';
import { MembersPanel } from '@/components/schools/MembersPanel';

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '');
const input = 'mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm';

function statusText(s: SchoolOverview): string {
  if (!s.access.ok) return { suspended: 'Paused', pilot_ended: 'Pilot ended', pilot_checks_used: 'Pilot checks used up', licence_ended: 'Licence ended', no_checks: 'No checks left' }[s.access.reason];
  if (s.access.plan === 'personal') return `${s.access.checksLeft} checks left`;
  if (s.access.plan === 'licensed') return `Licensed${s.licensedUntil ? ` until ${day(s.licensedUntil)}` : ''}`;
  return s.pilotStartedAt ? `Pilot, ${s.access.daysLeft} days left` : `Pilot, not started (${s.pilotDays} days from first sign-in)`;
}

export function OwnerSchools({ schools }: { schools: SchoolOverview[] }) {
  const router = useRouter();
  const [open, setOpen] = useState<string | null>(schools.length === 1 ? schools[0].id : null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: '', domains: '', adminEmail: '', adminName: '', notes: '' });

  const post = async (url: string, body: Record<string, unknown>) => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setError(data.error || 'That did not work.');
      else router.refresh();
      return res.ok;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-8">
      {error && <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      <section className="rounded-xl bg-white p-6 shadow">
        <h2 className="text-lg font-semibold text-gray-900">{schools.length} school{schools.length === 1 ? '' : 's'}</h2>
        {schools.length === 0 && <p className="mt-2 text-sm text-gray-500">None yet. Create the first one below.</p>}
        <ul className="mt-4 divide-y divide-gray-100">
          {schools.map((s) => (
            <li key={s.id} className="py-4">
              <button type="button" onClick={() => setOpen(open === s.id ? null : s.id)} className="flex w-full flex-wrap items-center gap-x-6 gap-y-1 text-left" aria-expanded={open === s.id}>
                <span className="font-semibold text-gray-900">{s.name}</span>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${s.access.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>{statusText(s)}</span>
                <span className="text-sm text-gray-500">{s.domains.join(', ') || 'no domain'}</span>
                <span className="ml-auto text-sm text-gray-600 tabular-nums">
                  {s.members.filter((m) => m.status === 'active').length} staff · {s.checksThisMonth} checks this month · {s.checksTotal} all time
                  {s.lastActivityAt ? ` · last used ${day(s.lastActivityAt)}` : ' · never used'}
                </span>
              </button>

              {open === s.id && (
                <div className="mt-6 space-y-6 rounded-xl bg-gray-50 p-4">
                  <div className="grid gap-4 md:grid-cols-3">
                    <form
                      className="rounded-xl border border-gray-200 bg-white p-4"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const f = new FormData(e.currentTarget);
                        post(`/api/admin/schools/${s.id}`, { action: 'plan', plan: f.get('plan'), licensedUntil: f.get('licensedUntil'), licensedStudents: f.get('licensedStudents') });
                      }}
                    >
                      <h3 className="font-semibold text-gray-900">Plan</h3>
                      <label className="mt-3 block text-sm text-gray-700">Plan
                        <select name="plan" defaultValue={s.plan} className={input}>
                          <option value="pilot">Pilot (free)</option>
                          <option value="licensed">Licensed (unlimited)</option>
                          <option value="suspended">Paused</option>
                        </select>
                      </label>
                      <label className="mt-3 block text-sm text-gray-700">Licensed until
                        <input type="date" name="licensedUntil" defaultValue={s.licensedUntil?.slice(0, 10) ?? ''} className={input} />
                      </label>
                      <label className="mt-3 block text-sm text-gray-700">Licensed students
                        <input type="number" min={1} name="licensedStudents" defaultValue={s.licensedStudents ?? ''} className={input} />
                      </label>
                      <button disabled={busy} className="mt-4 rounded-lg bg-gray-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-60">Save plan</button>
                    </form>

                    <form
                      className="rounded-xl border border-gray-200 bg-white p-4"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const f = new FormData(e.currentTarget);
                        post(`/api/admin/schools/${s.id}`, { action: 'pilot', pilotDays: f.get('pilotDays'), pilotCheckCeiling: f.get('pilotCheckCeiling') });
                      }}
                    >
                      <h3 className="font-semibold text-gray-900">Pilot</h3>
                      <p className="mt-1 text-xs text-gray-500">{s.pilotStartedAt ? `Started ${day(s.pilotStartedAt)}, ends ${day(s.pilotEndsAt)}` : 'Starts at the first sign-in'}</p>
                      <label className="mt-3 block text-sm text-gray-700">Length in days
                        <input type="number" min={1} max={365} name="pilotDays" defaultValue={s.pilotDays} className={input} />
                      </label>
                      <label className="mt-3 block text-sm text-gray-700">Ceiling of checks
                        <input type="number" min={1} name="pilotCheckCeiling" defaultValue={s.pilotCheckCeiling} className={input} />
                      </label>
                      <button disabled={busy} className="mt-4 rounded-lg bg-gray-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-60">Save pilot</button>
                    </form>

                    <form
                      className="rounded-xl border border-gray-200 bg-white p-4"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const f = new FormData(e.currentTarget);
                        post(`/api/admin/schools/${s.id}`, { action: 'domains', domains: f.get('domains') }).then((ok) => ok && post(`/api/admin/schools/${s.id}`, { action: 'notes', notes: f.get('notes') }));
                      }}
                    >
                      <h3 className="font-semibold text-gray-900">Domains and notes</h3>
                      <label className="mt-3 block text-sm text-gray-700">Email domains
                        <input name="domains" defaultValue={s.domains.join(', ')} className={input} />
                      </label>
                      <p className="mt-1 text-xs text-gray-500">Someone on a domain who is not on the list shows up for approval. The domain alone never grants access.</p>
                      <label className="mt-3 block text-sm text-gray-700">Notes (only we see these)
                        <textarea name="notes" defaultValue={s.notes} rows={3} className={input} />
                      </label>
                      <button disabled={busy} className="mt-4 rounded-lg bg-gray-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-60">Save</button>
                    </form>
                  </div>

                  <MembersPanel school={s} endpoint={`/api/admin/schools/${s.id}`} />
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-xl bg-white p-6 shadow">
        <h2 className="text-lg font-semibold text-gray-900">Create a school</h2>
        <p className="mt-1 text-sm text-gray-500">Starts as a free 30-day pilot with both tools. The clock starts when the first person signs in. No email is sent.</p>
        <form
          className="mt-4 grid gap-4 md:grid-cols-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await post('/api/admin/schools', form)) setForm({ name: '', domains: '', adminEmail: '', adminName: '', notes: '' });
          }}
        >
          <label className="text-sm text-gray-700">School name
            <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={input} />
          </label>
          <label className="text-sm text-gray-700">Email domains (comma separated)
            <input value={form.domains} onChange={(e) => setForm({ ...form, domains: e.target.value })} placeholder="school.org" className={input} />
          </label>
          <label className="text-sm text-gray-700">First administrator&apos;s email
            <input required type="email" value={form.adminEmail} onChange={(e) => setForm({ ...form, adminEmail: e.target.value })} className={input} />
          </label>
          <label className="text-sm text-gray-700">First administrator&apos;s name
            <input value={form.adminName} onChange={(e) => setForm({ ...form, adminName: e.target.value })} className={input} />
          </label>
          <label className="text-sm text-gray-700 md:col-span-2">Notes
            <input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={input} />
          </label>
          <div className="md:col-span-2">
            <button disabled={busy} className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-60">Create school</button>
          </div>
        </form>
      </section>
    </div>
  );
}
