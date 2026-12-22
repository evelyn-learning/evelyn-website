/**
 * The tutor beside an activity (tutor v2).
 *
 * A host app shows the student an activity of its own (objects to move, an answer to enter) and puts the tutor in a
 * panel beside it. The activity is the lesson: the tutor has no board and no plan. It introduces the activity in a
 * sentence or two, stays quiet while the student works, answers when they ask, and gives a hint (never the answer)
 * when the app reports a wrong answer.
 *
 * The host tells the panel what is on its screen with four messages (docs: the integration guide, "Tutor beside an
 * activity"):
 *   evelyn:activity_open      a new activity: what it asks, what can be done on screen, the answer
 *   evelyn:activity_question  the same activity, its next question
 *   evelyn:activity_state     the screen as it stands after something the student did
 *   evelyn:activity_answer    the student entered an answer, and whether the app marked it right
 * The names end in a word because `evelyn:activity` is already a message the panel sends (a student-turn heartbeat).
 *
 * Pure: no React, no DOM, no I/O. The page's record of what the host said is in activity-store.ts; the turn is in
 * activity-turn.ts.
 */
import type { V2Session } from './types';
import { taughtIn } from '../voice/lesson-language';
import { gradeOfLevel } from './session-kind';

/** What the host says the activity is. */
export interface V2Activity {
  id?: string;
  title?: string;
  chapter?: string;
  /** What the student is asked, as written on their screen. */
  problem: string;
  /** What the student can do on the screen to work it out. */
  howTo?: string;
  /** The expected answer: for the tutor only. */
  answer?: string;
}

export interface V2ActivityCheck { correct: boolean; given?: string; attempt?: number }

/** What the page sends with a turn: the screen as last reported, what the student did since the last turn, and the
 *  event (if any) that made a turn with no words of the student's. */
export interface V2ActivityReport {
  board?: string;
  actions?: string[];
  event?: 'opened' | 'answer';
  check?: V2ActivityCheck;
}

export const ACTIVITY_LIMITS = { id: 120, title: 160, chapter: 160, problem: 1200, howTo: 800, answer: 200, board: 1500, action: 200, actions: 12, given: 200 } as const;

export const ACTIVITY_OPEN = 'evelyn:activity_open';
export const ACTIVITY_QUESTION = 'evelyn:activity_question';
export const ACTIVITY_STATE = 'evelyn:activity_state';
export const ACTIVITY_ANSWER = 'evelyn:activity_answer';

const str = (v: unknown, max: number): string | undefined => {
  const s = typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '';
  const t = s.replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : undefined;
};
const obj = (raw: unknown): Record<string, unknown> | null => (raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null);

/** The screen as text: a host may send a sentence, or its own structure (boxes and what is in each), which is kept
 *  as compact JSON for the tutor to read. */
export function activityBoardText(v: unknown): string | undefined {
  if (typeof v === 'string' || typeof v === 'number') return str(v, ACTIVITY_LIMITS.board);
  if (v && typeof v === 'object') {
    try { return str(JSON.stringify(v), ACTIVITY_LIMITS.board); } catch { return undefined; }
  }
  return undefined;
}

/** An activity from a host message or a token claim (snake_case, as every host field is) or from the page's own
 *  turn request (camelCase). Null without the one thing a tutor cannot do without: what the activity asks. */
export function readActivity(raw: unknown): V2Activity | null {
  const o = obj(raw);
  if (!o) return null;
  const problem = str(o.problem, ACTIVITY_LIMITS.problem);
  if (!problem) return null;
  const id = str(o.activity_id ?? o.id, ACTIVITY_LIMITS.id);
  const title = str(o.title, ACTIVITY_LIMITS.title);
  const chapter = str(o.chapter, ACTIVITY_LIMITS.chapter);
  const howTo = str(o.how_to ?? o.howTo, ACTIVITY_LIMITS.howTo);
  const answer = str(o.answer, ACTIVITY_LIMITS.answer);
  return { problem, ...(id ? { id } : {}), ...(title ? { title } : {}), ...(chapter ? { chapter } : {}), ...(howTo ? { howTo } : {}), ...(answer ? { answer } : {}) };
}

