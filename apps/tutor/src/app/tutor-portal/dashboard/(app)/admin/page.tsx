'use client';

import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Ban, Play, Plus } from 'lucide-react';
import { DashApiError, dashFetch, errorText, type DashAdminPartnerRow } from '../../dash-api';
import { Notice, dangerButton, inputClass, labelClass, linkClass, primaryButton, secondaryButton } from '../../ui';
import { PageHeader, useDash } from '../DashboardShell';
import { integrationCountsText } from '@/lib/tutor/portal/client-sdk';
import { countsText, firstUseLines, originLabel, type UsageRecords } from '@/lib/tutor/partner-dashboard/usage-records';

const whenText = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const dayText = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });
const num = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 1 });
const WEEK_MS = 7 * 86_400_000;
const NOT_POOLED = 'This partner has no minute pool, so there are no minutes to add.';

type Action = { kind: 'add_minutes' | 'suspend' | 'resume'; partnerId: string };

/** What a person without the admin flag sees, and what a 404 from the API turns the page into: the same as a page that is not there. */
function NotFound() {
  return (
    <div className="py-16 text-center">
      <h1 className="text-2xl font-bold text-slate-900">Not found</h1>
      <p className="mt-2 text-sm text-slate-600">There is no page at this address.</p>
    </div>
  );
}

