/**
 * Tutor brain v2 — the facts block (design §4.2).
 *
 * The one thing the runtime adds to a turn. Facts only: nothing in here tells
 * the model what to do.
 */
import { renderBoard } from './board';
import { v2WithoutCutBoardNote } from './interrupted';
import { stripBoardBlocks } from './board-inline';
import { TUTOR_V2_CLOSE_ONE_QUESTION, TUTOR_V2_OPENER_FACT, TUTOR_V2_PART_ASK_EVERY, TUTOR_V2_PART_OFFER_ONCE, TUTOR_V2_TEACH_LEDGER } from '../orchestrator/flags';
import { v2PartAskFacts, v2PartOfPage, v2PlanLabelled } from './part-flow';
import { v2FrameDue } from './part-close';
import { v2HomeworkFacts, v2HomeworkGuardFacts, v2SheetFacts } from './homework-facts';
import { renderGoalStatus, v2PartOfferFacts, v2PassedPartFact, v2UnreachedAtCloseFact } from './plan-map';
import type { V2Session, V2State } from './types';
import { roomVoicesFact } from './room-voices';
import { boardTouchFact, GRAPH_ON_PAGE_FACT, GRAPH_SLIDERS_FACT, type V2BoardTouch } from './graph-explore';
import { TUTOR_V2_ANSWER_ON_PAGE, TUTOR_V2_GRAPH_SLIDERS, TUTOR_V2_HEARD_KEY } from '../orchestrator/flags';
import { goalForProblem } from './progress';
import { lessonLanguageOf, lessonTeaches } from '../voice/lesson-language';
import { v2NotHeardFact, v2NotHeardOn } from './answer-not-heard';
import { TUTOR_V2_HEARD_FOREIGN } from '../orchestrator/flags';
import { leftOpen } from './part-close';
import { addressFact, discussionOf, effectiveMinutes, lastReplyNotes, offSubject, reflectAsked, reflectAtMinutes, renderThinking, stagePace, untoldCases } from './discussion';
import { v2NoteTargetsOn } from './note-targets';
import { v2WorkingLevelFacts } from './working-level';
import { v2PronunciationFacts, v2TextSoundFacts } from './pronunciation';
import { v2SentenceCardsFacts } from './sentence-cards';
import { v2CardGlossFacts } from './card-gloss';
import { TUTOR_V2_CARD_GLOSS_ASK, TUTOR_V2_CARD_GLOSS_REMIND } from '../orchestrator/flags';
import { v2CardsOwedFacts, v2LearnerSentenceFacts } from './learner-card';
import { v2PracticeAskFacts, v2RetryFacts } from './languages';
import { v2PracticeFactLines } from './practice-facts';
import { V2_TIME_UP_MIN, v2CloseOpen, v2PlanContentDone, v2LeftToStopMin, v2LessonTimeLine, v2MarginMin, v2PartDueFact, v2PartFlowLesson, v2TimeFlags, v2WrapDue, type V2TimeFlags } from './time-box';
import { V2_MORE_PRACTICE_MIN_LEFT, v2LevelCheckTimeUp, v2MorePracticeFacts, v2OptionalFits, v2OptionalHeldLine, v2PartClock, v2PartTimeUpLine, v2PracticeFacts, v2StayInPartLine, v2TimeFitFacts } from './time-fit';
import { TUTOR_V2_OPTIONAL_FIT, TUTOR_V2_PRACTICE_ON_PART_PAGE, TUTOR_V2_STAY_IN_PART, TUTOR_V2_SUPPORT_FOLLOWED } from '../orchestrator/flags';
import { v2CloseInviteFacts, v2CloseReopened, v2MoreAskAnswered } from './close-invite';
import { v2CloseCheckFacts, v2CloseCheckSummaryLine } from './close-check';
import { v2SaidRightSentences, v2SummaryCorrectionsLine, v2SummaryMarksOn } from './summary-marks';
import { v2SummaryGroupsOn, v2SummaryLayoutLine } from './summary-layout';
import { TUTOR_V2_ASK_ONE_TEST, TUTOR_V2_NO_FALSE_SILENCE, TUTOR_V2_SILENCE_AFTER_ASK } from '../orchestrator/flags';
import { v2AsksTheLearner } from './one-question';
import { SentenceStream } from './sentences';
import { v2OptionalHoldLine, v2OptionalOneMoreLine, v2PartOpeningQuestion, type V2OptionalHold } from './optional-hold';
import { V2_STARTER_LINE } from './practice-facts';
import { v2AdaptOn } from './adaptive';
import { TUTOR_V2_LEVEL_CHECK_PUT, TUTOR_V2_PART_FIRST_STEP, TUTOR_V2_WELL_WITH_CARD } from '../orchestrator/flags';
import { V2_CORRECT_THEN_REPEAT_LINE } from './one-question';
import { asksAnywhere } from './board-timing';

/** After the tutor chose to keep listening: how long the student stays silent before it is told so (TutorVoiceV2).
 *  At that point silence is no longer open to it: it kept listening twice and the student sat with a blank
 *  indicator for a minute (biology, embed-1794452229126). Three seconds, not five: a student whose answer trailed
 *  off ("1 is greater than 5, which is, which is") had in fact finished, and with the reply's own time on top the
 *  tutor stood silent for eight seconds (Digital SAT, portal-a9b9b4d4). */
export const V2_WAITED_RECHECK_S = 3;
/** The early silence check after a spoken reply that asked nothing (TutorVoiceV2). Short: a tutor who has
 *  explained something and stopped leaves the student to say "got it" before the lesson moves (AP CS A,
 *  embed-1794440489707; it was 6 s, and the student spoke first). */
export const V2_NO_ASK_RECHECK_S = 2;
/** Minutes left at or below which the time is up (time-box.ts). */
export { V2_TIME_UP_MIN };

