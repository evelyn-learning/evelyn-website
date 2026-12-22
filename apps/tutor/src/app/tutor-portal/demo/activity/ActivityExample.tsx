'use client';

/**
 * A stand-in for a host app with an activity of its own (docs: /docs/activity). It embeds the tutor panel from a
 * session link whose token carries `activity: true`, and sends the four evelyn:activity_* messages as a real host
 * would: the activity when the panel says it is ready, the screen after each change, each answer checked.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

interface Activity { id: string; title: string; chapter: string; groups: number; each: number; thing: string; holder: string }
const ACTIVITIES: Activity[] = [
  { id: 'boxes-4x6', title: 'Boxes of cubes', chapter: 'Multiplication and Division', groups: 4, each: 6, thing: 'cubes', holder: 'box' },
  { id: 'bags-3x7', title: 'Bags of marbles', chapter: 'Multiplication and Division', groups: 3, each: 7, thing: 'marbles', holder: 'bag' },
];
const plural = (holder: string) => (holder === 'box' ? 'boxes' : `${holder}s`);
const problemOf = (a: Activity) => `There are ${a.groups} ${plural(a.holder)} with ${a.each} ${a.thing} in each ${a.holder}. How many ${a.thing} are there in total?`;
const howToOf = (a: Activity) => `Press + under a ${a.holder} to put one of the ${a.thing} into it, and − to take one out. Make the ${plural(a.holder)} match the question, then type the total into the answer box and press Check.`;

export function ActivityExample() {
  const [link, setLink] = useState('');
  const [src, setSrc] = useState('');
  const [index, setIndex] = useState(0);
  const activity = ACTIVITIES[index]!;
  const [counts, setCounts] = useState<number[]>(() => Array(ACTIVITIES[0]!.groups).fill(0));
  const [entry, setEntry] = useState('');
  const [verdict, setVerdict] = useState<'correct' | 'wrong' | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const attemptRef = useRef(0);
  const origin = useMemo(() => { try { return src ? new URL(src, window.location.href).origin : ''; } catch { return ''; } }, [src]);

  // ?link=<session link> opens the panel at once.
  useEffect(() => {
    const given = new URLSearchParams(window.location.search).get('link');
    if (given) { setLink(given); setSrc(given); }
  }, []);

  const send = useCallback((message: Record<string, unknown>) => {
    const frame = frameRef.current?.contentWindow;
    if (!frame || !origin) return;
    frame.postMessage(message, origin);
    setLog((was) => [JSON.stringify(message, null, 2), ...was].slice(0, 30));
  }, [origin]);

  const boardOf = useCallback((a: Activity, c: number[], typed: string) => ({ [plural(a.holder)]: c, answer_box: typed || 'empty' }), []);
  const open = useCallback((a: Activity, c: number[]) => send({
    type: 'evelyn:activity_open', activity_id: a.id, title: a.title, chapter: a.chapter,
    problem: problemOf(a), how_to: howToOf(a), answer: a.groups * a.each, board: boardOf(a, c, ''),
  }), [send, boardOf]);

  // The panel says when it can be told; the activity is sent then, and again whenever a different one opens.
  const stateRef = useRef({ activity, counts }); stateRef.current = { activity, counts };
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      const type = (event.data as { type?: unknown } | null)?.type;
      if (type === 'evelyn:activity_ready') open(stateRef.current.activity, stateRef.current.counts);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [open]);

  const change = (box: number, by: 1 | -1) => {
    const next = counts.map((n, i) => (i === box ? Math.max(0, Math.min(12, n + by)) : n));
    if (next[box] === counts[box]) return;
    setCounts(next); setVerdict(null);
    send({ type: 'evelyn:activity_state', action: `${by > 0 ? 'put one of the' : 'took one of the'} ${activity.thing} ${by > 0 ? 'into' : 'out of'} ${activity.holder} ${box + 1}`, board: boardOf(activity, next, entry) });
  };
  const check = () => {
    const value = entry.trim();
    if (!value) return;
    attemptRef.current += 1;
    const correct = Number(value) === activity.groups * activity.each;
    setVerdict(correct ? 'correct' : 'wrong');
    send({ type: 'evelyn:activity_answer', answer: value, correct, attempt: attemptRef.current, board: boardOf(activity, counts, value) });
  };
  const next = () => {
    const i = (index + 1) % ACTIVITIES.length; const a = ACTIVITIES[i]!; const c = Array(a.groups).fill(0) as number[];
    setIndex(i); setCounts(c); setEntry(''); setVerdict(null); attemptRef.current = 0;
    open(a, c);
  };

  return (
    <div>
      <form className="mb-6 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); setSrc(link.trim()); }}>
        <label htmlFor="session-link" className="text-sm font-medium text-slate-700">Session link</label>
        <input id="session-link" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://tutor.evelynlearning.com/embed?token=…  (a token with &quot;activity&quot;: true)" className="min-w-0 flex-1 rounded border border-slate-300 px-3 py-2 text-sm" />
        <button type="submit" className="rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white">Open the tutor</button>
      </form>

      <div className="grid gap-6 lg:grid-cols-[1fr_420px]">
        <section className="rounded-xl border border-slate-200 bg-white p-6" aria-label="The activity">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{activity.chapter} · {activity.title}</p>
          <p className="mt-2 text-xl font-semibold text-slate-900">{problemOf(activity)}</p>
          <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
            {counts.map((n, i) => (
              <div key={i} className="rounded-lg border-2 border-amber-300 bg-amber-50 p-3">
                <div className="flex min-h-[84px] flex-wrap content-start gap-1" aria-label={`${activity.holder} ${i + 1}: ${n} ${activity.thing}`}>
                  {Array.from({ length: n }, (_, k) => <span key={k} className="h-5 w-5 rounded-sm bg-sky-500" />)}
                </div>
                <div className="mt-2 flex items-center justify-between">
                  <button type="button" onClick={() => change(i, -1)} className="h-9 w-9 rounded bg-white text-lg font-bold text-slate-700 shadow" aria-label={`Take one out of ${activity.holder} ${i + 1}`}>−</button>
                  <span className="text-sm text-slate-600">{activity.holder} {i + 1}</span>
                  <button type="button" onClick={() => change(i, 1)} className="h-9 w-9 rounded bg-white text-lg font-bold text-slate-700 shadow" aria-label={`Put one into ${activity.holder} ${i + 1}`}>+</button>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <label htmlFor="answer" className="text-sm font-medium text-slate-700">Total</label>
            <input id="answer" inputMode="numeric" value={entry} onChange={(e) => { setEntry(e.target.value.replace(/[^\d]/g, '').slice(0, 4)); setVerdict(null); }} className="w-24 rounded border border-slate-300 px-3 py-2 text-lg" />
            <button type="button" onClick={check} className="rounded bg-emerald-600 px-4 py-2 text-sm font-semibold text-white">Check</button>
            {verdict && <span className={verdict === 'correct' ? 'font-semibold text-emerald-700' : 'font-semibold text-rose-700'}>{verdict === 'correct' ? 'Correct' : 'Not yet'}</span>}
            <button type="button" onClick={next} className="ml-auto rounded border border-slate-300 px-4 py-2 text-sm text-slate-700">Next activity</button>
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white" aria-label="The tutor panel">
          {src ? (
            <iframe ref={frameRef} src={src} title="Tutor" allow="microphone; autoplay" className="h-[640px] w-full border-0" />
          ) : (
            <p className="p-6 text-sm text-slate-500">Paste a session link above to open the tutor here.</p>
          )}
        </section>
      </div>

      <h2 className="mb-2 mt-8 text-lg font-semibold text-slate-900">Messages sent to the panel (newest first)</h2>
      <pre className="max-h-96 overflow-auto rounded-lg bg-slate-900 p-4 text-xs text-slate-100">{log.length ? log.join('\n\n') : 'Nothing sent yet.'}</pre>
    </div>
  );
}