export default function DashboardAdminPage() {
  const { me } = useDash();

  const [rows, setRows] = useState<DashAdminPartnerRow[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [missing, setMissing] = useState(false);
  const [filter, setFilter] = useState('');
  // The partners whose usage records are open (a second row under the partner's own).
  const [openRecords, setOpenRecords] = useState<ReadonlySet<string>>(new Set());
  const toggleRecords = (partnerId: string) => setOpenRecords((prev) => {
    const next = new Set(prev);
    if (!next.delete(partnerId)) next.add(partnerId);
    return next;
  });
  // "Now" for the seven-day counts, taken when the rows arrive (a render must not read the clock).
  const [nowMs, setNowMs] = useState(0);

  // One action at a time, confirmed in a panel on the page (no window.confirm).
  const [action, setAction] = useState<Action | null>(null);
  const [minutes, setMinutes] = useState('300');
  const [pending, setPending] = useState(false);
  const [actionError, setActionError] = useState('');
  const [done, setDone] = useState('');
  const panelFocus = useRef<HTMLElement | null>(null);
  const result = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const r = await dashFetch<{ rows: DashAdminPartnerRow[] }>('admin/partners');
      setRows(r.rows ?? []);
      setNowMs(Date.now());
    } catch (err) {
      if (err instanceof DashApiError && err.status === 401) return;
      if (err instanceof DashApiError && err.status === 404) setMissing(true);
      else setError(errorText(err, 'We could not load the partners.'));
    } finally {
      setLoading(false);
    }
  }, []);

  // Asked only for an admin: for anyone else the page is "not found" without a call.
  useEffect(() => { if (me.admin) void load(); }, [load, me.admin]);

  useEffect(() => { if (action) panelFocus.current?.focus(); }, [action]);
  useEffect(() => { if (done) result.current?.focus(); }, [done]);

  if (!me.admin || missing) return <NotFound />;

  function open(a: Action, button: HTMLButtonElement) {
    opener.current = button;
    setAction(a);
    setMinutes('300');
    setActionError('');
    setDone('');
  }

  function cancel() {
    setAction(null);
    setActionError('');
    opener.current?.focus();
  }

  const minutesN = Number(minutes);
  const minutesOk = /^\d+$/.test(minutes.trim()) && Number.isInteger(minutesN) && minutesN >= 1 && minutesN <= 100000;

  async function apply(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending || !action) return;
    if (action.kind === 'add_minutes' && !minutesOk) return;
    const a = action;
    const label = nameOf(rows?.find((r) => r.partnerId === a.partnerId)) || a.partnerId;
    setPending(true);
    setActionError('');
    try {
      await dashFetch('admin/partners', { body: a.kind === 'add_minutes' ? { action: a.kind, partnerId: a.partnerId, minutes: minutesN } : { action: a.kind, partnerId: a.partnerId } });
      setAction(null);
      setDone(
        a.kind === 'add_minutes' ? `Added ${minutesN.toLocaleString()} minutes to ${label}.`
          : a.kind === 'suspend' ? `${label} is suspended. Their sessions and API calls stop within a minute.`
            : `${label} is active again.`,
      );
      await load();
    } catch (err) {
      if (err instanceof DashApiError && err.status === 401) return;
      setActionError(
        err instanceof DashApiError && err.status === 400 ? 'That was not accepted. Minutes must be a whole number from 1 to 100,000.'
          : errorText(err, 'That did not go through. Nothing was changed.'),
      );
    } finally {
      setPending(false);
    }
  }

  const all = [...(rows ?? [])].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  const q = filter.trim().toLowerCase();
  const shown = q
    ? all.filter((r) => [r.name, r.partnerId, r.owner?.email, r.owner?.company, r.owner?.name].some((v) => (v || '').toLowerCase().includes(q)))
    : all;
  const newThisWeek = all.filter((r) => r.createdAt && nowMs - new Date(r.createdAt).getTime() < WEEK_MS).length;
  const activeThisWeek = all.filter((r) => r.sessions7d > 0).length;
  const minutesUsed = all.reduce((sum, r) => sum + r.usedMinutes, 0);
  const target = action ? all.find((r) => r.partnerId === action.partnerId) : undefined;
  const targetName = nameOf(target) || action?.partnerId || '';

  return (
    <>
      <PageHeader title="All partners">
        Every partner account, newest first. Times are in your local time zone.
      </PageHeader>

      {error && (
        <div className="mb-4 space-y-3">
          <Notice>{error}</Notice>
          <button type="button" onClick={() => void load()} className={secondaryButton}>Try again</button>
        </div>
      )}

      {!rows && loading && (
        <div role="status" aria-label="Loading partners" className="animate-pulse space-y-2">
          {Array.from({ length: 6 }, (_, i) => <div key={i} className="h-12 rounded-lg bg-slate-100" />)}
        </div>
      )}

      {rows && (
        <>
          <p className="mb-4 text-sm text-slate-700">
            <span className="font-semibold text-slate-900">{all.length.toLocaleString()}</span> {all.length === 1 ? 'partner' : 'partners'}
            {' · '}<span className="font-semibold text-slate-900">{newThisWeek.toLocaleString()}</span> signed up in the last 7 days
            {' · '}<span className="font-semibold text-slate-900">{activeThisWeek.toLocaleString()}</span> active in the last 7 days
            {' · '}<span className="font-semibold text-slate-900">{num(minutesUsed)}</span> minutes used
          </p>

          <div className="mb-4 max-w-sm">
            <label htmlFor="partner-filter" className={labelClass}>Filter by name, partner id or email</label>
            <input
              id="partner-filter" type="search" autoComplete="off" spellCheck={false}
              value={filter} onChange={(e) => setFilter(e.target.value)} className={inputClass}
            />
          </div>

          <div ref={result} tabIndex={-1} aria-live="polite" className="focus:outline-none">
            {done && <div className="mb-4"><Notice kind="success">{done}</Notice></div>}
          </div>

          {action && (
            <form
              onSubmit={apply} role="group" aria-labelledby="admin-confirm"
              className={`mb-4 rounded-lg border p-4 ${action.kind === 'suspend' ? 'border-amber-200 bg-amber-50' : 'border-slate-200 bg-slate-50'}`}
            >
              <p id="admin-confirm" className="text-sm font-semibold text-slate-900">
                {action.kind === 'add_minutes' ? 'Add minutes to' : action.kind === 'suspend' ? 'Suspend' : 'Resume'} {targetName}
                {' '}<span className="break-all font-mono text-xs font-normal text-slate-600">({action.partnerId})</span>{action.kind !== 'add_minutes' && '?'}
              </p>
              {action.kind === 'add_minutes' ? (
                <div className="mt-3">
                  <label htmlFor="add-minutes" className={labelClass}>Minutes to add to the pool</label>
                  <input
                    ref={(el) => { panelFocus.current = el; }} id="add-minutes" type="number" inputMode="numeric" min={1} max={100000} step={1} required
                    value={minutes} onChange={(e) => setMinutes(e.target.value)} disabled={pending}
                    aria-describedby="add-minutes-hint" className={`${inputClass} max-w-[10rem]`}
                  />
                  <p id="add-minutes-hint" className="mt-1 text-xs text-slate-600">
                    A whole number from 1 to 100,000.{target?.pooled && ` The cap is ${num(target.capMinutes)} now, with ${num(target.usedMinutes)} used.`}
                  </p>
                </div>
              ) : action.kind === 'suspend' ? (
                <p className="mt-2 text-sm text-amber-900">Suspending stops their sessions and API calls within a minute. Their data and keys are kept, and Resume turns them back on.</p>
              ) : (
                <p className="mt-2 text-sm text-slate-700">Their sessions and API calls work again within a minute.</p>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  ref={action.kind === 'add_minutes' ? undefined : (el) => { panelFocus.current = el; }}
                  type="submit" disabled={pending || (action.kind === 'add_minutes' && !minutesOk)}
                  className={action.kind === 'suspend' ? dangerButton : primaryButton}
                >
                  {action.kind === 'add_minutes' ? (pending ? 'Adding…' : 'Add minutes')
                    : action.kind === 'suspend' ? (pending ? 'Suspending…' : 'Yes, suspend')
                      : (pending ? 'Resuming…' : 'Yes, resume')}
                </button>
                <button type="button" onClick={cancel} disabled={pending} className={secondaryButton}>Cancel</button>
              </div>
              <div aria-live="polite" className="mt-3">{actionError && <Notice>{actionError}</Notice>}</div>
            </form>
          )}

          {all.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 px-6 py-12 text-center">
              <p className="text-base font-semibold text-slate-900">No partners yet</p>
              <p className="mx-auto mt-1 max-w-sm text-sm text-slate-600">A partner appears here when someone signs up for a sandbox.</p>
            </div>
          ) : (
            <div className={`relative overflow-x-auto rounded-lg border border-slate-200 ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
              <table className="w-full min-w-[1500px] text-left text-sm">
                <caption className="sr-only">All partners, newest first</caption>
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th scope="col" className="px-3 py-2.5 font-medium">Partner</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Owner</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Plan</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Minutes used / cap</th>
                    <th scope="col" className="px-3 py-2.5 text-right font-medium">Sessions</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Integration, last 14 days</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Last session</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Signed up</th>
                    <th scope="col" className="px-3 py-2.5 font-medium"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => {
                    const pct = r.pooled && r.capMinutes > 0 ? Math.min(100, Math.max(0, (r.usedMinutes / r.capMinutes) * 100)) : 0;
                    const full = r.pooled && r.usedMinutes >= r.capMinutes;
                    const suspended = r.status === 'suspended';
                    const recordsOpen = openRecords.has(r.partnerId);
                    return (
                      <Fragment key={r.partnerId}>
                      <tr className={`border-t border-slate-100 align-top ${action?.partnerId === r.partnerId ? 'bg-blue-50/50' : ''}`}>
                        <th scope="row" className="min-w-[11rem] max-w-[15rem] px-3 py-2.5 font-normal">
                          <span className="block break-words font-medium text-slate-900">{nameOf(r)}</span>
                          <span className="block break-all font-mono text-xs text-slate-500">{r.partnerId}</span>
                          {r.records && (
                            <button
                              type="button" onClick={() => toggleRecords(r.partnerId)} aria-expanded={recordsOpen} aria-controls={`records-${r.partnerId}`}
                              className={`mt-1 text-xs ${linkClass}`}
                            >
                              {recordsOpen ? 'Hide usage records' : 'Usage records'}<span className="sr-only"> of {nameOf(r)}</span>
                            </button>
                          )}
                        </th>
                        <td className="min-w-[13rem] max-w-[17rem] px-3 py-2.5 text-slate-700">
                          {r.owner ? (
                            <>
                              <a href={`mailto:${r.owner.email}`} className={`break-all ${linkClass}`}>{r.owner.email}</a>
                              <span className="block text-xs text-slate-500">
                                {r.owner.name && `${r.owner.name} · `}{r.people.toLocaleString()} {r.people === 1 ? 'person' : 'people'}
                              </span>
                            </>
                          ) : <span className="text-slate-400">—</span>}
                        </td>
                        <td className="px-3 py-2.5">
                          {r.plan
                            ? <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${r.plan === 'sandbox' ? 'bg-amber-50 text-amber-800' : 'bg-slate-100 text-slate-700'}`}>{r.plan}</span>
                            : <span className="text-slate-400">—</span>}
                        </td>
                        <td className="px-3 py-2.5">
                          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${suspended ? 'bg-red-50 text-red-700' : 'bg-green-50 text-green-700'}`}>{r.status}</span>
                        </td>
                        <td className="px-3 py-2.5 text-slate-700">
                          {r.pooled ? (
                            <>
                              <span className="whitespace-nowrap tabular-nums">{num(r.usedMinutes)} / {num(r.capMinutes)}</span>
                              <div
                                role="progressbar" aria-label={`Minutes used by ${nameOf(r)}`} aria-valuemin={0} aria-valuemax={r.capMinutes} aria-valuenow={r.usedMinutes}
                                aria-valuetext={`${num(r.usedMinutes)} of ${num(r.capMinutes)} minutes used`}
                                className="mt-1 h-1.5 w-28 overflow-hidden rounded-full bg-slate-100"
                              >
                                <div className={`h-full rounded-full ${full ? 'bg-red-600' : 'bg-blue-600'}`} style={{ width: `${pct}%` }} />
                              </div>
                              {full && <span className="mt-0.5 block text-xs text-red-700">used up</span>}
                            </>
                          ) : <span className="text-slate-500">not pooled</span>}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-slate-700">
                          {r.sessions.toLocaleString()}
                          <span className="block whitespace-nowrap text-xs text-slate-500">{r.sessions7d.toLocaleString()} in 7 days</span>
                        </td>
                        <td className="min-w-[15rem] max-w-[20rem] px-3 py-2.5 text-xs text-slate-700">
                          {r.integration && (r.integration.sessions.length > 0 || r.integration.calls.length > 0) ? (
                            <>
                              {r.integration.sessions.length > 0 && <span className="block"><span className="text-slate-500">Sessions:</span> {integrationCountsText(r.integration.sessions)}</span>}
                              {r.integration.calls.length > 0 && <span className="block"><span className="text-slate-500">API calls:</span> {integrationCountsText(r.integration.calls)}</span>}
                              {r.integration.directAgent && <span className="block break-all"><span className="text-slate-500">Direct calls from:</span> <span className="font-mono">{r.integration.directAgent}</span></span>}
                            </>
                          ) : <span className="text-slate-400">—</span>}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-slate-700">
                          {r.lastSessionAt ? <time dateTime={r.lastSessionAt}>{whenText(r.lastSessionAt)}</time> : <span className="text-slate-400">Never</span>}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-slate-700">
                          {r.createdAt ? <time dateTime={r.createdAt}>{dayText(r.createdAt)}</time> : <span className="text-slate-400">—</span>}
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex justify-end gap-2">
                            <button
                              type="button" onClick={(e) => open({ kind: 'add_minutes', partnerId: r.partnerId }, e.currentTarget)}
                              disabled={pending || !r.pooled} title={r.pooled ? undefined : NOT_POOLED} aria-description={r.pooled ? undefined : NOT_POOLED}
                              className={`${secondaryButton} whitespace-nowrap px-2.5 py-1.5`}
                            >
                              <Plus className="h-3.5 w-3.5" aria-hidden />Add minutes<span className="sr-only"> to {nameOf(r)}</span>
                            </button>
                            <button
                              type="button" onClick={(e) => open({ kind: suspended ? 'resume' : 'suspend', partnerId: r.partnerId }, e.currentTarget)}
                              disabled={pending}
                              className={`${secondaryButton} whitespace-nowrap px-2.5 py-1.5 ${suspended ? '' : 'border-red-300 text-red-700 hover:bg-red-50'}`}
                            >
                              {suspended ? <Play className="h-3.5 w-3.5" aria-hidden /> : <Ban className="h-3.5 w-3.5" aria-hidden />}
                              {suspended ? 'Resume' : 'Suspend'}<span className="sr-only"> {nameOf(r)}</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                      {recordsOpen && r.records && (
                        <tr id={`records-${r.partnerId}`} className="border-t border-slate-100 bg-slate-50/60">
                          <td colSpan={10} className="px-3 py-3"><RecordsPanel records={r.records} signedUp={r.createdAt} /></td>
                        </tr>
                      )}
                      </Fragment>
                    );
                  })}
                  {shown.length === 0 && (
                    <tr className="border-t border-slate-100">
                      <td colSpan={10} className="px-3 py-6 text-center text-slate-500">No partner matches &ldquo;{filter.trim()}&rdquo;.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}

          {q && all.length > 0 && (
            <p className="mt-3 text-sm text-slate-500" aria-live="polite">{shown.length.toLocaleString()} of {all.length.toLocaleString()} shown.</p>
          )}
        </>
      )}
    </>
  );
}

const utcDayText = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', month: 'short', day: 'numeric' });

function RecordBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <h3 className="text-xs font-semibold text-slate-900">{title}</h3>
      <div className="mt-1 space-y-0.5 text-xs text-slate-700">{children}</div>
    </div>
  );
}
const none = <span className="text-slate-400">none</span>;

/** One partner's usage records: counts and labels only. Days are UTC days. */
function RecordsPanel({ records, signedUp }: { records: UsageRecords; signedUp: string }) {
  const { firstUse, linkOptions: o, students, apiErrors, linkRejects, origins } = records;
  const peak = Math.max(1, ...students.perDay);
  const anySessions = o.mode.length > 0;
  return (
    <div className="grid gap-x-8 gap-y-4 sm:grid-cols-2 xl:grid-cols-3">
      <RecordBlock title="Time to first use">
        {firstUse ? (
          <>
            <p>Signed up {firstUse.signedUpAt ? dayText(firstUse.signedUpAt) : signedUp ? dayText(signedUp) : 'on a date not known'}</p>
            {firstUseLines(firstUse).map((line) => <p key={line}>{line}</p>)}
          </>
        ) : <p className="text-slate-500">No dashboard account, so no dates are kept.</p>}
      </RecordBlock>
      <RecordBlock title="Link options used, last 14 days">
        {anySessions ? (
          <>
            <p><span className="text-slate-500">Mode:</span> {countsText(o.mode)}</p>
            <p><span className="text-slate-500">Language:</span> {countsText(o.language)}</p>
            <p><span className="text-slate-500">Language switching:</span> {countsText(o.switching)}</p>
            <p><span className="text-slate-500">Kind:</span> {countsText(o.kind)}</p>
          </>
        ) : <p>{none}</p>}
      </RecordBlock>
      <RecordBlock title="Distinct students per day, last 14 days">
        <div
          role="img" className="flex h-8 items-end gap-0.5"
          aria-label={`Distinct students per day from ${utcDayText(students.firstDay)}: ${students.perDay.join(', ')}`}
        >
          {students.perDay.map((n, i) => (
            <div key={i} title={`${n} on day ${i + 1} of 14`} className={`w-2.5 rounded-sm ${n > 0 ? 'bg-blue-600' : 'bg-slate-200'}`} style={{ height: n > 0 ? `${Math.max(12, (n / peak) * 100)}%` : '2px' }} />
          ))}
        </div>
        <p className="tabular-nums text-slate-500">{students.perDay.join(' ')}</p>
        <p><span className="font-semibold text-slate-900">{students.total.toLocaleString()}</span> distinct {students.total === 1 ? 'student' : 'students'} in the 14 days (UTC days, from {utcDayText(students.firstDay)})</p>
      </RecordBlock>
      <RecordBlock title="API errors, last 14 days">
        {apiErrors.length > 0 ? apiErrors.map((e) => <p key={e.label}><span className="font-mono">{e.label}</span> × {e.count.toLocaleString()}</p>) : <p>{none}</p>}
      </RecordBlock>
      <RecordBlock title="Rejected session links, last 14 days">
        {linkRejects.length > 0 ? linkRejects.map((e) => <p key={e.label}>{e.label} × {e.count.toLocaleString()}</p>) : <p>{none}</p>}
      </RecordBlock>
      <RecordBlock title="Where API calls come from, last 14 days">
        {origins.length > 0 ? origins.map((g) => (
          <p key={g.ip} className="break-all">{originLabel(g.provider)} × {g.count.toLocaleString()} <span className="font-mono text-slate-500">{g.ip}</span></p>
        )) : <p>{none}</p>}
      </RecordBlock>
    </div>
  );
}

/** The company the owner signed up with, else the partner row's name. */
function nameOf(r: DashAdminPartnerRow | undefined): string {
  return r ? r.owner?.company || r.name || r.partnerId : '';
}