export interface V2TurnFacts {
  nowMs: number;
  /** The result of an answer check, when the runtime ran one. */
  answerCheck?: string;
  /** Seconds the student was silent before this turn, when that is why the turn exists. */
  silenceSeconds?: number;
  /** No one spoke: the turn exists because the session is nearly out of time (useV2Turns). */
  timeCheck?: boolean;
  /** The lesson's language has just been changed at the student's request (language-switch.ts): the code it was
   *  in. This turn has no words of the student's: it is the tutor's first reply in the new language. */
  languageChangedFrom?: string;
  /** The page was reloaded and the session has just been picked up again (resume.ts). */
  resumed?: boolean;
  /** With `resumed`: the lesson had been closed, its goodbye said, and the student has opened it again. */
  reopened?: boolean;
  /** A draft of this reply was held back, and why (homework-turn.ts). */
  notSent?: string;
  /** What the person has just said, for the notes on how the last reply landed. */
  heard?: string | null;
  /** The same words as a second recogniser, set for the language the lesson teaches, heard them (voice/second-hearing.ts). */
  heardAlso?: string;
  /** Other voices in the room have been picked up this many times and left out; the student is to be told, once
   *  (room-voices.ts). */
  roomVoices?: number;
  /** They have just come back from a pause they made to leave a reviewer's note (V2FlagBar): words about carrying
   *  on are not an answer. */
  afterNote?: boolean;
  /** What the student has set on a movable graph since the last turn (graph-explore.ts). */
  boardTouch?: V2BoardTouch;
  /** Their words just now end the session (stop-signal.ts). */
  stopAsked?: boolean;
  /** Their words just now said the level remembered from an earlier lesson does not fit (working-level.ts v2ReopenLevelCheck). */
  levelReopened?: boolean;
  /** Task 7a: the page of this part opened as this reply begins, on the student's yes (part-flow.ts). */
  partOpened?: string;
  /** Task 7a fix round 1, tests only: PART_ASK_EVERY for this turn (default: the flag). */
  partAskEvery?: boolean;
  /** Task 7b, tests only: BOARD_LEARNER_SENTENCE for this turn (default: the flag). */
  learnerCards?: boolean;
  /** Task 7f: the time switches for this turn (default: the flags; turn.ts passes the turn's own). */
  time?: Partial<V2TimeFlags>;
  /** Task 7f C: the practice part in hand is short of its sentences (turn.ts, v2PracticeShort under the part flow). */
  practiceShort?: { index: number; n: number } | null;
  /** Task 7f E: they asked for more practice at the close: given (true) or no time left (false). */
  morePractice?: boolean;
  /** Task 7i (OPTIONAL_AT_ARRIVAL), fix round 1: their words name an optional part left out for time: its name, its minutes, the
   *  minutes left before the session must end, and whether it fits in them. Facts only (permissive): nothing changes on it. */
  droppedAsked?: { label: string; minutes: number; left: number; fits: boolean; notReached?: true };
  /** Task 7v (OPTIONAL_FIT): the wrap is held for an optional part that fits (time-fit.ts v2OptionalWrapMin). */
  optionalHeld?: { label: string; minutes: number; phase: 'next' | 'in'; leftInPart?: number };
  /** Task 7k (PRACTICE_ON_PART_PAGE): the page in view is another part's page for practice they asked for (turn.ts):
   *  that part's name, the page's heading, the heading of the position's page to return to, and whether the runtime turned
   *  the board to it as this reply begins. */
  partVisit?: { label: string; title: string; back: string; opened: boolean };
  /** Task 7k (CLOSE_REOPENED): after the invitation, their words look like a request for more practice or another part; the
   *  close is reopened after the reply if it does not end the lesson (turn.ts). */
  reopenAsked?: boolean;
  /** Task 7k fix round 1 (I1, ruling b): before the close, their words asked for practice of a part that comes later: its name.
   *  Facts only: nothing opens for it. */
  partAhead?: string;
  /** Task 7q (SUPPORT_STEPS, RETEST_MISTAKE): the lines for this turn (adaptive.ts v2AdaptBefore, turn.ts). */
  adaptive?: string[];
  /** Task 7x (REPEAT_THEN_WAIT): this reply answers their practice answer in a spoken language lesson (turn.ts); fix round 1: not where
   *  the free-conversation part's corrections aloud are spent (the quiet card). */
  repeatWait?: boolean;
  /** Task 7x (PART_FIRST_STEP): the optional part taken is held (optional-hold.ts v2OptionalHold). */
  optionalHold?: V2OptionalHold;
  /** Task 7z (UNHEARD_ASK_OWED): the invitation the last reply gave was not heard and is owed again (close-check.ts v2UnheardCloseAsks). */
  inviteUnheard?: boolean;
  /** Task 7z (FREE_CONV_NO_STARTER): the free-conversation lines that stand beside the card line of their answer (adaptive.ts), and
   *  whether the general starter line is left out this turn. */
  freeConv?: string[];
  noStarter?: boolean;
  /** Task 8a fix round 1 (M4): the free-conversation partner line is sent this turn (adaptive.ts): the stay line says "let them say more". */
  freePartner?: boolean;
  /** Task 7z (OPTIONAL_ONE_MORE): the optional part taken, its hold lifted, with minutes of its own left (optional-hold.ts). */
  optionalOneMore?: { label: string; left: number };
}

/** A quoted span at the very start of a reply, in any of the quote pairs a tutor uses: 「…」, 『…』, “…”, "…", ‘…’, '…'. */
// A straight or curly single quote closes only where no letter follows: "'Cause it's late" is not a quote.
const LEADING_QUOTE = /^(?:「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"|‘[^’]*’(?!\p{L})|'[^']*'(?!\p{L}))/u;
/** Up to four words of `text`, up to its first mark. A run of Japanese has no spaces, so a word is cut at 16 characters. */
const headWords = (text: string) => text.split(/[.,:;!?。、！？\n]/)[0]!.trim().split(/\s+/).filter(Boolean).slice(0, 4).map((w) => w.slice(0, 16)).join(' ');

/** A reply's text, without board blocks and without the system's cut-off marker. */
function replyText(h: V2State['history'][number]): string {
  // A reply cut short carries "[cut off here: …]" (interrupted.ts); that marker is the system's, not the tutor's words,
  // and a reply cut before any word got out has no opener at all (final review M4: the fact quoted "[cut off here").
  return stripBoardBlocks(v2WithoutCutBoardNote(typeof h.content === 'string' ? h.content : h.content.map((c) => (c.type === 'text' ? c.text : '')).join(' '))).replace(/\[cut off[^\]]*\]/gi, ' ').trim();
}

/** How a reply opened: its words up to the first mark, at most four (D10). A reply that opens on a quote of the student
 *  opens on a frame around it: the quote stands as 「…」 and the words after it are the opener (Task 6c, ruling 4:
 *  「I make cars.」は正しい文です opened 14 of 17 replies in gdi-real-james 4.9–8.7 min, and the fact named the quote,
 *  which differed every time, so the repeat went unseen). */
export function v2OpenerOf(text: string): string {
  const q = text.match(LEADING_QUOTE);
  if (!q) return headWords(text);
  const frame = `${q[0][0]}…${q[0][q[0].length - 1]}`;
  // Marks straight after the quote belong to the frame: 「…」。は… and a bare 「…」。 were missed (fix round 1).
  const after = text.slice(q[0].length);
  const marks = (after.match(/^[\s.,:;!?。、！？]*/)?.[0] ?? '');
  const words = headWords(after.slice(marks.length));
  const glue = marks.replace(/\s+/g, '');
  return `${frame}${glue}${words ? `${/\s$/.test(marks) || (!glue && /^\s/.test(after)) ? ' ' : ''}${words}` : ''}`;
}

const tutorReplies = (history: V2State['history']) => history.filter((h) => h.role === 'assistant' && (typeof h.content === 'string' || h.content.some((c) => c.type === 'text' && c.text.trim())));

/** How the tutor's last reply opened (v2OpenerOf). */
export function v2LastOpener(history: V2State['history']): string {
  const m = tutorReplies(history).pop();
  return m ? v2OpenerOf(replyText(m)) : '';
}

/** The facts line naming the last reply's opening words (D10: "Yes, that's right." opened 50–70% of replies; told in
 *  the constitution, the model moved to "Correct." instead, review I2). When the replies before it opened the same way,
 *  it says how many did, and that a reply reacts to what the student said (Task 6c, ruling 4). Only in a spoken lesson that
 *  teaches a language (note-targets.ts v2NoteTargetsOn; Task 8h): every other lesson has no such line, as on main. */
export function v2OpenerFact(session: V2Session, state: V2State, enabled: boolean = TUTOR_V2_OPENER_FACT): string[] {
  // Task 8h follow-up (controller's ruling): a spoken lesson that teaches a language only (note-targets.ts v2NoteTargetsOn); every
  // other session gets no opener line, as on main 11843955.
  if (!enabled || discussionOf(session.plan) || !v2NoteTargetsOn(session)) return [];
  const openers = tutorReplies(state.history).map((m) => v2OpenerOf(replyText(m)));
  const opener = openers[openers.length - 1] ?? '';
  if (!opener) return [];
  let run = 1;
  for (let i = openers.length - 2; i >= 0 && openers[i] === opener; i--) run += 1;
  if (run < 2) return [`your last reply opened with "${opener}": open this one differently, or go straight to the content`];
  return [`your last ${run} replies opened with "${opener}": open this one differently. React to what they said and keep the conversation moving; a confirmation only when they were practising the form being taught, and then in other words`];
}

