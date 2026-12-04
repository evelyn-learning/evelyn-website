/**
 * What a movable graph holds, kept in the page for the tutor's turns (graph-explore.ts). Every turn is told the
 * values as they stand when it is sent, and which letters were moved since the turn before: told only of a move
 * once, the tutor went on speaking of where a slider had been ("h = 0.2" after it was at 0.9), and read the zeros of
 * the starting curve off its own record as the present values (Praveen, portal-5dbd3034 flags 1 to 3).
 * One session per page, so one module-level record. No React.
 */
import type { V2BoardTouch } from './graph-explore';

let current: { title?: string; values: Record<string, number> } | null = null;
let moved: string[] = [];
const listeners = new Set<() => void>();

/** A movable graph is on screen with these values (it has been drawn, or drawn again). Not a move. */
export function noteBoardValues(title: string | undefined, values: Record<string, number>): void {
  current = { ...(title ? { title } : {}), values: { ...values } };
}

/** A slider was moved: `values` is everything the graph now holds, `letter` the one just changed. */
export function recordBoardTouch(title: string | undefined, values: Record<string, number>, letter: string): void {
  if (current && current.title !== title) moved = [];
  current = { ...(title ? { title } : {}), values: { ...values } };
  if (!moved.includes(letter)) moved = [...moved, letter];
  listeners.forEach((fn) => fn());
}

/** What the graph holds now, with the letters moved since the last turn took it (those are taken once). */
export function takeBoardTouch(): V2BoardTouch | null {
  if (!current) return null;
  const t = { ...current, values: { ...current.values }, moved };
  moved = [];
  return t;
}
/** A move the tutor has not been told of. */
export function hasBoardTouch(): boolean { return moved.length > 0; }
export function onBoardTouch(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; }
