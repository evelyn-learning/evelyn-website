/**
 * Tutor brain v2 — the browser's side of one turn: POST the state, read the
 * SSE events (api/tutor/brain-v2/turn). No React and no DOM beyond fetch, so
 * it is unit-tested with a stub fetch.
 */
import type { V2BoardTouch } from './graph-explore';
import type { V2State, V2ToolCall } from './types';

export interface V2ClientSession {
  studentName?: string;
  subject: string;
  level: string;
  mode: 'text' | 'voice';
  voiceGender?: 'female' | 'male';
  /** The session's teaching languages, the lesson's own first (types.ts V2Session). */
  languages?: string[];
  timeBoxMinutes?: number;
  /** The host's wrap minute (types.ts V2Session). */
  wrapMinutes?: number;
  /** The most minutes the session may run (types.ts V2Session). */
  stopCeilingMinutes?: number;
  lessonPlanId?: string;
  /** What the student asked to learn, when there is no lesson plan (a topic typed on the demo page, a partner's free practice). */
  topic?: string;
  teacher?: { name: string; nameIsRole?: boolean; style?: string; intro?: string; background?: string };
  trial?: boolean;
  background?: string[];
  /** The languages the token lets the lesson change to (`switch_languages`); the turn route applies the partner's rule. */
  switchLanguages?: unknown;
  /** The partner checks the learner's working level once and remembers it (working-level.ts). */
  levelCheck?: boolean;
  /** The partner measures pronunciation in spoken lessons (pronunciation.ts). */
  pronunciation?: boolean;
  /** The tutor sits beside an activity of the host's app (activity.ts), and the activity if the host has named it. */
  activityMode?: boolean;
  activity?: import('./activity').V2Activity;
}

export interface V2TurnDone {
  spoken: string;
  state: V2State;
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheCreationTokens: number; model?: string };
  firstTextMs: number | null;
  totalMs: number;
  /** Task 7q: session debug events the turn asks the client to record (v2_support_step, v2_retest_*, v2_practice_signal). */
  events?: Array<{ type: string; message: string }>;
}

export type V2HomeworkFrame =
  | { type: 'homework-keyed-verdict'; part: string; verdict: 'correct' | 'incorrect'; value?: string }
  | { type: 'homework-problem-done' }
  | { type: 'homework-sheet-solved'; n: number; position: number; solved: number[]; total: number };

export interface V2TurnRequest {
  session: V2ClientSession;
  state: V2State;
  studentSaid: string | null;
  silenceSeconds?: number;
  resumed?: boolean;
  reopened?: boolean;
  timeCheck?: boolean;
  /** The lesson's language was changed after the last reply (v2/language-switch.ts): the code it was in. */
  languageChangedFrom?: string;
  /** Other voices in the room, left out this many times: the tutor tells the student once (room-voices.ts). */
  roomVoices?: number;
  /** The person has just closed a reviewer's note (V2FlagBar). */
  afterNote?: boolean;
  /** What the student has set on a movable graph since the last turn (v2/graph-explore.ts). */
  boardTouch?: V2BoardTouch;
  /** What a second recogniser, set for the taught language, heard of these words (voice/second-hearing.ts). */
  heardAlso?: string;
  /** An activity session: the host's screen as last reported and what happened since the last turn (activity-store.ts). */
  activityReport?: import('./activity').V2ActivityReport;
  embedToken?: string;
  signal?: AbortSignal;
  onText?: (delta: string) => void;
  onToolCall?: (call: V2ToolCall) => void;
  onBoardOpen?: () => void;
  onBoardWithdraw?: (id: string) => void;
  /** Homework mode's frames (v2/homework.ts): a verdict of the answer check, and the problem done. */
  onHomework?: (ev: V2HomeworkFrame) => void;
  fetchImpl?: typeof fetch;
}

