/**
 * A second hearing of the student's words, by a recogniser set for the language the lesson teaches.
 *
 * In a language lesson taught in another language the main recogniser is set for the lesson's own language, and a
 * learner's accented words of the language being learned come out as sound-alikes of it ("tu sois" → "to", "sois, s"
 * → "Swamp it"). The same audio heard by the same recogniser set for the taught language alone came out right for
 * about half of one student's answers (portal-d8faa219, her recording replayed 2026-12-15: "tu sois", "Sois S.").
 * So each spoken turn of such a lesson carries both hearings to the tutor (v2/facts.ts v2HeardAlsoLine).
 *
 * This file is the bookkeeping: the second recogniser's turns as they grow, and which of them belong to the words
 * the main recogniser has just delivered. Pure: no socket, no clock of its own.
 */

/** How far back a second hearing may reach for the turn just delivered. */
export const SECOND_HEARING_WINDOW_MS = 15_000;
export const SECOND_HEARING_MAX_CHARS = 300;

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export class SecondHearing {
  private turns = new Map<string, { text: string; at: number; first: number; ended?: boolean }>();
  private takenAt = 0;

  /** The recogniser's cumulative text for one of its turns (every update and the turn's end). */
  update(turnId: string, text: string, nowMs: number, ended = false): void {
    const t = text.trim();
    if (!turnId || !t) return;
    const was = this.turns.get(turnId);
    this.turns.set(turnId, { text: t, at: nowMs, first: was?.first ?? nowMs, ...(ended || was?.ended ? { ended: true } : {}) });
    if (this.turns.size > 40) for (const k of [...this.turns.keys()].slice(0, this.turns.size - 40)) this.turns.delete(k);
  }

  /**
   * What the second recogniser heard of the words just delivered: its turns that grew since the last take and within
   * the window, in order. Null when it heard nothing, or the same as `heard` (nothing to add).
   */
  take(heard: string, nowMs: number, windowMs: number = SECOND_HEARING_WINDOW_MS): string | null {
    const from = Math.max(this.takenAt, nowMs - windowMs);
    const mine = [...this.turns.entries()].filter(([, v]) => v.at > from).sort((a, b) => a[1].first - b[1].first);
    this.takenAt = nowMs;
    for (const [k] of mine) this.turns.delete(k);
    const text = mine.map(([, v]) => v.text).join(' ').replace(/\s+/g, ' ').trim().slice(0, SECOND_HEARING_MAX_CHARS);
    if (!text || plain(text) === plain(heard)) return null;
    return text;
  }

  /** Whether its hearing of the words just delivered is complete: a turn since the last take has ended and none is
   *  still growing. A short answer reaches the two recognisers within a few milliseconds of each other, in either
   *  order, so the caller waits a moment for this before it takes (useSecondHearing takeSoon). */
  settled(nowMs: number, windowMs: number = SECOND_HEARING_WINDOW_MS): boolean {
    const from = Math.max(this.takenAt, nowMs - windowMs);
    const mine = [...this.turns.values()].filter((v) => v.at > from);
    return mine.length > 0 && mine.every((v) => v.ended);
  }

  /** Words that were not the student's (the tutor's own voice, a turn thrown away): forget what was heard up to now. */
  drop(nowMs: number): void { this.turns.clear(); this.takenAt = nowMs; }
}

/** Reads a second hearing a client sent with a turn. */
export function readHeardAlso(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, SECOND_HEARING_MAX_CHARS);
  return t || null;
}