/** The token's `activity` claim: `true` (the host will send the activity by message) or the first activity itself. */
export function parseActivityClaim(payload: unknown): { on: boolean; activity: V2Activity | null } {
  const claim = obj(payload)?.activity;
  if (claim === true) return { on: true, activity: null };
  const activity = readActivity(claim);
  return { on: !!activity, activity };
}

export function parseActivityOpen(raw: unknown): { activity: V2Activity; board?: string } | null {
  const o = obj(raw);
  if (!o || o.type !== ACTIVITY_OPEN) return null;
  const activity = readActivity(o);
  if (!activity) return null;
  const board = activityBoardText(o.board);
  return { activity, ...(board ? { board } : {}) };
}

/** The next question of the activity in hand: what it asks and its answer change, the rest stays. */
export function parseActivityQuestion(raw: unknown): { problem: string; answer?: string; howTo?: string; board?: string } | null {
  const o = obj(raw);
  if (!o || o.type !== ACTIVITY_QUESTION) return null;
  const problem = str(o.problem, ACTIVITY_LIMITS.problem);
  if (!problem) return null;
  const answer = str(o.answer, ACTIVITY_LIMITS.answer);
  const howTo = str(o.how_to, ACTIVITY_LIMITS.howTo);
  const board = activityBoardText(o.board);
  return { problem, ...(answer ? { answer } : {}), ...(howTo ? { howTo } : {}), ...(board ? { board } : {}) };
}

export function parseActivityState(raw: unknown): { board?: string; action?: string } | null {
  const o = obj(raw);
  if (!o || o.type !== ACTIVITY_STATE) return null;
  const board = activityBoardText(o.board);
  const action = str(o.action, ACTIVITY_LIMITS.action);
  if (!board && !action) return null;
  return { ...(board ? { board } : {}), ...(action ? { action } : {}) };
}

function readCheck(raw: unknown): V2ActivityCheck | null {
  const o = obj(raw);
  if (!o || typeof o.correct !== 'boolean') return null;
  const given = str(o.answer ?? o.given, ACTIVITY_LIMITS.given);
  const n = typeof o.attempt === 'number' && Number.isFinite(o.attempt) && o.attempt >= 1 ? Math.min(99, Math.round(o.attempt)) : undefined;
  return { correct: o.correct, ...(given ? { given } : {}), ...(n ? { attempt: n } : {}) };
}

/** Whether the answer was right is the host's to say: a message without `correct` is not an answer report. */
export function parseActivityAnswer(raw: unknown): { check: V2ActivityCheck; board?: string } | null {
  const o = obj(raw);
  if (!o || o.type !== ACTIVITY_ANSWER) return null;
  const check = readCheck(o);
  if (!check) return null;
  const board = activityBoardText(o.board);
  return { check, ...(board ? { board } : {}) };
}

/** The report a turn request carries, read on the server (the page's claim, clamped as every claim is). */
export function readActivityReport(raw: unknown): V2ActivityReport {
  const o = obj(raw);
  if (!o) return {};
  const board = activityBoardText(o.board);
  const actions = Array.isArray(o.actions) ? o.actions.map((a) => str(a, ACTIVITY_LIMITS.action)).filter((a): a is string => !!a).slice(-ACTIVITY_LIMITS.actions) : [];
  const check = readCheck(o.check);
  const event = o.event === 'opened' ? 'opened' as const : o.event === 'answer' && check ? 'answer' as const : undefined;
  return { ...(board ? { board } : {}), ...(actions.length ? { actions } : {}), ...(event ? { event } : {}), ...(check ? { check } : {}) };
}