/** The facts line when the part-change ask is not due (part-close.ts v2FrameDue): the next part change names what comes
 *  next and begins it in the same reply. The tutor wrote the frame itself as often as the runtime did ("Are you ready for
 *  that, or do you have a question first?"); told only to drop the question half, it kept asking at every change (Task
 *  6e fix round 1, F1: five times for tester B). `enabled` is the kill switch. */
export function v2QuestionCheckFact(state: V2State, enabled: boolean = TUTOR_V2_PART_OFFER_ONCE): string[] {
  return enabled && !v2FrameDue(state.history) ? ['part changes: the ask whether to go on (or whether they have a question first) is not due at the next one: when this part is done, say so, name what comes next and begin it in the same reply'] : [];
}

/** Task 7a (PART_ASK_EVERY): a spoken teaching lesson (not homework, not a discussion) whose plan parts all have names: every
 *  part change is asked. `enabled` is the kill switch. */
export function v2AskEveryOn(session: V2Session, enabled: boolean = TUTOR_V2_PART_ASK_EVERY): boolean {
  return enabled && session.mode === 'voice' && !session.homework && !session.homeworkSheet && !discussionOf(session.plan) && v2PlanLabelled(session.plan);
}

/** Task 6g (CLOSE_ONE_QUESTION): a reply of this lesson has begun its summary (turn.ts sets summaryBegunAt). */
export function v2SummaryBegun(state: V2State, enabled: boolean = TUTOR_V2_CLOSE_ONE_QUESTION): boolean {
  return enabled && typeof state.summaryBegunAt === 'number' && !state.closed;
}

/** Task 7m (NO_FALSE_SILENCE): whether the tutor's last reply asked them something (a question, an instruction, a starter to
 *  try), cut into sentences as the voice client cuts it. */
/** Task 7r (ASK_ONE_TEST, `one`): or by the client's test (one-question.ts v2AsksTheLearner) on the whole reply. */
/** Task 7r fix round 1 (I2): the last reply asked by the one test alone (its guards for offers, homework and taught phrases), for
 *  the silence-after-ask line; with ASK_ONE_TEST off, v2LastReplyAsked. */
export function v2LastReplyAskedGuarded(history: V2State['history'], one: boolean = TUTOR_V2_ASK_ONE_TEST): boolean {
  if (!one) return v2LastReplyAsked(history, one);
  const m = tutorReplies(history).pop();
  return !!m && v2AsksTheLearner(replyText(m));
}
export function v2LastReplyAsked(history: V2State['history'], one: boolean = TUTOR_V2_ASK_ONE_TEST): boolean {
  const m = tutorReplies(history).pop();
  if (!m) return false;
  const cut = new SentenceStream();
  const sentences = [...cut.push(replyText(m)), ...cut.flush()];
  return sentences.length > 0 && (asksAnywhere(sentences) || (one && v2AsksTheLearner(replyText(m))));
}

/** Task 7x (PART_FIRST_STEP): the plan's opening question of the part whose page `title` opened on their yes (spoken language lessons
 *  with a labelled plan); null: none, or the switch off. */
function v2OpenedFirstStep(session: V2Session, title: string, enabled: boolean = TUTOR_V2_PART_FIRST_STEP): string | null {
  if (!enabled || !v2AdaptOn(session) || !session.plan) return null;
  const i = v2PartOfPage(session.plan, title);
  return i >= 0 ? v2PartOpeningQuestion(session.plan.segments[i]) : null;
}

/** Task 8h (ruling 4): the constitution's former "pick up here next time" line, for a part-flow lesson (time-box.ts v2PartFlowLesson). */
export const V2_NO_PICK_UP_LINE = 'if they ask to pick up here next time, don\'t promise it: the next lesson does not open where this one stopped';

/** Where the teaching of the page in work stands, while no problem has been set on it: what is shown so far and what comes
 *  before a first problem. Counted from the board, so it is the same whoever reads it; whether the idea is new to this student
 *  is the tutor's to judge, and the line says so. Null once a problem card is on the page, on a blank board, and in sessions
 *  that are not taught lessons (homework, a discussion, a language lesson with its own part flow). */
