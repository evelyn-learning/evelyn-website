/**
 * Numbered choices in a board note, and the student's tap on one.
 *
 * When a spoken answer cannot be made out, the tutor writes the possible answers on the board with a number each
 * (answer-not-heard.ts). Saying the number works; tapping the answer needs no recogniser at all, and works for forms
 * that sound the same. A note whose lines are "1. …", "2. …" (after at most one line that leads into them) is drawn
 * as buttons while a lesson is listening for taps; the tap reaches the tutor as the student's typed answer.
 *
 * Pure but for the listener it holds: no React, no DOM.
 */

export interface BoardChoice { n: number; text: string }
export interface BoardChoices { lead: string | null; choices: BoardChoice[] }

const CHOICE_LINE = /^\s*\(?(\d)\s*[.):：]\s*(\S.*)$/;

/** The numbered choices of a note: two to six lines numbered 1, 2, 3… in order, alone or under one leading line. */
export function boardChoicesOf(text: string): BoardChoices | null {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return null;
  const lead = CHOICE_LINE.test(lines[0]!) ? null : lines[0]!;
  const rest = lead === null ? lines : lines.slice(1);
  if (rest.length < 2 || rest.length > 6) return null;
  const choices: BoardChoice[] = [];
  for (let i = 0; i < rest.length; i++) {
    const m = rest[i]!.match(CHOICE_LINE);
    if (!m || Number(m[1]) !== i + 1) return null;
    choices.push({ n: i + 1, text: m[2]!.trim() });
  }
  return { lead, choices };
}

/** The tap as the tutor reads it: the number they were asked for, and the answer it stands for. */
export const boardChoiceSaid = (c: BoardChoice): string => `${c.n}. ${c.text}`;

type Listener = (choice: BoardChoice) => void;
let listener: Listener | null = null;
const chosen = new Map<string, number>();
let lastTapMs = 0;
/** Two taps closer than this are one (a double tap). */
const TAP_APART_MS = 1500;

/** A lesson that takes taps on choices listens here; the board draws buttons only while one does. */
export function onBoardChoice(fn: Listener): () => void {
  listener = fn;
  return () => { if (listener === fn) listener = null; };
}
export const boardChoicesLive = (): boolean => listener !== null;
/** The student tapped a choice of the note `noteId`. A wrong choice is not the end of the question (local test
 *  embed-1797346585169: told "not quite, look at the three forms again", the buttons were dead), so another choice can be
 *  tapped; the same one again, or a second tap at once, is not taken. */
export function tapBoardChoice(noteId: string, choice: BoardChoice, nowMs: number = Date.now()): boolean {
  if (!listener || chosen.get(noteId) === choice.n || nowMs - lastTapMs < TAP_APART_MS) return false;
  lastTapMs = nowMs;
  chosen.delete(noteId);
  chosen.set(noteId, choice.n);
  if (chosen.size > 200) chosen.delete(chosen.keys().next().value as string);
  listener(choice);
  return true;
}
export const boardChoiceTaken = (noteId: string): number | null => chosen.get(noteId) ?? null;