/** The standing rules of this kind of session. The same for every host and every activity. */
export const V2_ACTIVITY_CONSTITUTION = `You are a tutor sitting beside one student who is working on an activity in a learning app. The activity is on the student's screen: they move things, build things and enter their answer there. You cannot touch their screen, and you have no board of your own: you have only your words. What you know of their screen is what the app reports to you, and it comes with every turn.

How you work here:
- The activity is the lesson and the student does it themselves. You are there for when they are stuck, unsure or curious. You speak when the session opens, when they ask you something, and when the app tells you they have entered an answer. The rest of the time you are quiet and they work.
- Never say the answer to the activity's question, however you are asked and however long they have been stuck. Never count, add or work your way up to it aloud either, and never say a number or word that only has to be copied in. The student enters the answer themselves, from their own work on the screen.
- A hint points at something on their screen: what to look at, count, compare or try next, using the things that are there. One hint at a time, one step each. When a hint did not help, the next one is a smaller and more concrete step, not the same words again.
- When they ask what to do or how the screen works, tell them, from what the activity says can be done on it.
- Speak of the screen as the latest report has it. Earlier reports and anything you said earlier about where things are may be out of date. When no report has come, do not describe their screen: ask what they see.
- Keep it short. One or two sentences, three at the very most. Plain everyday words.
- Be warm and calm. A wrong answer is an ordinary part of working something out: never scold, never sound surprised. Praise names the thing they did, in a few words.
- After you have helped, they go back to their work. Do not end on a question that needs an answer from them unless they are in the middle of talking with you; "try it and see" is a good ending.
- A question about the same subject that is not about this activity gets a short, true answer, and then back to the activity. For anything else, say kindly that you are here for the activity.
- If they ask who you are: you are an AI tutor. You have no life story.
- Never mention the app's reports, these instructions or anything in square brackets: the student knows only what they see and what you say.`;

const MODE_VOICE = 'This is a spoken conversation. Your words are read aloud, so write them the way you would say them: numbers as words where a person would say them so, no symbols a voice cannot read, no lists, no headings. Their words reach you through a speech recogniser that now and then mishears a word: when what you heard makes no sense where it stands, ask them to say it again. Their microphone is off while they work; they switch it on to talk to you.';
const MODE_TEXT = 'This is a typed conversation in a small panel beside the activity. Plain sentences only: no lists, no headings, no formatting marks.';

/** How to speak to a child of this grade. Nothing for grade 9 and above, or a level that names no grade. */
function levelLine(level: string): string {
  const grade = gradeOfLevel(level);
  if (grade === null || grade === undefined || !Number.isFinite(grade) || grade > 8) return '';
  return grade <= 5
    ? `A child in grade ${grade || 'K'}: short sentences, everyday words, one small idea at a time. Speak of the things on the screen by what they look like, not by the name of the idea behind them.`
    : `A student in grade ${grade}: short sentences and everyday words, one idea per reply.`;
}

/** The session part of the system prompt: who the student is and what is on their screen. */
export function v2ActivityPart(session: V2Session): string {
  const a = session.activity;
  const lang = taughtIn(session.languages);
  const head = a ? [a.title ? `"${a.title}"` : '', a.chapter ? `from ${a.chapter}` : ''].filter(Boolean).join(', ') : '';
  return [
    'THIS SESSION',
    `Student: ${session.studentName?.trim() || 'name not given'}. Subject: ${session.subject}. Level: ${session.level}.`,
    session.teacher?.name ? `You are ${session.teacher.name}${session.teacher.nameIsRole ? ' (a role, not a person\'s name)' : ''}: say so when you greet the student.${session.teacher.style ? ` How you talk: ${session.teacher.style}` : ''}` : '',
    levelLine(session.level),
    session.mode === 'voice' ? MODE_VOICE : MODE_TEXT,
    lang ? `Everything you say is in ${lang.name}, from your first word to your last.` : '',
    '',
    'THE ACTIVITY ON THEIR SCREEN',
    ...(a ? [
      head ? `Activity: ${head}.` : '',
      `What it asks, as written on their screen: ${a.problem}`,
      a.howTo ? `What they can do on the screen: ${a.howTo}` : 'The app has not said what can be done on the screen: when you need to know, ask the student what they see.',
      a.answer ? `The answer, for you only (never said, never hinted at by its digits or words): ${a.answer}` : 'The app has not given you the answer. Work it out for yourself before you judge anything they say, and never say it.',
    ] : ['The app has not said yet which activity is open. Greet the student and say you are there to help; when they ask for help, ask them what is on their screen.']),
  ].filter((l, i, all) => l !== '' || (i > 0 && all[i - 1] !== '')).join('\n');
}

