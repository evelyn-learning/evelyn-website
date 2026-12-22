/**
 * Tutor brain v2 — shared types (docs/superpowers/specs/2026-11-09-tutor-brain-v2-design.md).
 *
 * v2 is a second turn path beside the v1 brain (voice/claude-brain.ts). The
 * runtime here holds facts and tools; the model decides what to say and do.
 */
import type Anthropic from '@anthropic-ai/sdk';
import type { LessonPlan } from '../lesson-plan/types';
import type { WorkingLevel } from '../level/working-level';
import type { V2PronunciationState } from './pronunciation';

export type GoalStatus = 'not_started' | 'shown' | 'demonstrated' | 'skipped';

/** How far a gap in the student's knowledge has been worked on. */
export type GapStatus = 'found' | 'explained' | 'done_with_help' | 'done_alone';
export interface V2Gap { what: string; status: GapStatus }

/** What does not change during a session. */
export interface V2Session {
  studentName?: string;
  subject: string;
  /** What the lesson is about, in a few words (the plan's topic and title). Chooses the figure tools (tools.ts). */
  topic?: string;
  /** What the host calls the lesson (its course or topic id: "franzoesisch-3-lernjahr"), sent with or without a plan.
   *  A language course names the language it teaches (voice/lesson-language.ts lessonTeaches). */
  course?: string;
  level: string;
  mode: 'text' | 'voice';
  /** The session's teaching languages, the lesson's own first (`['en', 'ja']`). A second one brings in the
   *  bilingual section of the session part (languages.ts). Absent: one language. */
  languages?: string[];
  /** The languages this lesson may change to when the student asks (language-switch.ts): codes of the
   *  lesson-language table, never the current one. Absent or empty: it cannot change. */
  switchLanguages?: string[];
  /** Whether the voice the student hears is a woman's or a man's (voice-gender.ts): a lesson in a language that
   *  marks the speaker's gender is told which forms the tutor uses of itself. Absent: not known. */
  voiceGender?: 'female' | 'male';
  /** Minutes the session is meant to last, when there is a box. */
  timeBoxMinutes?: number;
  /** The minute the host's wrap starts, two before the box (partner-pool.ts `poolTimeBox`, the embed page's
   *  `wrap_at_minutes`): from it the facts say to finish the exchange and summarise (time-box.ts). */
  wrapMinutes?: number;
  /** The most minutes the session may run, as the host gives it: the partner's own `max_duration_minutes` and a partner pool's
   *  remaining balance, whichever is less. The overrun margin of a part-flow lesson never carries the session past it
   *  (time-box.ts v2MarginMin; Task 8h, ruling 2). Absent: the host set no maximum of its own. */
  stopCeilingMinutes?: number;
  plan?: LessonPlan;
  /** The teacher the tutor speaks as, when the session names one. `intro` and `background`: the persona's own words on
   *  who it is (TeacherPersonaWire); with a background they are the tutor's persona card (turn.ts v2PersonaCardLines). */
  teacher?: { name: string; nameIsRole?: boolean; style?: string; intro?: string; background?: string };
  /** What the partner's portal knows about the student, one plain fact per line (background.ts). */
  background?: string[];
  /** A free trial or demo lesson: the student may change the topic or the subject. */
  trial?: boolean;
  /** The partner's trials keep the lesson plan (partner-session-options.ts `trialKeepsPlan`): a trial may not
   *  leave it. */
  trialKeepsPlan?: boolean;
  /** The partner's lessons find the learner's working level once and remember it (partner-session-options.ts
   *  `levelCheck`, under TUTOR_WORKING_LEVEL): the `set_working_level` tool and the level in the facts (working-level.ts). */
  levelCheck?: boolean;
  /** The partner's spoken lessons measure pronunciation (partner-session-options.ts `pronunciation`, under
   *  TUTOR_PRONUNCIATION_ASSESS): the `practise_pronunciation` tool and the score in the facts (pronunciation.ts). */
  pronunciation?: boolean;
  /** Homework mode (homework.ts): the session works the student's own homework. Never holds the answer key. */
  homework?: V2HomeworkProblem;
  /** Whole-sheet homework (homework.ts): every problem of the sheet, worked in any order. Never holds a key. */
  homeworkSheet?: V2HomeworkSheet;
  /** The tutor sits beside an activity in the host's own app (activity.ts): no plan, no board. */
  activity?: import('./activity').V2Activity;
  /** With `activity`, or alone when the host has not said yet which activity is open: this is an activity session. */
  activityMode?: boolean;
}

