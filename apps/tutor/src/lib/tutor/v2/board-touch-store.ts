/**
 * What the student has set on a movable graph, held in the page until the next turn takes it (graph-explore.ts).
 * One session per page, so one module-level record. No React.
 */
import type { V2BoardTouch } from './graph-explore';

let pending: V2BoardTouch | null = null;
const listeners = new Set<() => void>();

/** A slider was moved: `values` is everything the graph now holds, `moved` the letter just changed. */
export function recordBoardTouch(title: string | undefined, values: Record<string, number>, moved: string): void {
  const before = pending && pending.title === title ? pending.moved : [];
  pending = { ...(title ? { title } : {}), values: { ...values }, moved: before.includes(moved) ? before : [...before, moved] };
  listeners.forEach((fn) => fn());
}

/** The touch owed to the next turn, taken once. */
export function takeBoardTouch(): V2BoardTouch | null { const t = pending; pending = null; return t; }
export function hasBoardTouch(): boolean { return pending !== null; }
export function onBoardTouch(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; }
