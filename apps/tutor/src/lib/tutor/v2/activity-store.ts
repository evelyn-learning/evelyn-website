/**
 * What the host app has said about its activity, kept in the page for the tutor's turns (activity.ts). The embed
 * page writes here as the host's messages arrive; each turn takes the screen as it stands and what happened since
 * the last one. One session per page, so one module-level record (as board-touch-store.ts). No React.
 */
import { ACTIVITY_LIMITS, type V2Activity, type V2ActivityCheck, type V2ActivityReport } from './activity-shape';

let on = false;
let activity: V2Activity | null = null;
let board: string | undefined;
let actions: string[] = [];
let check: V2ActivityCheck | undefined;
/** The event the tutor has not answered yet: it makes a turn with no words of the student's. */
let event: 'opened' | 'answer' | null = null;
const listeners = new Set<() => void>();

/** This page is an activity session (the token's claim), with the first activity if the token carried it. */
export function enterActivityMode(first: V2Activity | null): void {
  on = true;
  if (first && !activity) activity = first;
}
export function activityModeOn(): boolean { return on; }
export function currentActivity(): V2Activity | null { return activity; }

const same = (a: V2Activity, b: V2Activity) => (a.id || b.id ? a.id === b.id : true) && a.problem === b.problem;

/** The host opened an activity. The same one announced again changes nothing. */
export function hostActivityOpened(a: V2Activity, screen?: string): void {
  if (activity && same(activity, a)) { activity = a; if (screen) board = screen; return; }
  activity = a; board = screen; actions = []; check = undefined; event = 'opened';
  listeners.forEach((fn) => fn());
}

/** The activity's next question: no event, the student is at work. */
export function hostActivityQuestion(q: { problem: string; answer?: string; howTo?: string; board?: string }): void {
  activity = { ...(activity ?? {}), problem: q.problem, answer: q.answer, ...(q.howTo ? { howTo: q.howTo } : {}) } as V2Activity;
  if (activity.answer === undefined) delete activity.answer;
  if (q.board) board = q.board;
  check = undefined; if (event === 'answer') event = null;
}

/** The screen after something the student did: kept for the next turn, never a turn of its own. */
export function hostActivityState(screen?: string, action?: string): void {
  if (screen) board = screen;
  if (action) actions = [...actions, action].slice(-ACTIVITY_LIMITS.actions);
}

/** The student entered an answer and the host marked it. */
export function hostActivityAnswer(c: V2ActivityCheck, screen?: string): void {
  if (screen) board = screen;
  check = c; event = 'answer';
  listeners.forEach((fn) => fn());
}

/** What goes with the turn being sent. The moves and the event are taken once; the screen and the last check stay. */
export function takeActivityReport(): V2ActivityReport {
  const r: V2ActivityReport = { ...(board ? { board } : {}), ...(actions.length ? { actions } : {}), ...(event ? { event } : {}), ...(check ? { check } : {}) };
  actions = []; event = null;
  return r;
}
export function hasActivityEvent(): boolean { return event !== null; }
export function onActivityEvent(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; }
// The conversation's seconds (partner-pool.ts activityChargedSec): the session is charged these, not the time the
// student spends at work on the host's screen. A turn, the tutor's speech and an open microphone each say "a
// conversation is going on until then"; the seconds inside those stretches are counted.
let activeMs = 0;
let countedTo = 0;
let activeUntil = 0;
/** After a reply has been written or said: the time given to read it or take it in. */
export const ACTIVITY_REPLY_TAIL_MS = 15000;
/** A conversation is going on from now until `untilMs` (a turn running, speech playing, the microphone on). */
export function markActivityConversation(untilMs: number, nowMs: number = Date.now()): void {
  settleActivityConversation(nowMs);
  if (untilMs > activeUntil) activeUntil = untilMs;
  if (countedTo < nowMs) countedTo = nowMs;
}
function settleActivityConversation(nowMs: number): void {
  const end = Math.min(nowMs, activeUntil);
  if (end > countedTo) { activeMs += end - countedTo; countedTo = end; }
}
/** The seconds of conversation so far. */
export function activityActiveSec(nowMs: number = Date.now()): number {
  settleActivityConversation(nowMs);
  return Math.round(activeMs / 1000);
}

/** Tests, and a page that leaves activity mode. */
export function resetActivityStore(): void { on = false; activity = null; board = undefined; actions = []; check = undefined; event = null; listeners.clear(); activeMs = 0; countedTo = 0; activeUntil = 0; }