/** Runs one turn. Resolves with the `done` event; rejects on an HTTP error, an `error` event or a stream that ends without `done`. */
export async function streamV2Turn(req: V2TurnRequest): Promise<V2TurnDone> {
  const doFetch = req.fetchImpl ?? fetch;
  const res = await doFetch('/api/tutor/brain-v2/turn', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(req.embedToken ? { 'x-embed-token': req.embedToken } : {}) },
    body: JSON.stringify({ session: req.session, state: req.state, studentSaid: req.studentSaid, ...(req.heardAlso ? { heardAlso: req.heardAlso } : {}), ...(req.silenceSeconds ? { silenceSeconds: req.silenceSeconds } : {}), ...(req.resumed ? { resumed: true } : {}), ...(req.reopened ? { reopened: true } : {}), ...(req.timeCheck ? { timeCheck: true } : {}), ...(req.roomVoices ? { roomVoices: req.roomVoices } : {}), ...(req.afterNote ? { afterNote: true } : {}), ...(req.boardTouch ? { boardTouch: req.boardTouch } : {}), ...(req.activityReport ? { activityReport: req.activityReport } : {}), ...(req.languageChangedFrom ? { languageChangedFrom: req.languageChangedFrom } : {}) }),
    signal: req.signal,
  });
  if (!res.ok || !res.body) {
    let detail = '';
    try { detail = ((await res.json()) as { error?: string }).error ?? ''; } catch { /* not JSON */ }
    throw new Error(`tutor turn failed (${res.status})${detail ? `: ${detail}` : ''}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buf = '';
  let done: V2TurnDone | null = null;
  const handle = (frame: string) => {
    for (const line of frame.split('\n')) {
      if (!line.startsWith('data: ')) continue;
      const ev = JSON.parse(line.slice(6)) as { type: string } & Record<string, unknown>;
      if (ev.type === 'text' && typeof ev.delta === 'string') req.onText?.(ev.delta);
      else if (ev.type === 'board-open') req.onBoardOpen?.();
      else if (ev.type === 'board-withdraw' && typeof ev.id === 'string') req.onBoardWithdraw?.(ev.id);
      else if (ev.type === 'tool-call') req.onToolCall?.(ev as unknown as V2ToolCall);
      else if (ev.type === 'homework-keyed-verdict' && typeof ev.part === 'string' && (ev.verdict === 'correct' || ev.verdict === 'incorrect')) req.onHomework?.({ type: 'homework-keyed-verdict', part: ev.part, verdict: ev.verdict, ...(typeof ev.value === 'string' ? { value: ev.value } : {}) });
      else if (ev.type === 'homework-problem-done') req.onHomework?.({ type: 'homework-problem-done' });
      else if (ev.type === 'homework-sheet-solved' && typeof ev.n === 'number' && typeof ev.position === 'number' && Array.isArray(ev.solved) && typeof ev.total === 'number') req.onHomework?.({ type: 'homework-sheet-solved', n: ev.n, position: ev.position, solved: (ev.solved as unknown[]).filter((x): x is number => typeof x === 'number'), total: ev.total });
      else if (ev.type === 'done') done = ev as unknown as V2TurnDone;
      else if (ev.type === 'error') throw new Error(typeof ev.message === 'string' ? ev.message : 'tutor turn failed');
    }
  };
  for (;;) {
    const { value, done: end } = await reader.read();
    if (value) buf += decoder.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n\n')) >= 0) { const frame = buf.slice(0, i); buf = buf.slice(i + 2); handle(frame); }
    if (end) break;
  }
  if (buf.trim()) handle(buf);
  if (!done) throw new Error('tutor turn ended without a result');
  return done;
}

/** Board tool calls that painted are the ones the whiteboard should draw. */
export function paintsOnBoard(call: V2ToolCall, controlToolNames: ReadonlySet<string>): boolean {
  return !controlToolNames.has(call.name) && !/^not (?:painted|opened)/.test(call.outcome);
}