/** A homework sheet as the tutor may see it: each problem, whether it has a checked key, and its parts' labels. */
export interface V2HomeworkSheet {
  problems: Array<{ n: number; text: string; verified: boolean; parts?: string[]; expected?: string }>;
  noReveal?: boolean;
}

/** One problem of the student's homework sheet, as the tutor may see it: the key stays on the server (homework.ts). */
export interface V2HomeworkProblem {
  text: string;
  /** The problem has a checked answer key; each answer is checked against it and the result is a fact. */
  verified: boolean;
  /** The problem's figure is already on the student's screen beside the chat. */
  hasFigure: boolean;
  /** What happened last time on this problem. */
  priorNote?: string;
  /** Marks an earlier session of this problem confirmed (keyed-verdict.ts). */
  priorConfirmed?: string[];
  /** The labels of the key's parts, to say which are still open. */
  parts?: string[];
  /** The checked final answers, for the tutor to judge by and never to state (Praveen 2026-11-14: as v1 had them). */
  expected?: string;
  /** One checked route to them, step by step, when the key has one. */
  solutionPath?: string[];
  /** The partner's no-reveal rule (no-reveal-ledger-gate.ts): a reply that states a final answer is not sent. */
  noReveal?: boolean;
}

/** Homework mode's record (homework.ts). Optional: other sessions have none. */
export interface V2HomeworkState {
  /** Marks confirmed correct so far, earlier sessions' included (`part:<l>`, `value:<l>=<name>`). */
  confirmed: string[];
  /** Every part of the problem is confirmed correct. */
  done?: boolean;
  /** The history length when the problem was completed: the reply of that turn does not end the session. */
  doneAt?: number;
  /** Whole-sheet homework: the problem in play, the history index its messages start at, the problems solved
   *  (by number) and the marks confirmed on each. */
  sheet?: { current: number; since: number; solved: number[]; confirmed: Record<string, string[]> };
  /** Parts confirmed from a bare guess, with no working (homework-guards.ts check 4): a recap never credits how.
   *  Whole-sheet labels carry their problem ("3:b"). */
  guessed?: Array<{ label: string; value: string }>;
  /** Results the tutor worked out, privately, for the student's own questions (note_own_answer): withheld
   *  like the key until the student writes them (check 3). */
  own?: Array<{ q: string; a: string }>;
}

export interface V2BoardItem { id: string; tool: string; summary: string; /** The content alone, normalised, for spotting repeats (board.ts). */ core?: string; /** A graph keeps what it plots, so a later graph on the same page can be drawn as one picture with it (turn.ts). */ args?: Record<string, unknown> }
export interface V2BoardPage { title: string; items: V2BoardItem[] }
export interface V2Board { pages: V2BoardPage[]; current: number; /** The tutor turned back to the page in view for a look; the work in progress is on the last page (board.ts, turn.ts). */ look?: boolean }

/** What a board tool call did. Goes back to the model as the tool result and stays in the history. */
export interface V2BoardOutcome { painted: boolean; detail: string; /** The item already on the page in view that this call repeats. */ pointAt?: string }