export function v2TeachLedgerLine(session: V2Session, state: V2State, enabled: boolean = TUTOR_V2_TEACH_LEDGER): string | null {
  if (!enabled || state.closed || session.homework || session.homeworkSheet || discussionOf(session.plan) || v2NoteTargetsOn(session) || v2SummaryBegun(state)) return null;
  const page = state.board.pages[state.board.pages.length - 1];
  if (!page || page.items.some((it) => it.tool === 'show_problem')) return null;
  // A note states the idea; anything else the tutor put up is something shown. The student's own working is theirs.
  const shown = page.items.filter((it) => it.tool !== 'annotate' && !/\bstudent'?s\b/i.test(it.summary)).length;
  const head = `teaching on the page in work: ${shown === 0 ? 'nothing shown on it yet' : shown === 1 ? 'one thing shown on it' : `${shown} things shown on it`}, and no problem set. If its idea is new to this student`;
  if (shown === 0) return `${head}, a first problem waits until the idea has been said, two illustrations shown and a check question answered, over several replies`;
  if (shown === 1) return `${head}, this is not yet the reply for a problem or "your turn": show a second illustration, different in form from the first, carried through to its result on the board`;
  return `${head}: if you have not yet asked the check question (what the idea means in one more case, nothing to work out), ask it now, alone. Once they have answered it right, tell them the next one is theirs to solve and ask whether they want one more example first; the problem itself comes in the reply after their answer`;
}

export function renderFacts(session: V2Session, state: V2State, f: V2TurnFacts): string {
  const usedMin = Math.max(0, Math.round((f.nowMs - state.startedAtMs) / 60000));
  const discussion = !!discussionOf(session.plan);
  // A discussion runs to the time the person said they have, when that is shorter (replay round 6: "about eight
  // minutes" ran to 10.4).
  const box = discussion ? effectiveMinutes(session.timeBoxMinutes, state.thinking) : session.timeBoxMinutes;
  const left = box ? box - (f.nowMs - state.startedAtMs) / 60000 : 0;
  // Task 7f: the time switches; "the time is up" at the box plus the margin for a taught lesson (F); the close by content (D).
  const tf = v2TimeFlags(f.time, session);
  const leftStop = discussion ? left : v2LeftToStopMin(session, state, f.nowMs, tf.overrun);
  // Task 7x (PART_FIRST_STEP): while the optional part taken is held (optional-hold.ts), nothing in the facts says the summary may begin.
  const optHold = !discussion && !f.stopAsked ? f.optionalHold ?? null : null;
  const closeOpen = !discussion && !optHold && !!session.timeBoxMinutes && v2CloseOpen(session, state, f.nowMs, tf.closeByContent);
  // Task 6g: the summary has begun (turn.ts): "time for more" no longer stands (gdi-real-james, v2audio-6f: the review began,
  // and the next two replies offered more practice).
  const summaryBegun = v2SummaryBegun(state);
  // Task 7f E (fix round 4): their words look like a request for more practice and there is time for it: this turn's facts
  // allow it, and carry no line that presses toward the close (the summary-begun line, the time line's close, "end the lesson
  // in this reply"). Nothing is enforced: the model decides from what the learner means.
  const morePracticeAllowed = !discussion && f.morePractice === true;
  // Task 7k (CLOSE_REOPENED): the close was reopened and no ask given since: nothing presses toward the close.
  const reopened = !discussion && v2CloseReopened(state);
  // Fix round 1 (I2): this turn answers the ask "more, or finish?" (close-invite.ts): no goodbye pressed either.
  const moreAsked = !discussion && v2MoreAskAnswered(state) && leftStop > V2_MORE_PRACTICE_MIN_LEFT && !f.stopAsked;
  // Task 7i (STAY_IN_PART): ahead of the plan in a required practice part, the time line says to go on with it. Not once the
  // close is open, the summary has begun, or more practice was asked for at the close.
  const stay = !discussion && !session.homework && !session.homeworkSheet && !closeOpen && !summaryBegun && !morePracticeAllowed ? v2StayInPartLine(session, state, f.nowMs, undefined, undefined, !!f.freePartner) : null;
  // Task 7v (PART_CLOCK): the part in hand has had its own plan minutes (measured from when the lesson entered it): offer the next.
  const partUp = !discussion && !stay && !closeOpen && !summaryBegun && !morePracticeAllowed ? v2PartTimeUpLine(session, state, f.nowMs) : null;
  // Task 7v (OPTIONAL_FIT): the wrap is held for an optional part that fits.
  const held = !discussion && f.optionalHeld && !summaryBegun && !morePracticeAllowed ? v2OptionalHeldLine(f.optionalHeld) : null;
  // Task 7z (OPTIONAL_ONE_MORE): the hold lifted with minutes of the part left: "one more, or move on?" before leaving it.
  const oneMore = !discussion && !optHold && !summaryBegun && !f.stopAsked && f.optionalOneMore ? v2OptionalOneMoreLine(f.optionalOneMore) : null;
  const timeTail = [stay, partUp, held, optHold && !summaryBegun ? v2OptionalHoldLine(optHold) : null, oneMore].filter(Boolean).map((x) => `; ${x}`).join('');
  let summaryCorrectionsShown = false;
  const usedExact = (f.nowMs - state.startedAtMs) / 60000;
  const reflectAt = discussion && session.plan ? reflectAtMinutes(session.plan, box) : null;
  const reflected = discussion ? reflectAsked(state.history, discussionOf(session.plan)) : false;
  const reflectDue = reflectAt !== null && usedExact >= reflectAt;
  const lines = [
    // A discussion runs 8–12 minutes and may close early once the person has chosen where to go next: the teaching
    // line's "time for more, not at its close" would hold it open.
    discussion ? `time: ${usedMin} min used${box ? ` of about ${box}${box !== session.timeBoxMinutes ? ' (the time they said they have)' : ''}; ${left > V2_TIME_UP_MIN && reflectDue ? `about ${Math.round(left)} left: time to ask what they are thinking now${reflected ? ' (asked)' : ''} and then what they would like to explore next` : left > box * 0.4 ? `about ${Math.round(left)} left: plenty of time, not yet time to reflect or close unless they ask` : left > 4 ? `about ${Math.round(left)} left` : left > V2_TIME_UP_MIN ? `about ${Math.round(left)} left: time to reflect and choose a direction` : `the time is up${state.thinking?.direction ? '' : ': they have not named a direction, so the close names none'}`}` : ''}` :
    // What is left, said outright: with only "22 used of 30" the tutor said goodbye, was refused the close, and
    // took the goodbye back in the same breath (embed-1794593747478, embed-1794595194384).
    // Homework: a solved problem does not go on spending the student's minutes.
    session.homework || session.homeworkSheet
      ? `time: ${usedMin} min used${session.timeBoxMinutes ? ` of about ${session.timeBoxMinutes}; ${left > V2_TIME_UP_MIN ? `about ${Math.round(left)} left` : 'the time is up'}` : ''}; the session ends when ${session.homeworkSheet ? 'the sheet' : 'this problem'} is done`
      // Past the host's wrap minute the wrap is said here, a fact for the next reply: spoken into the lesson by the client
      // on v1, it cut into the menu the tutor was reading (tester-2, time-box.ts).
      // Task 7f E (fix round 4): in a turn whose facts allow more practice, the time line carries no "then summary" or
      // "the close is near": only what is left before the session must end.
      : `time: ${usedMin} min used${session.timeBoxMinutes ? ` of about ${session.timeBoxMinutes}; ${morePracticeAllowed ? `about ${Math.max(1, Math.floor(leftStop))} minutes before the session must end` : v2LessonTimeLine(session, state, f.nowMs, { summaryBegun, closeOpen, tf })}` : ''}${timeTail}`,
    `board:\n  ${renderBoard(state.board)}`,
  ];
  // The answer to a problem of the tutor's own that is on the page in view (turn.ts, ownKeys): the latest one.
  const keyed = [...(state.board.pages[state.board.current]?.items ?? [])].reverse().find((it) => state.ownKeys?.[it.id]);
  if (keyed) lines.push(`the problem on the board that you set yourself ("${keyed.summary.replace(/\s+/g, ' ').slice(0, 70)}…"), worked out apart from the lesson for your checking (the student has not seen this; check each thing they say about it against this before you agree or disagree): ${state.ownKeys![keyed.id]}`);
  // The answer to the question the tutor last asked aloud (turn.ts, askedKey).
  if (state.askedKey?.key) lines.push(`the question you asked last ("${state.askedKey.q.replace(/\s+/g, ' ').slice(0, 120)}"), worked out apart from the lesson for your checking (the student has not seen this; check what they answer against this before you agree or disagree): ${state.askedKey.key}`);
  const teach = v2TeachLedgerLine(session, state);
  if (teach) lines.push(teach);
  if ((state.repliesSinceBoard ?? 0) >= 1) lines.push(`board last written on: ${state.repliesSinceBoard} ${state.repliesSinceBoard === 1 ? 'reply' : 'replies'} ago`);
  if (state.boardProblems?.length) lines.push(`not painted in your last reply:\n${state.boardProblems.map((x) => `  - ${x}`).join('\n')}`);
  if (session.homework) lines.push(...v2HomeworkFacts(session.homework, state.homework));
  else if (session.homeworkSheet) lines.push(...v2SheetFacts(session.homeworkSheet, state.homework?.sheet));
  if (session.homework || session.homeworkSheet) lines.push(...v2HomeworkGuardFacts(state.homework));
  else if (session.plan) {
    lines.push(`plan: ${renderGoalStatus(session.plan, state.goals)}`);
    // A part the lesson went past is offered before the summary; not when the close comes first (plan-map.ts, Task 6c).
    const closing = !!f.stopAsked || (!!session.timeBoxMinutes && leftStop <= V2_TIME_UP_MIN) || v2WrapDue(session, (f.nowMs - state.startedAtMs) / 60000, undefined, tf.closeByContent);
    const passed = discussion ? [] : v2PassedPartFact(session.plan, state, closing);
    lines.push(...passed);
    // Near or at the close, a part not reached is offered in one line or named in the summary as next time (Task 6e);
    // not beside the passed-part line, which already says to offer it.
    // Task 7f D: near the close = the close is open (content done or the wrap minute), not the box's last fifth.
    // The required parts done is near too: an optional part not reached is then offered before the summary.
    const near = optHold && !closing ? false : tf.closeByContent ? closeOpen || (!!session.timeBoxMinutes && v2PlanContentDone(session.plan, state, true)) : !!session.timeBoxMinutes && left <= session.timeBoxMinutes * 0.2;
    // Task 7v (OPTIONAL_FIT): an optional part that still fits by the 7i fit is never "no time for it now"; asked for at the close
    // while it fits, the droppedAsked line below says to take it up. Fix round 1 (m10): where the wrap is held for it too (spoken,
    // the fit decided on arrival); typed lessons as before.
    const fitting = TUTOR_V2_OPTIONAL_FIT && !!session.timeBoxMinutes && session.mode === 'voice' && !!state.timeFit?.byArrival && !discussion && !f.stopAsked ? (seg: { id: string }) => { const i = session.plan!.segments.findIndex((x) => x.id === seg.id); return i >= 0 && !state.timeFit?.dropped.includes(seg.id) && v2OptionalFits(session.plan!, state, i, (f.nowMs - state.startedAtMs) / 60000, session.timeBoxMinutes!, v2MarginMin(session, tf.overrun)); } : undefined;
    if (!discussion && !passed.length && !(f.droppedAsked?.notReached && f.droppedAsked.fits)) lines.push(...v2UnreachedAtCloseFact(session.plan, state, closing || summaryBegun ? 'closing' : near ? 'near' : null, undefined, fitting));
    // Task 6g: an optional part offered and not taken up is offered at most once more (tester A: four offers in nine turns).
    if (!discussion) lines.push(...v2PartOfferFacts(session.plan, state));
    if (!discussion && summaryBegun && !morePracticeAllowed && !reopened && !moreAsked && !f.partVisit) lines.push('the summary has begun: from here, no new practice, exercise or offer of more practice unless they ask for it. Answer what they say and bring the lesson to its close');
    // Task 6e fix round 1 (F4): tester B was asked about a question or the summary in two turns running.
    if (!discussion && TUTOR_V2_CLOSE_ONE_QUESTION && (closing || near) && !state.closed) lines.push('at the close: at most one question in a reply, never one you asked in your last reply, and nothing after a goodbye');
    // Task 7d (CLOSE_INVITES_QUESTIONS): the summary reply ends by inviting their questions, and the lesson ends on their answer.
    // Task 7u (CLOSE_CHECK): the plan's check question is its own step before the invitation: while it is owed or waits for their
    // answer, its line stands in place of the invitation's (close-check.ts).
    const check = discussion || (optHold && !closing) ? { lines: [], replacesInvite: false } : v2CloseCheckFacts(session, state, { nowMs: f.nowMs, stopAsked: !!f.stopAsked, closeByContent: tf.closeByContent, overrun: tf.overrun, heard: f.heard });
    if (!discussion && !(optHold && !closing) && !check.replacesInvite && !(morePracticeAllowed && typeof state.closeInvitedAt === 'number')) lines.push(...v2CloseInviteFacts(session, state, { nowMs: f.nowMs, stopAsked: !!f.stopAsked, closeByContent: tf.closeByContent, overrun: tf.overrun, moreTime: leftStop > V2_MORE_PRACTICE_MIN_LEFT, ...(f.inviteUnheard ? { inviteUnheard: true } : {}) }));
    lines.push(...check.lines);
    // Task 7u (SUMMARY_GROUPS): near or at the close, before the summary has begun, the summary page's order (summary-layout.ts).
    if (!discussion && (closing || near) && !summaryBegun && !state.closed && v2SummaryGroupsOn(session)) {
      // Task 8l (WELL_WITH_CARD): the went-well cards come from the sentences said right on record; none: the group is left out.
      lines.push(v2SummaryLayoutLine(session, state, f.heard, undefined, TUTOR_V2_WELL_WITH_CARD && v2SummaryMarksOn(session) ? v2SaidRightSentences(session, state, f.heard) : undefined));
      // Task 7w (SUMMARY_MARKS): the corrections the "To improve" cards come from, with what they said and the words changed.
      const corrections = v2SummaryCorrectionsLine(session, state);
      if (corrections) { lines.push(corrections); summaryCorrectionsShown = (state.corrections?.length ?? 0) > 0; }
      // Task 7w (SUMMARY_OPENS_CLOSE): the reply that gives the summary ends on the check question even before the close is open by the
      // clock (the summary opens it); where the 7u line is already in these facts, nothing more.
      const checkBeside = check.lines.length || check.replacesInvite ? null : v2CloseCheckSummaryLine(session, state, { nowMs: f.nowMs, stopAsked: !!f.stopAsked, closeByContent: tf.closeByContent, overrun: tf.overrun });
      if (checkBeside) lines.push(checkBeside);
    }
    // Task 7f B: the parts left out for time; C: the practice the part in hand still needs; E: more practice asked for at the close.
    if (!discussion) lines.push(...v2TimeFitFacts(session, state, tf.noSqueeze, f.nowMs));
    // Task 7i (OPTIONAL_AT_ARRIVAL), fix round 1: their words name a part left out for time. Permissive: the model reads their meaning.
    if (!discussion && f.droppedAsked?.notReached) { const d = f.droppedAsked; const left = Math.max(0, Math.floor(d.left)); lines.push(d.fits
      ? `they asked for the ${d.label} part, which the lesson has not reached: there are about ${left} minutes before the session must end and it takes about ${d.minutes}, so it fits: take it up now on its page, then come back to the close (a short summary if it has not been given)`
      : `they asked for the ${d.label} part, which the lesson has not reached. There are about ${left} minutes before the session must end, not enough for it (about ${d.minutes}): say so plainly in one short sentence; it is for next time`); }
    else if (!discussion && f.droppedAsked) { const d = f.droppedAsked; const left = Math.max(0, Math.floor(d.left)); lines.push(d.fits
      ? `they mentioned the ${d.label} part, left out for time. If they are asking to do it now: there are about ${left} minutes before the session must end and it takes about ${d.minutes}, so you may take it up now (its page first), keeping the summary short; if they mean something else (a refusal, next time, a remark about it), it stays for next time`
      : `they mentioned the ${d.label} part, left out for time. There are about ${left} minutes before the session must end, not enough for it (about ${d.minutes}): if they are asking for it, say so plainly in one short sentence; it stays for next time`); }
    if (!discussion && f.practiceShort && session.plan) lines.push(...v2PracticeFacts(session.plan, f.practiceShort));
    if (!discussion && f.morePractice !== undefined) lines.push(...v2MorePracticeFacts(f.morePractice, leftStop, reopened || !!f.reopenAsked));
    // Task 7k (PRACTICE_ON_PART_PAGE): practice of another part runs on that part's page, and the board returns after it.
    if (!discussion && f.partVisit) { const v = f.partVisit; lines.push(`practice on another part's page: ${v.opened ? `they asked for practice of the ${v.label} part, and the board has turned to its page "${v.title}" as this reply begins` : `the board shows the "${v.title}" page (the ${v.label} part) for practice they asked for`}. This practice's cards go on this page. When that practice is over, turn back to the "${v.back}" page with its page block before you go on; until then stay on this page`); }
    else if (!discussion && f.partAhead) lines.push(`they asked to practise the ${f.partAhead} part, which comes later in the lesson: say so briefly, or help with it in place on this page, and go on with the part in hand (no page for it now)`);
    else if (!discussion && TUTOR_V2_PRACTICE_ON_PART_PAGE && f.morePractice === true && v2PlanLabelled(session.plan)) lines.push('if the practice they ask for is of one of the lesson\'s parts other than the page in view, write that part\'s page block first (a page it already has turns back to it), so its cards go on its page; when it is over, turn back to the page in view now');
  }
  // Where the parts' minutes put the lesson now, so it paces itself to the box (time-box.ts).
  const partDue = v2PartDueFact(session, state, f.nowMs, !!session.timeBoxMinutes && leftStop <= V2_TIME_UP_MIN, undefined, tf.noSqueeze);
  // Task 7v (PART_CLOCK): where the part clock runs, the lesson-clock guide ("[part] would be running now") is not shown: each part
  // keeps its own minutes from when it began, and the time an early part saved stays in hand (the "every part's time has passed"
  // line at the time up or the wrap stays).
  if (partDue && !(v2PartClock(session, state, f.nowMs) && !/every part's time has passed$/.test(partDue))) lines.push(partDue);
  // The working level, every turn, so the language, questions and corrections stay at it (working-level.ts).
  // Task 8a (LEVEL_CHECK_PUT): the level-check part's own minutes are up: the count says the check is done.
  lines.push(...v2WorkingLevelFacts(session, state, f.heard, { reopened: f.levelReopened, checkTimeUp: TUTOR_V2_LEVEL_CHECK_PUT && v2LevelCheckTimeUp(session, state, f.nowMs) }));
  // A measured score, or that there is none: the only ground for a word on how they sounded (pronunciation.ts).
  lines.push(...v2PronunciationFacts(session, state, f.heard));
  // A typed language lesson: nothing is heard, so nothing is said about how it sounded (pronunciation.ts).
  lines.push(...v2TextSoundFacts(session));
  // Tries at one sentence, counted: at the second the correct sentence comes next (languages.ts).
  const retryLines = !session.homework && !session.homeworkSheet && !discussion ? v2RetryFacts(session.languages, state.history, f.heard) : [];
  lines.push(...retryLines);
  // Asks for one practice sentence, counted; a bare yes is no try (Task 6e fix round 1, F2).
  if (!session.homework && !session.homeworkSheet && !discussion) lines.push(...v2PracticeAskFacts(session.languages, state.history, f.heard));
  // Task 7s (PRACTISED_SENTENCE, STARTER_IS_ANSWER, QUESTION_NOT_NOTE): their asked-for sentence is practice, a starter opens the
  // answer, a question goes on a question card (practice-facts.ts; spoken lessons that teach a language only).
  // Task 7z (FREE_CONV_NO_STARTER): in a free-conversation part with no starter due, the general starter line is left out.
  lines.push(...v2PracticeFactLines(session, state, f.heard).filter((l) => !(f.noStarter && l === V2_STARTER_LINE)));
  // Task 7x (REPEAT_THEN_WAIT): a correction's repeat ask ends the reply. Fix round 2 (N3, ruling): not on a second try at one sentence:
  // the tries line (the correct sentence said, no further try) wins.
  if (f.repeatWait && !retryLines.length) lines.push(V2_CORRECT_THEN_REPEAT_LINE);
  // Task 7v (SUPPORT_FOLLOWED): the support step (the next question's form) and a retest stand beside the practice facts for the next
  // question, not at the end of the facts (mic test 6, embed-1795067373124: a third of new questions ignored the step).
  if (TUTOR_V2_SUPPORT_FOLLOWED && f.adaptive?.length) lines.push(...f.adaptive);
  // The learner's corrected sentences, for the summary's sentence cards (sentence-cards.ts).
  // Task 7w fix round 1 (M2): not beside the said → correct list of the summary (it holds the same corrections, with more).
  if (!summaryCorrectionsShown) lines.push(...v2SentenceCardsFacts(session, state));
  // Task 7p (CARD_GLOSS_ASK, CARD_GLOSS_REMIND; mic test 4 flag 5c): a beginner's question cards and rule notes carry a line in their
  // language (card-gloss.ts); by the level at this turn.
  lines.push(...v2CardGlossFacts(session, state, f.heard, { ask: TUTOR_V2_CARD_GLOSS_ASK, remind: TUTOR_V2_CARD_GLOSS_REMIND }));
  // Task 7b (BOARD_LEARNER_SENTENCE): their words just now were a sentence: it goes on the board as it should be (learner-card.ts).
  // Task 7z (FREE_CONV_NO_STARTER): the free-conversation lines (no starter; corrections aloud spent) right before the card line of their
  // answer, where the model decides how to answer it (mic test 8, embed-1795115593161: corrections aloud after the limit).
  if (f.freeConv?.length) lines.push(...f.freeConv);
  if (!summaryBegun || f.partVisit) lines.push(...v2LearnerSentenceFacts(session, state, f.heard, f.learnerCards));
  // Task 7g (CARD_EVERY_SENTENCE): sentences of their last answer the last reply left off the board.
  // Task 7m (NO_FALSE_SILENCE): not on a silence turn: the owed card waits for their next answer (mic test 4, 9.94: carded on the
  // 2 s recheck, a card already on page 3, with an invented reason for it).
  const silenceTurn = TUTOR_V2_NO_FALSE_SILENCE && !!f.silenceSeconds && !f.heard;
  if ((!summaryBegun || f.partVisit) && !state.closed && !silenceTurn) lines.push(...v2CardsOwedFacts(state));
  // Task 7q (SUPPORT_STEPS, RETEST_MISTAKE): the shape of the next question, and a retest of an earlier mistake (adaptive.ts).
  if (!TUTOR_V2_SUPPORT_FOLLOWED && f.adaptive?.length) lines.push(...f.adaptive);
  // How the last reply opened, so the next does not open the same way (D10).
  lines.push(...v2OpenerFact(session, state));
  // The question check at a part change, once in a while (Task 6e); at every part change in a spoken lesson whose plan parts
  // all have names (Task 7a, PART_ASK_EVERY).
  // Task 7x (PART_FIRST_STEP): the part opened on their yes begins with its own first step from the plan (its opening question).
  if (session.plan && !discussion && v2AskEveryOn(session, f.partAskEvery)) lines.push(...v2PartAskFacts(session.plan, state, f.partOpened, f.partOpened ? v2OpenedFirstStep(session, f.partOpened) : null));
  // Task 8h (ruling 5): the question check (6e) in a spoken lesson that teaches a language only; homework and maths lessons carry a
  // plan too, and main sends them no such line.
  else if (session.plan && !discussion && v2NoteTargetsOn(session)) lines.push(...v2QuestionCheckFact(state));
  // Task 8h (final review I4, ruling 4): a part-flow lesson's own line, out of the shared constitution: v2 reads back no lesson
  // progress (task-2 report, case 10), so a promise to pick up here would be false there, while other hosts save the session to be
  // picked up from (portal/host-end.ts, the resume card) and their students are told nothing of it.
  if (v2PartFlowLesson(session) && !state.closed) lines.push(V2_NO_PICK_UP_LINE);
  lines.push(`your note: ${state.note.trim() || '(empty — nothing written yet)'}`);
  const thinking = discussion ? renderThinking(state.thinking) : '';
  if (thinking) lines.push(thinking);
  const pace = discussion && session.plan && !reflectDue ? stagePace(session.plan, state.goals, usedExact, box) : '';
  if (pace) lines.push(pace);
  const meta = state.history.length ? discussionOf(session.plan) : null;
  const untold = meta ? untoldCases(meta, state.history) : [];
  if (untold.length) lines.push(`not yet told to them: ${untold.map((c) => c.title).join('; ')}. They know nothing of ${untold.length === 1 ? 'it' : 'these'}: no name or detail from ${untold.length === 1 ? 'it' : 'them'} until the reply that tells it in full. That reply tells it at once: it does not ask whether to go on, and it does not say a case is coming`);
  const addressLine = meta ? addressFact(meta, state.thinking, state.history) : '';
  if (addressLine) lines.push(addressLine);
  if (meta && offSubject(meta, state.history, f.heard)) lines.push(`the last two exchanges have not touched ${meta.subject!.name}: tie your next question back to it, through what they have just been saying`);
  // "All right, carry on", said to end a pause, was taken as the answer to the opening question, and the session
  // went on past it ("I never gave you any feedback… can you start over?", embed-1795280313652).
  if (discussion && f.afterNote && f.heard) lines.push('they paused the session to leave a note for its makers and have just come back: words about carrying on or being ready are about the pause, not an answer. If that is all they said, put your last question to them again in a few words');
  const lastNotes = discussion ? lastReplyNotes(state.history, session.mode === 'voice', f.heard) : [];
  if (lastNotes.length) lines.push(`your last reply: ${lastNotes.join('; ')}`);
  // Said once in the prompt, the length and the opener drift back within a few turns (live test 2, 2026-11-15: replies of
  // 55–75 words, asked to repeat twice); a line in every turn's facts holds them.
  if (discussion && session.mode === 'voice' && state.history.length) lines.push('this reply is heard, not read: one idea in under 40 words (longer only to tell a case), opening on substance, never on "That\'s" or a word about what they said');
  if (state.gaps?.length) {
    const label: Record<string, string> = { found: 'found, not yet worked on', explained: 'explained to them, not yet done by them', done_with_help: 'they did one with help, not yet alone', done_alone: 'they did one alone' };
    lines.push(`gaps you have recorded:\n${state.gaps.map((g) => `  - ${g.what}: ${label[g.status] ?? g.status}`).join('\n')}`);
  }
  // Task 7i (STAY_IN_PART): sentences of the last reply they did not hear (a barge-in cut them, interrupted.ts trimToSpoken).
  if (TUTOR_V2_STAY_IN_PART && !discussion && state.unheard?.length && !state.closed) lines.push(`not heard: they spoke over your last reply, and these sentences of it did not reach them: ${state.unheard.map((x) => `"${x}"`).join(' ')}. If it still fits after what they said, say again what they need of it (a question they did not hear is asked again)`);
  if (f.stopAsked) lines.push('the student\'s words just now asked to end the session');
  if (f.roomVoices && session.mode === 'voice') lines.push(roomVoicesFact(f.roomVoices));
  const bare = v2BareProblemLine(session, state, f.heard ?? null);
  const keyHeard = v2HeardKeyLine(session, state, f.heard ?? null);
  if (keyHeard) lines.push(keyHeard);
  if (bare) lines.push(bare);
  const heardForeign = v2HeardForeignLine(session, state);
  if (heardForeign) lines.push(heardForeign);
  if (heardForeign && f.heardAlso) lines.push(v2HeardAlsoLine(session, f.heardAlso));
  if (heardForeign && v2NotHeardOn(session, state)) lines.push(v2NotHeardFact(state));
  // A lesson that opens on a cover with a figure goes on as it began: the first board was a note listing the lesson's
  // points and formulas, where the run before had opened on a graph (Praveen, portal-5dbd3034).
  if (!state.closed && state.board.pages.every((pg) => pg.items.length === 0) && (session.plan as { metadata?: { cover?: { figure?: unknown } } } | undefined)?.metadata?.cover?.figure) lines.push('the student has opened this lesson on a cover that shows a figure of its subject. The first thing on the board is a picture too (a graph or a diagram of what the lesson is about, drawn with the words that speak of it), not a note listing what the lesson will cover: its points and formulas go up later, each when it is taught');
  if (TUTOR_V2_GRAPH_SLIDERS && planUsesSliders(session) && !state.closed) lines.push(GRAPH_SLIDERS_FACT);
  const movable = TUTOR_V2_GRAPH_SLIDERS && !state.closed ? (state.board.pages[state.board.current]?.items ?? []).map((it) => (it.args as { explore?: { params?: Array<{ name: string; value: number }> } } | undefined)?.explore).filter(Boolean).pop() : undefined;
  if (movable?.params?.length) {
    lines.push(GRAPH_ON_PAGE_FACT(movable.params.map((q) => q.name)));
    // Every turn, moved or not: the values as the screen holds them, or the starting ones when the client sent none.
    const names = movable.params.map((q) => q.name);
    const sent = f.boardTouch && names.every((k) => k in f.boardTouch!.values) ? f.boardTouch : null;
    lines.push(boardTouchFact(sent ?? { values: Object.fromEntries(movable.params.map((q) => [q.name, q.value])), moved: [] }));
  }
  // The student has said yes to what the last reply named as coming next. Told nothing, the tutor named it again in
  // the same words: "Next is parallel lines cut by a transversal, where…", "Uh, yes", "Next is parallel lines cut by a
  // transversal, the line that…" (ACT Math, portal-87303e9f: "sounding a little robotic").
  if (!discussion && f.heard && f.heard.trim().split(/\s+/).length <= 6) {
    const last = [...state.history].reverse().find((m) => m.role === 'assistant');
    const lastText = !last ? '' : typeof last.content === 'string' ? last.content : last.content.map((c) => (c.type === 'text' ? c.text : '')).join(' ');
    const named = stripBoardBlocks(lastText).split(/(?<=[.?!])\s+/).slice(-3).find((x) => /\bnext (?:is|are|up|comes?)\b/i.test(x));
    if (named && leftOpen(lastText, f.heard)) lines.push(`your last reply named what comes next ("${named.trim().slice(0, 160)}") and the student has answered. If they agreed, they have heard it named: start on it directly, without announcing it again`);
  }
  if (f.answerCheck) lines.push(`answer check: ${f.answerCheck}`);
  if (f.notSent) lines.push(`your first draft of this reply was not sent (the student never saw it: do not mention it): ${f.notSent}`);
  // A turn the tutor takes only to speak of the other voices is not a silence of the student's.
  // Task 7m (NO_FALSE_SILENCE): the early recheck after a reply that did ask (the client took it for one that asked nothing:
  // mic test 4, 9.94): not "nothing for them to do"; one short line, nothing new.
  // Task 8h follow-up (controller's ruling): the 7m line in a spoken lesson that teaches a language only; elsewhere main's lines.
  const askedThem = silenceTurn && v2NoteTargetsOn(session) && !f.roomVoices && Math.round(f.silenceSeconds ?? 0) === V2_NO_ASK_RECHECK_S && v2LastReplyAsked(state.history);
  // Task 7r (SILENCE_AFTER_ASK): never the answer, nor the question or the part-change ask again word for word (mic test 5,
  // embed-1795050656326: the tutor answered its own summary question at 18.9 min, and re-asked its part asks).
  // Task 8h (ruling 5): both 7r lines in a spoken lesson that teaches a language only (v2NoteTargetsOn); homework, a maths lesson and a
  // discussion get main's silence lines.
  const afterAskOn = TUTOR_V2_SILENCE_AFTER_ASK && v2NoteTargetsOn(session);
  const notAnswer = afterAskOn ? '. Do not give the answer yourself, and do not repeat your question or a part-change ask word for word' : '';
  // Task 7r (SILENCE_AFTER_ASK): the ordinary long wait after a reply that asked them something: the question in hand stands.
  const longAfterAsk = afterAskOn && !f.roomVoices && !askedThem && !!f.silenceSeconds && !f.heard && ![V2_NO_ASK_RECHECK_S, V2_WAITED_RECHECK_S].includes(Math.round(f.silenceSeconds)) && v2LastReplyAskedGuarded(state.history);
  if (askedThem) lines.push(`your last reply asked them for something, and they have been silent for ${Math.round(f.silenceSeconds!)} seconds since it finished: they may be thinking. Say one short line only: that they can take their time, or an offer of a hint or the first words. No claim about what they said, no new question, no card or other board item${notAnswer}`);
  else if (longAfterAsk) lines.push(`the student has said nothing for ${Math.round(f.silenceSeconds!)} seconds since your last reply, which asked them something: they have not answered the question in hand yet. Give one short encouragement or a smaller hint towards it, and stop. Do not give the answer, do not ask a new question, and do not repeat your question or a part-change ask word for word`);
  else if (f.silenceSeconds && !f.roomVoices) lines.push(Math.round(f.silenceSeconds) === V2_NO_ASK_RECHECK_S
    ? `your last reply has finished and it ended on a statement: no question, and nothing for them to do. They are waiting for you to go on`
    : Math.round(f.silenceSeconds) === V2_WAITED_RECHECK_S
    ? `you kept listening after the student's last words, and they have said nothing more for ${V2_WAITED_RECHECK_S} seconds: they had finished. Take what they said as their answer and reply to it now, as you would have straight away: no remark about the wait, and no telling them you are here`
    : `the student has said nothing for ${Math.round(f.silenceSeconds)} seconds`);
  return `<facts>\n${lines.join('\n')}\n</facts>`;
}

/** A lesson plan says it uses movable graphs with `metadata.boardForms: ['graph-sliders']`. */
function planUsesSliders(session: V2Session): boolean {
  const forms = (session.plan as { metadata?: { boardForms?: unknown } } | null | undefined)?.metadata?.boardForms;
  return Array.isArray(forms) && forms.includes('graph-sliders');
}

/**
 * A problem on the page in work with nothing written under it, and the student has just spoken. A right answer
 * confirmed in words alone left the board showing an unanswered problem, and the next problem went up on a new
 * page ("instead of writing the worked out portion on the whiteboard, it just created a new page", Praveen,
 * quadratics, portal-ea5b42f3 flag 7). Said before the reply, so the working is written on the page it belongs to.
 */
export function v2BareProblemLine(session: V2Session, state: V2State, heard: string | null, enabled: boolean = TUTOR_V2_ANSWER_ON_PAGE): string | null {
  if (!enabled || state.closed || !heard || session.homework || session.homeworkSheet) return null;
  const items = state.board.pages[state.board.current]?.items ?? [];
  const at = items.map((it) => it.tool).lastIndexOf('show_problem');
  if (at < 0 || at !== items.length - 1) return null;
  return 'the problem on this page has nothing written under it. If what the student has just said settles it, write the answer and the line of working that gives it under the problem in this reply, on this page, before any new page or new problem; if it does not settle it, write nothing of the answer';
}

/** The numbers in a line of speech or an answer, signs read from words too ("minus 5" is −5). */
export function v2SpokenNumbers(text: string): string[] {
  const t = text.replace(/[−–]/g, '-').replace(/\b(?:minus|negative)\s+(?=\d)/gi, '-').replace(/\bplus\s+(?=\d)/gi, '');
  return (t.match(/(?<![\d.])(?:(?<![\da-zA-Z)])-)?\d+(?:\.\d+)?/g) ?? []).map((x) => String(Number(x)));
}

/**
 * The student has just said the numbers of the plan's answer to the problem on the page, in its order. A spoken
 * answer has no brackets and no comma: "it'll be minus 5 and minus 7" for the vertex (−5, −7) was turned down
 * ("the k part is right… so what is h?") and accepted a turn later (Praveen, portal-c65fe325 flag 5; six replays of
 * the moment all accepted it, so the slip is rare, and the fact is there for the one time in several).
 */
export function v2HeardKeyLine(session: V2Session, state: V2State, heard: string | null, enabled: boolean = TUTOR_V2_HEARD_KEY): string | null {
  if (!enabled || state.closed || !heard || !session.plan || session.homework || session.homeworkSheet) return null;
  const card = [...(state.board.pages[state.board.current]?.items ?? [])].reverse().find((it) => it.tool === 'show_problem');
  if (!card) return null;
  const goal = Object.entries(state.problemCards ?? {}).find(([, id]) => id === card.id)?.[0] ?? goalForProblem(session.plan, card.summary);
  const seg = session.plan.segments.find((x) => x.id === goal) as unknown as { expectedAnswer?: unknown; answer?: unknown } | undefined;
  const key = typeof seg?.expectedAnswer === 'string' ? seg.expectedAnswer : typeof seg?.answer === 'string' ? seg.answer : '';
  const want = v2SpokenNumbers(key); const got = v2SpokenNumbers(heard);
  if (!want.length || want.length > 6 || want.join(' ') !== got.join(' ')) return null;
  return `the numbers the student has just said (${got.join(', ').replace(/-/g, '−')}) are the numbers of the answer you hold for the problem on the page, in the same order. A spoken answer comes without brackets, commas or labels: unless their words attach these numbers to the wrong things, it is right, and turning it down would be your mistake`;
}

/**
 * A spoken language lesson taught in another language: how the student's words are heard. The recogniser is set for
 * the lesson's own language, so a word of the language being learned can arrive as a sound-alike in the wrong one.
 * A French lesson in German got "K2 swa", "to swap" and "Swamp it" for a right answer, was told "I did not understand"
 * five times running, and was then asked to choose aloud between two forms that sound the same (portal-d8faa219).
 * Every turn of such a lesson while it is open; null for any other.
 */
export function v2HeardForeignLine(session: V2Session, state: V2State, enabled: boolean = TUTOR_V2_HEARD_FOREIGN): string | null {
  if (!enabled || session.mode !== 'voice' || state.closed) return null;
  const teaches = lessonTeaches(session.subject, [session.course, session.topic, session.plan?.title, session.plan?.id], session.languages);
  if (!teaches) return null;
  const own = (lessonLanguageOf(session.languages?.[0]) ?? lessonLanguageOf('en'))!.label;
  return `how you hear them: the student's spoken words reach you as text from a recogniser set for ${own}. A word they say in ${teaches.label} can arrive spelled as the nearest ${own} or English sounds: another word altogether, or letters and digits. Before you judge a spoken answer, sound out what arrived: when it sounds like the answer you were waiting for, or close to it, it is that answer, so take it as right and go on (say the form yourself once as you do). Accept only what sounds like the answer itself: a sound-alike of a different form is that other form, so correct it as you would any wrong answer. The spelling of what arrives is the recogniser's choice, never theirs: when the form you were waiting for and the form that arrived are said the same way, they said it right, so never call a spoken answer wrong over letters that are not pronounced; take it, and write the right spelling on the board as you go on. Said the same is not spelled the same: whenever you name or explain a form, give it its own spelling, and never tell them two forms are the same when only their sound is. When what arrived sounds like nothing you expected, do not ask for the same words again: change what you ask for so that the answer cannot be misheard (choices on the board with a number each, answered by the number, or typing). Before you ask anything: when the answer would be a spelling, an ending, or one of several forms that are said the same way, never ask for it aloud and never ask them to tell such forms apart by ear; put numbered choices on the board and ask for the number, or ask them to type it. A wrong spelling in what arrived is the recogniser's, never theirs`;
}

/** With v2HeardForeignLine: this turn's words as the second recogniser heard them. */
export function v2HeardAlsoLine(session: V2Session, heardAlso: string): string {
  const teaches = lessonTeaches(session.subject, [session.course, session.topic, session.plan?.title, session.plan?.id], session.languages);
  const own = (lessonLanguageOf(session.languages?.[0]) ?? lessonLanguageOf('en'))!.label;
  const taught = teaches?.label ?? 'the language being learned';
  return `a second hearing of what they just said: a recogniser set for ${taught} alone heard the same words as "${heardAlso.replace(/"/g, "'")}". They spoke once; their message above and this are two hearings of it. Their ${own} words are right in the first, their ${taught} words more often in this one, and a word neither recogniser knows is wrong in both. Take their answer from whichever hearing gives one, and judge that answer as it stands, right or wrong; only when neither hearing gives an answer was it not heard. Never mention that there are two hearings`;
}