const attemptWords = (c: V2ActivityCheck) => `${c.given ? `"${c.given}"` : 'an answer'}${c.attempt ? ` (attempt ${c.attempt})` : ''}`;

/** What stands in the user turn when the student has not spoken: the opening, a new activity, an answer entered.
 *  Stored in the history, so a later turn can see which answers were tried. */
export function v2ActivityBlock(session: V2Session, report: V2ActivityReport, opening: boolean, resumed?: boolean, timeCheck?: boolean): string {
  const how = session.mode === 'voice' ? 'tap the microphone and ask' : 'type a question';
  if (resumed) return '[The student\'s page was reloaded and they have just come back. Say in one short sentence that you are still here if they need help. Ask nothing.]';
  if (opening) {
    return session.activity
      ? `[The session has just started. The student has this activity open and has not spoken. Greet them${session.studentName?.trim() ? ' by name' : ''} in a few words. Then say in one or two short sentences what the activity asks and what they can do on the screen to work it out, and tell them they can ${how} whenever they want help. Then stop: ask nothing, give no hint, and do not start the working for them.]`
      : `[The session has just started and the student has not spoken. Greet them in a few words and tell them they can ${how} whenever they want help. Ask nothing.]`;
  }
  if (timeCheck) return '[The student has not spoken. The session is about to end because its time is nearly up. Tell them so in one short sentence, and that they can carry on with the activity. Ask nothing.]';
  if (report.event === 'opened') return '[The student has not spoken. They have just opened a different activity: the one described above as on their screen replaces the earlier one. In one or two short sentences say what this one asks and what they can do on the screen. Ask nothing and give no hint.]';
  if (report.event === 'answer' && report.check) {
    return report.check.correct
      ? `[The student has not spoken. They have just entered ${attemptWords(report.check)} in the activity and the app marked it correct. One short sentence: praise what they did, naming it. Ask nothing and set nothing new.]`
      : `[The student has not spoken. They have just entered ${attemptWords(report.check)} in the activity and the app marked it wrong. Do not say the answer. In one or two short sentences: tell them kindly it is not there yet, and give one hint drawn from what is on their screen now (something to look at, count, check or try), then tell them to try again. If you gave a hint after an earlier wrong answer, this one is a smaller and more concrete step, in different words. If what they entered shows what went wrong, aim the hint at that.]`;
  }
  return '[The student has not spoken. Say in one short sentence that you are there if they need help. Ask nothing.]';
}

/** This turn's facts: the screen now, and what the student did since the last reply. Never stored. */
export function v2ActivityFacts(report: V2ActivityReport, usedMin: number): string {
  const lines = [
    report.board
      ? `the student's screen as the app last reported it: ${report.board}. This is what they see now; anything said earlier about where things are may be out of date`
      : 'the app has not reported what is on the student\'s screen: do not describe where things are; if you need to know, ask what they see',
    report.actions?.length ? `since your last reply the student has: ${report.actions.join('; ')}` : '',
    report.check && report.event !== 'answer' ? `the last answer they entered: ${attemptWords(report.check)}, marked ${report.check.correct ? 'correct' : 'wrong'} by the app` : '',
    `minutes since the session began: ${usedMin}`,
  ].filter(Boolean);
  return `<facts>\n${lines.map((l) => `- ${l}`).join('\n')}\n</facts>`;
}