/** Everything that changes during a session. The model's own note is the only lesson memory beside the history. */
export interface V2State {
  history: Anthropic.MessageParam[];
  note: string;
  /** `at`: when the goal was last marked, so the part in hand can be told from one left open earlier (progress.ts). */
  goals: Record<string, { status: GoalStatus; why?: string; at?: number }>;
  /** The board card of each plan problem that has been put up: goal id → item id (turn.ts). */
  problemCards?: Record<string, string>;
  /** When the board last showed each part of the plan to be the one in hand (progress.ts). */
  partsSeen?: Record<string, number>;
  /** Problems the tutor set that are not the plan's: board item id → the problem worked out apart from the lesson,
   *  for the tutor to check answers by ('' until it has been worked). The plan's problems carry their answers;
   *  these had none, and the tutor agreed with a wrong answer (AP Calculus BC, portal-8e2d86f3). */
  ownKeys?: Record<string, string>;
  /** The question the tutor last asked aloud, when it has an answer that can be worked out: that answer, worked apart
   *  from the lesson while the student thinks, for the tutor to check their reply by. Replaced or dropped by the next reply. */
  askedKey?: { q: string; key: string };
  /** Gaps the tutor has found in what the student knows, with how far each has been worked on. Optional: older states have none. */
  gaps?: V2Gap[];
  board: V2Board;
  /** How many of the tutor's replies in a row have painted nothing on the board. Optional: older states have none. */
  repliesSinceBoard?: number;
  /** Board blocks of the last reply that were not painted, and why. Shown once in the next turn's facts. */
  boardProblems?: string[];
  /** Discussion sessions (discussion.ts): the person's position, what they have weighed, and how it has moved. */
  thinking?: {
    position: string; weighed: string[]; shifts: string[];
    /** A student or experience of their own they brought in; the conversation works from it. */
    example?: string;
    /** How many complications the tutor has brought in (a rare move: two or three a conversation). */
    complications?: number;
    /** The time they said they have, in minutes, when they said so. The clock runs to it. */
    theirMinutes?: number;
    /** The tutor's last reply brought in a complication (cleared each turn): never two in a row. */
    justComplicated?: boolean;
    /** How they asked to be addressed, in their words (plans that ask; discussion.ts addressQuestion). */
    addressAs?: string;
    /** Asked how to be addressed, they gave no name or none could be made out: no name is used, and none is asked for again. */
    addressDeclined?: boolean;
    /** Where they stand on the thing under discussion, when it is plain. */
    stance?: 'for' | 'against' | 'mixed';
    /** The direction they named, once they have. */
    direction?: string;
    /** They said they felt led to an answer: no more cases or consequences that point away from their view. */
    steered?: boolean;
  };
  /** Discussion sessions: the direction the person chose to explore next, given with end_lesson. */
  nextDirection?: string;
  startedAtMs: number;
  closed: boolean;
  closeSummary?: string;
  homework?: V2HomeworkState;
  /** Level-check sessions (working-level.ts): the learner's working level, remembered from an earlier lesson or
   *  set in this one. Optional: other sessions have none. */
  workingLevel?: V2WorkingLevel;
  /** The tutor called switch_language (language-switch.ts): the language to change to, and when. The session
   *  page acts on it once and sends the lesson's new languages from the next turn. */
  languageSwitch?: { to: string; at: number };
  /** Pronunciation sessions (pronunciation.ts): the armed reply, its score once in, and what it asked for. */
  pronunciation?: V2PronunciationState;
  /** Sentence-card sessions (sentence-cards.ts): the learner's sentences as the tutor's cards corrected them, the most
   *  recent last. Listed in the facts for the summary. */
  correctedSentences?: string[];
  /** Spoken lessons with a plan (turn.ts, Task 6g): when a reply began the lesson's summary (its closing page opened, or
   *  its words said the summary had begun). From then on no new practice is asked for or offered. Optional: older states
   *  and other sessions have none. */
  summaryBegunAt?: number;
  /** Task 7a (PART_PAGE_CHIP), spoken lessons whose plan parts all have names: the page of the next part, held while the
   *  student is asked whether to go on (`title`: the part's name; `part`: its goal id; `at`: the tutor replies in the
   *  history when it was held). It opens on their yes, whether or not the reply writes it again. Task 7c fix round 1
   *  (`unasked`): held at a reply that already asked something else, so not yet asked about: no yes opens it; the next
   *  reply asks (the facts say so, and the runtime asks when that reply asks nothing). Task 7r fix round 4 (`byPosition`): the
   *  ask was the reply's closing question taken as the ordered ask (its wording reads no part ask): only a bare go opens it. */
  heldPage?: { title: string; part: string; at: number; unasked?: true; byPosition?: true };
  /** Task 7d (CLOSE_INVITES_QUESTIONS), spoken plan-led second-language lessons: when the learner was invited to ask
   *  questions before the close (close-invite.ts). From then on the close is never refused for the invitation. */
  closeInvitedAt?: number;
  /** Task 7k (CLOSE_REOPENED): when the close was reopened (the learner spoke over the closing words, or asked for more
   *  practice or another part after the invitation) and no ask has been given since: the invitation is re-armed
   *  (closeInvitedAt cleared), no goodbye is pressed, and after the practice the reply asks whether they want more or to
   *  finish; that ask recorded, this clears and closeInvitedAt is set again. */
  closeReopened?: number;
  /** Task 7k fix round 1 (I2, CLOSE_REOPENED): the recorded ask (closeInvitedAt) was "more, or finish?": the turn that answers
   *  it presses no goodbye, and a reply that gives more practice (not ending the lesson) reopens the close. */
  closeAsk?: 'more';
  /** Task 7u (CLOSE_CHECK): the plan's closing check question was asked (the reply that ended on it), and answered (the turn of
   *  their next words). close-check.ts. */
  closeCheck?: { askedAt: number; answeredAt?: number };
  /** Task 7k fix round 1 (I1, PRACTICE_ON_PART_PAGE): indices of the board pages a practice visit opened. They never count for
   *  the position, done / green, a part reached or entered. */
  visitPages?: number[];
  /** Task 7n (FLAG_CLOCK_PAUSE): milliseconds the tester's debug flag panel has held the lesson clock (development only). Taken
   *  off the clock by every time rule (time-box.ts v2LessonNowMs); billing and the recorded length are unchanged. */
  clockPausedMs?: number;
  /** Task 7f B (TIME_NO_SQUEEZE), timed plan-led lessons: the plan parts left out for time (optional parts, last first, until
   *  the rest fits the box), decided once when the first teaching part opens; `told` once a reply has named them to the
   *  learner (or the facts have asked twice); `shown`: the turns the facts asked. Carried to the next session (memory.ts).
   *  Task 7i (OPTIONAL_AT_ARRIVAL, `byArrival`): nothing was dropped up front; an optional part is added to `dropped` when the
   *  lesson arrives at it and it no longer fits, and leaves it again when the learner asks for it while it still fits (`taken`:
   *  such parts, never left out again; fix round 1: only once the lesson entered it). `toldIds`: the parts left out on arrival
   *  that a reply has named to the learner (each told once). Task 7r fix round 4 (`byChoice`): the parts in `dropped` that were
   *  left out by the learner's choice, not for time (an optional part they said no to when it was offered, or one the lesson
   *  went past to the summary with their yes): treated as any part left out, but never announced as "no time". */
  timeFit?: { dropped: string[]; told?: true; shown?: number; byArrival?: true; taken?: string[]; toldIds?: string[]; byChoice?: string[] };
  /** Task 7i (STAY_IN_PART): the sentences of the last reply the learner did not hear (a barge-in cut them: interrupted.ts
   *  trimToSpoken), named in the next turn's facts once, then cleared. */
  unheard?: string[];
  /** Spoken answers running that could not be made out, on the question in hand (answer-not-heard.ts): how many, and
   *  the turn (its clock) that counted the last. */
  notHeard?: { n: number; at: number };
  /** Task 7f C (PART_MIN_PRACTICE), spoken labelled-plan lessons: practice sentences of their own the learner has said, per
   *  plan part id. */
  practiceSaid?: Record<string, number>;
  /** Task 7f C: the parts in which the learner asked to move on (their part closes without the practice count). */
  moveOnAsked?: string[];
  /** Task 7g (CARD_EVERY_SENTENCE), spoken two-language lessons: the sentences of the learner's last practice answer that the
   *  last reply put on no sentence card. Shown once in the next turn's facts. */
  cardsOwed?: string[];
  /** Task 7q (SUPPORT_STEPS), spoken language lessons with a labelled plan (adaptive.ts): the support step for the next question,
   *  the runs of answers that needed a correction / were right, and the practice part they were counted in. */
  support?: V2Support;
  /** Task 7q (RETEST_MISTAKE): corrections recorded for a retest in a later part (at most 5), and how each went. */
  retests?: V2Retest[];
  /** Task 7x (FREE_CONVERSATION): in the free-conversation part in hand, the answers corrected (aloud or not) and whether a reply has
   *  invited the learner to ask a question of their own (adaptive.ts). Reset when the part changes. */
  freeConv?: { part: string; corrected: number; invited?: true; asks?: number };
  /** Task 7x fix round 1 (I2): optional parts the learner's words asked to leave (optional-hold.ts v2NoteOptionalLeave). A phrase reading:
   *  only the hold's facts line reads it, never a runtime hold (moveOnAsked feeds the 7f minimum). */
  optionalLeft?: string[];
  /** Task 8j (SUMMARY_HAND_OVER): the count of tutor replies (part-flow.ts v2TutorReplies) when the reply carrying the runtime's
   *  summary hand-over was stored: the next reply opens the Summary page without the hold (summary-hand-over.ts v2HandedOver). */
  summaryHandOver?: number;
  /** Task 7v (PART_CLOCK), spoken lessons with a labelled plan: the part in hand and when (lesson clock, ms) the lesson entered it.
   *  A part's own time is measured from here (time-fit.ts). */
  partStart?: { part: string; at: number };
  /** Task 7w (SUMMARY_MARKS), spoken language lessons with a labelled plan: each correction made in the lesson, the most recent last
   *  (summary-marks.ts): what they said, the corrected sentence, and the words it changed (the marks its summary card carries). */
  corrections?: V2Correction[];
  /** Task 8a (CORRECTIONS_ALL_GUARDED): the corrections pushed out of `corrections`, as their normalised sentence only (summary-marks.ts
   *  key), the most recent last: the "What went well" guard still knows them. */
  correctedOlder?: string[];
  /** Task 7w (SUMMARY_OPENS_CLOSE): the summary reply did not end on the plan's check question: the next reply owes it, once
   *  (close-check.ts). When it was found missing (lesson clock ms). */
  closeCheckLate?: number;
  /** Task 7w fix round 2 (N1): the check step's one end_lesson deferral was given after the summary began (lesson clock ms): the check is
   *  dropped from then on (close-check.ts). */
  closeCheckDeferredAt?: number;
  /** Task 7z fix round 1 (UNHEARD_ASK_OWED, I2): the close step the last reply gave (the invitation or the check) and that reply's last
   *  sentence, by state: set by the reply that records the step, read and cleared by the next turn (v2UnheardCloseAsks). */
  closeAskLast?: { step: 'invite' | 'check'; last: string };
  /** Task 7z fix round 1 (I1): the close steps already owed again once because they were not heard; never a second time. */
  closeReowed?: Array<'invite' | 'check'>;
}

