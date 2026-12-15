/**
 * Tutor brain v2: a spoken answer that could not be made out, in a language lesson taught in another language.
 *
 * The recogniser hears a learner's accented words of the language being learned as sound-alikes of the lesson's own
 * ("que tu sois" → "K2 Sw", "QSwab", "Swim S"; her real recording, replayed, with or without the taught language
 * among the recogniser's hints). Told only to judge by sound, the tutor still asked for the same words again and
 * again: five times in portal-d8faa219, after which the student left.
 *
 * So the count is the engine's, not the tutor's. The tutor calls `answer_not_heard` before any words when what
 * arrived cannot be matched to an answer; the engine counts the misses on the question in hand and answers with the
 * next way to ask, a different one each time: a yes/no on a guess or numbered choices, then typing, then the answer
 * given and the lesson going on. The same request is never made twice, and the lesson never stalls on hearing.
 *
 * Pure, apart from the count it keeps in the state.
 */
import type Anthropic from '@anthropic-ai/sdk';
import type { V2Session, V2State } from './types';
import { lessonTeaches } from '../voice/lesson-language';
import { TUTOR_V2_NOT_HEARD_LADDER } from '../orchestrator/flags';

export const V2_NOT_HEARD_TOOL_NAME = 'answer_not_heard';

export const V2_NOT_HEARD_TOOL: Anthropic.Tool = {
  name: V2_NOT_HEARD_TOOL_NAME,
  description: 'The student\'s spoken answer, as it reached you, cannot be matched to any answer to your question, even by its sound. Call this first, before any words and before any board item, every time that happens, instead of telling them it did not come through or asking again in your own way. The result tells you how to ask this time; do exactly that.',
  input_schema: { type: 'object', properties: {} },
};

/** The lessons the ladder runs in: spoken, open, teaching a language other than the one they are taught in. */
export function v2NotHeardOn(session: V2Session, state?: Pick<V2State, 'closed'>, enabled: boolean = TUTOR_V2_NOT_HEARD_LADDER): boolean {
  return enabled && session.mode === 'voice' && !state?.closed && !session.homework && !session.homeworkSheet
    && !!lessonTeaches(session.subject, [session.course, session.topic, session.plan?.title, session.plan?.id], session.languages);
}

/** What the tutor does on the n-th miss running (1 = the first) on one question. */
export function v2NotHeardStep(n: number): string {
  if (n <= 1) return 'not heard, first time on this question. In a few words say the microphone garbled it (the machine\'s fault, never theirs). Do NOT ask for the same words again. Then one of two, whichever fits: if what arrived resembles one possible answer, ask whether they meant that answer, to be answered yes or no; otherwise write the possible answers on the board, each on its own line with a number ("1. …", "2. …", "3. …"), in one note, and ask them to say the number or tap the answer. End on that one question.';
  if (n === 2) return 'not heard, second time on this question. Do not ask for it aloud again in any form, and no choices this time. In one or two short sentences ask them to type the answer in the box under the board, and stop there.';
  return 'not heard, third time on this question. Stop asking for it, in any form. Say the answer yourself in one sentence and write it on the board, say that you could not check theirs because of the microphone, and go straight on to the next step of the lesson. The next question is a new one: they answer it aloud as usual, so do not ask for typing or a number there unless that answer too cannot be made out. In your session note record that this answer was not checked.';
}

/** The tool's result: counts the miss (once a turn, however often it is called) and gives the step. */
export function v2ApplyNotHeard(state: V2State, nowMs: number): string {
  const was = state.notHeard;
  if (was && was.at === nowMs) return v2NotHeardStep(was.n);
  state.notHeard = { n: Math.min(9, (was?.n ?? 0) + 1), at: nowMs };
  return v2NotHeardStep(state.notHeard.n);
}

/** After a turn: an answer of theirs that was judged (the tool was not called) ends the run of misses. A turn of
 *  silence, with no words of theirs, leaves the count as it is; so does a turn that counted a first or second miss. */
export function v2SettleNotHeard(state: V2State, studentSpoke: boolean, calledThisTurn: boolean): void {
  if (studentSpoke && !calledThisTurn) delete state.notHeard;
  // The third step gave the answer and went on: the question is closed, and the next one starts its own count.
  else if (calledThisTurn && (state.notHeard?.n ?? 0) >= 3) delete state.notHeard;
}

/** The turn's fact while the ladder is on: the rule, and the count so far. */
export function v2NotHeardFact(state: Pick<V2State, 'notHeard'>): string {
  const n = state.notHeard?.n ?? 0;
  return `when a spoken answer cannot be matched to an answer, even by its sound: call ${V2_NOT_HEARD_TOOL_NAME} before any words and do what its result says. Call it every time, also when you already know how you would ask instead: the count it keeps is what picks the next way, and without the call the same request gets made twice. Never tell them yourself that it did not come through, and never ask again in any form (the same words, choices, typing) without the call${n ? `. Answers not heard on the question in hand so far: ${n}; if this one cannot be matched either, call it again for the next way to ask` : ''}`;
}

/** Reads the count a client sent back with the state. */
export function v2ReadNotHeard(raw: unknown): V2State['notHeard'] | undefined {
  const r = raw as { n?: unknown; at?: unknown } | null | undefined;
  if (!r || typeof r !== 'object' || typeof r.n !== 'number' || !Number.isInteger(r.n) || r.n < 1 || typeof r.at !== 'number' || !Number.isFinite(r.at)) return undefined;
  return { n: Math.min(9, r.n), at: r.at };
}