/** Task 7w: one correction of the lesson. `said`: their sentence; `sentence`: the card's; `stress`: the words the card changed. */
export interface V2Correction { said: string; sentence: string; stress: string[] }

/** Task 7q: the five support steps, least help first. */
export type V2SupportStep = 'stretch' | 'normal' | 'starter' | 'gap' | 'repeat';
export interface V2Support { step: V2SupportStep; wrong: number; clean: number; part?: string }
/** Task 7q: one correction kept for a retest. `part`: the plan part it was made in; `said` / `right`: their sentence and the card's;
 *  `target`: the card's stress words; `turn`: tutor replies so far when it was made; `offered`: turns the facts asked for it;
 *  `in`: the part it was asked in; `outcome` once known; `praised`: the praise line was given. */
/** Fix round 1 (I1, I2): `askedAt` / `lastAt`: the turns (tutor reply numbers) of the first and the last send. */
export interface V2Retest { part: string; said: string; right: string; target: string[]; turn: number; offered?: number; in?: string; askedAt?: number; lastAt?: number; outcome?: 'passed' | 'missed' | 'not_asked' | 'not_used'; praised?: true;
  /** Task 7z (RETEST_QUESTION): the tutor question their corrected answer replied to. */
  question?: string;
  /** Task 8a (RETEST_ASK_ONCE): the turn whose reply, sent the retest line, carried a question: the line is not sent again. */
  put?: number }

/** A working level and where it came from: an earlier lesson (may be revised once, case 11) or this lesson (final). */
export interface V2WorkingLevel { level: WorkingLevel; from: 'earlier_lesson' | 'this_lesson' }

export interface V2ToolCall {
  id: string; name: string; args: Record<string, unknown>; outcome: string;
  /** Board calls: the opening words of the sentence this item appears with (tools.ts SAY_WITH). */
  sayWith?: string;
  /** Written inline in the reply (board-inline.ts): it belongs with the words that follow it. */
  inline?: boolean;
  /** The id of an earlier board item this one takes the place of (a graph redrawn with more on it). */
  replaces?: string;
  /** Added after the reply for words said before it turned the page: it belongs on the page before (turn.ts). */
  beforeTurn?: boolean;
  /** Added after the reply for a sentence said earlier in it: the item of this reply it goes above (turn.ts). */
  before?: string;
  /** On a page turn: the student was asked whether to go on and said yes; the page turns as the reply begins. */
  agreed?: boolean;
  /** On a page turn: items written just before it, with no words between, that belong on the new page. */
  carries?: string[];
  /** Not painted: it repeats this item on the page in view, and the board scrolls back to it. */
  pointsAt?: string;
  /** Not painted: the item it repeats is on another page, and the board turns back to that page (its index). */
  turnsTo?: number;
  /** Task 7k fix round 2 (m1): a page a practice visit opened (state.visitPages): kept marked when the reply is cut. */
  visit?: true;
  /** Task 7u (CARD_AT_SENTENCE): a board item of a spoken lesson that teaches a language. 'next': its words are the next sentence
   *  spoken (the runtime's line for a card or note); 'text': placed at the sentence that quotes it (a sentence card), else as
   *  before. Either way never before an item the reply wrote earlier (board-timing.ts v2TimedItemIndex). */
  timed?: 'next' | 'text';
}

export interface V2TurnResult {
  /** What the tutor says this turn, in order. */
  spoken: string;
  toolCalls: V2ToolCall[];
  /** Board items the board check withdrew after they were sent (what each showed). */
  withdrawn?: string[];
  state: V2State;
  /** `model` is the model that answered: the session's cost is priced from it. */
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheCreationTokens: number; model?: string };
  /** Milliseconds to the first text of the reply, and for the whole turn. */
  firstTextMs: number | null;
  totalMs: number;
  modelCalls: number;
  /** Task 7q: session debug events the turn asks the client to record (useV2Turns → onDebugEvent), in order. */
  events?: V2TurnEvent[];
}

export interface V2TurnEvent { type: string; message: string }

export function newV2State(nowMs: number = Date.now()): V2State {
  return { history: [], note: '', goals: {}, board: { pages: [], current: -1 }, startedAtMs: nowMs, closed: false };
}
