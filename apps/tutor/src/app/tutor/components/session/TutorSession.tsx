'use client';

/**
 * TutorSession — the shared in-session experience (the new "Stage + Presence"
 * UI), rendered by BOTH the standalone `/tutor` page (new-UI branch) and the
 * partner embed (`/tutor-portal/embed`), so the two never drift.
 *
 * It owns the session-VIEW state (transcript, whiteboard, lesson progress,
 * voice/presence signals) and the simple session-internal handlers, and
 * composes `<SessionStage>` with its slots (WhiteboardCanvas, VoiceTutorRealtime,
 * TranscriptView, AgendaRail (LessonPlanProgress when the flag is off),
 * SessionControls + the ⋯ pacing/humor menu).
 *
 * Page-orchestration concerns (plan swap/confirm, freestyle plan-gen, debug,
 * analytics, homework upload, the free-practice nudge picker) are OPTIONAL
 * props — the standalone page passes its implementations; the embed omits what
 * it doesn't need. Persistence is the consumer's job via the callbacks
 * (onTranscriptUpdate / onWhiteboardCommand / onMilestone / onEndSession).
 */

import { readLessonCover, type LessonCoverData } from './LessonCover';
import { TUTOR_LESSON_COVER } from '@/lib/tutor/orchestrator/flags';
import type { FullscreenApi } from './HeaderFullscreenButton';
import { useState, useCallback, useEffect, useMemo, useRef, type ComponentProps, type MutableRefObject, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import Script from 'next/script';
import { Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { STANDBY_LINE, shiftAnchor, type VideoState } from '@/lib/tutor/portal/host-lesson';
import { EndControl } from './EndControl';
import { sessionStrings } from '@/lib/tutor/i18n/session-strings';
import { SessionStringsProvider } from '@/lib/tutor/i18n/SessionStringsContext';
import { ProblemFigure } from './ProblemFigure';
import { InlineMathText } from '../whiteboard/InlineMathText';
import { TranscriptView } from '../TranscriptView';
import { SessionControls } from '../SessionControls';
import { WhiteboardCanvas } from '../whiteboard';
import { buildTryYourselfMarker, type TryYourselfRelationDetail } from '../whiteboard/tryYourselfAnswer';
import { VoiceTutorRealtime, type RealtimeHandle } from '../VoiceTutorRealtime';
import TutorClientV2 from '../v2/TutorClientV2';
import { activityModeOn, currentActivity } from '@/lib/tutor/v2/activity-store';
import TutorVoiceV2 from '../v2/TutorVoiceV2';
import { speechRateForLevel } from '@/lib/tutor/voice/speech-rate';
import { v2Background } from '@/lib/tutor/v2/background';
import BoardPlannerTabs from './BoardPlannerTabs';
import { LessonPlanProgress } from '../LessonPlanProgress';
import { LessonNudgePicker } from '../LessonNudgePicker';
import SessionStage, { CaptionTicker, MicMeter, type VoiceState } from './SessionStage';
import { thinkingCueVisible, thinkingCueLabel, thinkingCueLanguage } from '@/lib/tutor/voice/thinking-cue';
import { lastTutorText } from '@/lib/tutor/voice/bilingual-canned';
import { AgendaRail } from './AgendaRail';
import { resolveStartWatchdog, START_WATCHDOG_MS } from './start-tap';
import { buildRailModel, secondTutorLanguage, displayedCompletedSegments, type SegmentLabels } from '@/lib/tutor/lesson-plan/rail-labels';
import { getQuickActions } from '@/lib/tutor/quick-actions';
import { homeworkPinText } from '@/lib/tutor/action-pin-text';
import { gradeBandFor } from '@/lib/tutor/pedagogy/grade-profile';
import { useStudentPreferences } from '@/hooks/useStudentPreferences';
import type { StudentPreferences } from '@/lib/tutor/student-profile/types';
import type { SessionGoal, TranscriptEntry } from '@/lib/tutor/types';
import type { MockReviewContext, MockReviewAgendaItem, MockReviewDrawerRow } from '@/lib/tutor/mock-exam/review-focus';
import type { WhiteboardCommand } from '@core/knowledge/types';
import type { OpenAIVoice } from '../../hooks/useOpenAIRealtime';
import type { LessonPlan as LessonPlanType } from '@/lib/tutor/lesson-plan/types';
import { isFixedScriptPlan } from '@/lib/tutor/lesson-plan/fixed-script';
import type { HomeworkProblemMeta } from '@/lib/tutor/lesson-plan/homework-problem-meta';
import type { SpokenCaption } from '@/lib/tutor/voice/caption-sync';
import type { StudentMarkEvent } from '@/lib/tutor/whiteboard/student-marks';
import { acceptWhiteboardBatch, createSeedGuard, type WhiteboardBatchMeta } from '@/lib/tutor/whiteboard/resume-seed';
import { DEFAULT_PACE_BIAS } from '@/lib/tutor/voice/pace-preference';
import { type SessionMode, textModeSecondsPerWord } from '@/lib/tutor/voice/resolve-session-mode';
import { TUTOR_MANUAL_MIC, TUTOR_AGENDA_RAIL, TUTOR_PAGE_TITLE_HEADER, TUTOR_QPIN_GIST_GROUNDED, TUTOR_V2_UNHEARD_ASK_OWED } from '@/lib/tutor/orchestrator/flags';
import { lastQuestionSentence, lastAskSentence, stripMarkdownEmphasis, verbatimQuestionPin, languagePinCandidate, pinReplacedByTurn, gistGrounded, stripQuestionLead, repairFragmentGist } from '@/lib/tutor/question-gist-text';
import { sessionAllowsNonLatin } from '@/lib/tutor/voice/transcript-filters';
import { isQpinStaleByTurns, shouldClearQpinOnAnswer, QPIN_MAX_TUTOR_TURNS_BEHIND } from '@/lib/tutor/qpin-behavior';
import { latestSubstantiveTutorEntry, shouldClearQpinOnSegmentChange } from '@/lib/tutor/qpin-behavior';
import { preStartDockCaption } from './prestart-affordances';
import { HeaderClock } from './HeaderClock';
import { v2ClientMarginMin } from '@/lib/tutor/v2/time-box';
import { v2OverlongQuiet } from '@/lib/tutor/v2/time-fit';
import {
  buildStudentMediaBrainInput, buildUploadedProblemCard, classifyExtraction, studentMediaNotice,
  extractionUsage, runWithAbortTimeout, EXTRACTION_TIMEOUT_MS, extractionRequestBody, studentMediaDebugDetail,
  type StudentMediaPhase, type StudentMediaType,
} from './upload-flow';

type VTRProps = ComponentProps<typeof VoiceTutorRealtime>;
type BoardNav = Parameters<NonNullable<ComponentProps<typeof WhiteboardCanvas>['onNavChange']>>[0];

// Caption ↔ TTS word-sync (2026-07-04): audio-locked caption reveal.
// Default ON; 'off' restores the legacy fixed-rate typewriter. claude-brain
// only by construction (the handle returns null on other engines).
const TUTOR_CAPTION_SYNC = process.env.NEXT_PUBLIC_TUTOR_CAPTION_SYNC !== 'off';
// Q pin (2026-07-14): gist of the tutor's current question pinned over the
// board while the student thinks/answers. Kill switch, same pattern as above.
const TUTOR_QUESTION_PIN = process.env.NEXT_PUBLIC_TUTOR_QUESTION_PIN !== 'off';
// R55: clear the Q-pin when the question has been ANSWERED, not after N turns.
// ON by default per the standing rule — R49 shipped two severe fixes dark and
// prod kept the bugs.
const TUTOR_QPIN_CLEAR_ON_ANSWER = process.env.NEXT_PUBLIC_TUTOR_QPIN_CLEAR_ON_ANSWER !== 'off';
// Task 15: homework action pin — board-bottom sibling of the Q-pin, shown
// when a homework assignment is finalized this session with a locator to
// send the student to. Kill switch, same pattern as above. Default ON per
// the standing rule (R49 shipped two severe fixes dark and prod kept the
// bugs).
const TUTOR_ACTION_PIN = process.env.NEXT_PUBLIC_TUTOR_ACTION_PIN !== 'off';

/** Loose normalization for matching the caption-sync reveal against the
 *  question sentence (display text and spoken text differ in punctuation
 *  and markdown). */
function normalizeSpoken(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9 ]+/g, '').replace(/\s+/g, ' ').trim();
}

// Student whiteboard marks (Phase 1): tap-to-point. Default OFF.
const TUTOR_STUDENT_MARKS =
  process.env.NEXT_PUBLIC_TUTOR_STUDENT_MARKS === 'true';

export type TutorSessionVoiceEngine = 'realtime' | 'realtime-2' | 'realtime-validated' | 'claude-brain';

export interface TutorSessionProps {
  // Identity / config
  subject: string;
  topic: string;
  level: string;
  studentName?: string;
  studentId?: string;
  sessionId: string;
  sessionStartedAtMs?: number;
  sessionGoal: SessionGoal;
  /** Task 4 (embed-auth): raw embed token string, forwarded to the runtime
   *  so it can attach it to the student-profile fetch/beacon calls. Typed
   *  from VoiceTutorRealtime to avoid drift. Absent on the standalone
   *  /tutor page (no embed token there). */
  embedToken?: VTRProps['embedToken'];
  /** Task WS3: mock-review context, forwarded to the runtime. Present only for
   *  a mock-review session whose context fetch succeeded. */
  mockReview?: MockReviewContext;
  /** Re-fetch the mock-review context, optionally pinning extra item ids
   *  (Agenda drawer "switch to this question"). Forwarded straight to the
   *  runtime. Absent ⇒ the drawer can only jump to already-focused items. */
  refetchMockReview?: (pinItemIds?: string[]) => Promise<MockReviewContext | undefined>;
  lessonPlanId?: string;
  voice: OpenAIVoice;
  voiceEngine: TutorSessionVoiceEngine;
  ttsProvider?: VTRProps['ttsProvider'];
  /** Text-only tutor mode (partner token claim). Default 'voice'. */
  sessionMode?: SessionMode;
  /** Cartesia voice id (Task 3). Only consumed when ttsProvider === 'cartesia'. */
  cartesiaVoiceId?: VTRProps['cartesiaVoiceId'];
  /** Per-voice Cartesia speed offset (R38 Task 6). Forwarded straight to the
   *  runtime, typed from VoiceTutorRealtime to avoid drift. */
  cartesiaVoiceSpeed?: VTRProps['cartesiaVoiceSpeed'];
  /** Bilingual tutor languages (tenant setting). Forwarded to the runtime. */
  tutorLanguages?: VTRProps['tutorLanguages'];
  /** Tutor v2: the languages the token lets the lesson change to, and the page's handler for a change the tutor
   *  made at the student's request (v2/language-switch.ts). */
  switchLanguages?: unknown;
  onLanguageSwitch?: (code: string) => void;
  /** Per-partner session behaviour (partner-session-options.ts). Forwarded. */
  openerPrefetch?: VTRProps['openerPrefetch'];
  lessonCloseAutoEnd?: VTRProps['lessonCloseAutoEnd'];
  /** 'v2' mounts the v2 session client (text sessions only for now); anything else is VoiceTutorRealtime. */
  brainVersion?: 'v1' | 'v2';
  levelCheck?: VTRProps['levelCheck'];
  pronunciation?: VTRProps['pronunciation'];
  /** Tutor speaking rate (tenant claim). Forwarded to the runtime. */
  speechRate?: VTRProps['speechRate'];
  /** Thinking cue (embed claim `thinking_cue`): forwarded to the runtime for
   *  the sound, and drives the large on-stage "Thinking…" state here. */
  thinkingCue?: boolean;
  sessionMaxMinutes: number;
  /** Demo time-box (trial): wrap-phase threshold in minutes. Forwarded to the
   *  runtime, typed from VoiceTutorRealtime to avoid drift. */
  sessionWrapMinutes?: VTRProps['sessionWrapMinutes'];
  /** Task 7f F (v2 only): the most minutes the session may run past its box, as a ceiling on the box plus the overrun margin
   *  (a partner pool's remaining balance, from the embed page). */
  sessionStopCeilingMinutes?: number;
  /** Whether the embed token carried an EXPLICIT max_duration_minutes (gates
   *  trial time-mode demo-stop + the hard wall-clock cap). Forwarded to the
   *  runtime, typed from VoiceTutorRealtime to avoid drift. */
  maxDurationExplicit?: VTRProps['maxDurationExplicit'];
  /** Prior-session snapshot to rehydrate (resume). Forwarded to the runtime. */
  resumeState?: VTRProps['resumeState'];
  /** Practice meter (2026-07-17): live problem-work stats bubbled up from
   *  the runtime (also consumed locally for the header meter). The embed
   *  page forwards these to the portal in the evelyn:progress message. */
  onPracticeStatsChange?: VTRProps['onPracticeStatsChange'];
  /** Task D1b — transient session-scoped social threads / progress digest
   *  from the portal's StudentContext (embed passes them; the standalone
   *  /tutor page has no source and omits both). Forwarded to the runtime,
   *  typed from VoiceTutorRealtime to avoid drift. */
  socialMemory?: VTRProps['socialMemory'];
  progressDigest?: VTRProps['progressDigest'];
  /** Opener-recency (part A) — previous session's opener record (same
   *  transient carrier as socialMemory/progressDigest). Forwarded to the
   *  runtime, typed from VoiceTutorRealtime to avoid drift. */
  lastOpener?: VTRProps['lastOpener'];
  /** Prerequisite-readiness summary from the course-start diagnostic (same
   *  transient carrier as socialMemory/progressDigest/lastOpener). Forwarded
   *  to the runtime, typed from VoiceTutorRealtime to avoid drift. */
  readinessNote?: VTRProps['readinessNote'];
  practiceLocator?: VTRProps['practiceLocator'];
  /** Round 4 (E5): the host's `tutor_opens` claim. Forwarded to the runtime. */
  tutorOpens?: VTRProps['tutorOpens'];
  goalNote?: VTRProps['goalNote'];
  /** Opener-recency (part A) — fires once when this session's own opener
   *  record is captured. Forwarded to the runtime. */
  onOpenerRecord?: VTRProps['onOpenerRecord'];
  /** Task E1 (pedagogy) — the embed's `is_trial` signal (academy trial
   *  flow). Forwarded to the runtime, typed from VoiceTutorRealtime to
   *  avoid drift. Only consumed when TUTOR_PEDAGOGY_OPENER is on. */
  isTrial?: VTRProps['isTrial'];
  /** Open-scope demo (2026-09-10) — forwarded to the runtime. */
  openScope?: VTRProps['openScope'];
  lessonContext?: VTRProps['lessonContext'];
  inFlow?: VTRProps['inFlow'];
  prewarm?: VTRProps['prewarm'];
  onRelayReady?: VTRProps['onRelayReady'];
  /** Explicit session-target kind (embed `target_kind` / dev hook) —
   *  'diagnostic' makes the opening behavior no-op. Forwarded to the
   *  runtime, typed from VoiceTutorRealtime to avoid drift. Only consumed
   *  when TUTOR_PEDAGOGY_OPENER is on. */
  targetKind?: VTRProps['targetKind'];
  /** Stale-checkpoint marker (a checkpoint existed but was too old to
   *  restore — resume-stale journey). Forwarded to the runtime, typed from
   *  VoiceTutorRealtime to avoid drift. Only consumed when
   *  TUTOR_PEDAGOGY_OPENER is on. */
  checkpointStale?: VTRProps['checkpointStale'];
  /** Teacher persona — the session is taught AS this specific teacher
   *  (demo picker on /tutor; the embed's `teacher` token field for
   *  enrolled sessions). Forwarded to the runtime, typed from
   *  VoiceTutorRealtime to avoid drift. Only consumed when
   *  TUTOR_PEDAGOGY_OPENER is on. */
  teacherPersona?: VTRProps['teacherPersona'];
  /** Display label for the topic (header / hero). */
  topicDisplayName?: string;
  /** Optional partner brand lockup shown in the top bar (embed branding). */
  headerBrand?: ReactNode;
  /** Inject the Desmos calculator script (embed needs it; default true). */
  loadDesmos?: boolean;

  // Required lifecycle. `reason` is 'time_limit' only when the demo hard-stop
  // timer fired (so the embed can tag session_ended); the End button omits it.
  // `endIntent` (round-4 item 5, embed-only) is the Adaptive-menu "Finish
  // lesson"/"Discard session" choice — the embed forwards it on
  // session_ended as the additive `end_intent` field for the portal.
  onEndSession: (reason?: 'time_limit', endIntent?: 'finish' | 'discard') => void;
  /** Round-4 item 5: true when hosted by the portal embed. Gates the
   *  Adaptive-menu Finish/Discard entries — those intents only mean
   *  something to a portal listening on session_ended. */
  embedded?: boolean;
  /** Embed UI option (lib/tutor/portal/embed-ui-options.ts): show the
   *  "Humor" section of the ⋯ menu. Default true — unchanged for every
   *  caller that omits it (retail /tutor, hosts with no option set). */
  humorControl?: boolean;
  /** Embed UI option: a mute control for the tutor's voice in the dock. Default false. */
  voiceMuteControl?: boolean;
  /** Embed UI option: the "Pace: …" pill beside ⋯ (same menu). Default true. */
  paceChip?: boolean;
  /** Host video (partner spec v1.2), passed straight to the session runtime:
   *  standing by, the per-turn lesson window, wake and tutor-resume callbacks. */
  standby?: boolean;
  videoHost?: boolean;
  getLessonNow?: () => string | undefined;
  onStudentWake?: (via: 'typing' | 'mic') => void;
  onResumeLesson?: () => void;
  getOpeningNote?: () => string | undefined;
  /** Embed UI option `videoControl`: play/pause for the HOST's video beside
   *  the text box. null until the host has reported its video state. */
  videoControl?: { state: VideoState; onToggle: () => void } | null;
  /** Embed UI option: below `sm`, a labelled "Finish" control in the header
   *  (finish intent) instead of the icon-only End/Pause. Only honoured when
   *  `embedded` — the intent means nothing without a host listening.
   *  Default false. */
  mobileFinish?: boolean;
  /** Embed UI options: the header clock / the header End control. Default true.
   *  Off when the host draws them in its own chrome. */
  sessionTimer?: boolean;
  endControlVisible?: boolean;
  /** Embed UI option: tool cluster above the dock instead of at the top of the board. */
  toolsLow?: boolean;
  /** Embed UI option (demo-polish 2026-10-29): render the board tool cluster at all. */
  toolCluster?: boolean;
  /** Embed UI option: the tool cluster starts folded to its wrench and folds again after use. */
  toolsCollapsed?: boolean;

  /** Share the parent's RealtimeHandle ref instead of an internal one. The
   *  standalone /tutor page needs this: its auto-start injection, end-session
   *  summary, topic-swap speech, and dev e2e hooks (__tutorSendText /
   *  __tutorTestState.connected) all read the PAGE-level ref — with an
   *  internal-only ref they silently no-op under the new session UI
   *  (observed 2026-07-03: every live harness run dropped its kickoff with
   *  "handle not ready"). Omit (embed) to use the internal ref. */
  handleRef?: MutableRefObject<RealtimeHandle | null>;

  // Optional integration callbacks (typed from VoiceTutorRealtime to avoid drift)
  onMilestone?: VTRProps['onMilestone'];
  onTranscriptUpdate?: (entries: TranscriptEntry[]) => void;
  onWhiteboardCommand?: (commands: WhiteboardCommand[], meta?: WhiteboardBatchMeta) => void;
  onUsageUpdate?: VTRProps['onUsageUpdate'];
  /** A1: per-attempt claude-brain token usage (see VoiceTutorRealtime). */
  onBrainUsage?: VTRProps['onBrainUsage'];
  /** Task 10 (tutor-e2e, text-only mode): mirrors the brain-busy signal
   *  (VoiceTutorRealtime's onTutorBusy) out to the parent. TutorSession
   *  already tracks this internally (handleTutorBusy → isProcessing, used
   *  only for the ink-fade/board-active-turn bookkeeping below) but never
   *  surfaced it — the embed page has no other way to know a turn is in
   *  flight, which the e2e harness's waitForTurn() quiescence poll needs.
   *  Optional; omitting it is byte-identical to before this prop existed. */
  onBrainBusyChange?: (busy: boolean) => void;
  onDebugEvent?: VTRProps['onDebugEvent'];
  onTrackInteraction?: VTRProps['onTrackInteraction'];
  onTranscriptionStatus?: VTRProps['onTranscriptionStatus'];
  onProposePlanSwap?: VTRProps['onProposePlanSwap'];
  onConfirmPlanLos?: VTRProps['onConfirmPlanLos'];
  onBeforeTypedSubmit?: VTRProps['onBeforeTypedSubmit'];
  onUploadHomework?: ComponentProps<typeof SessionControls>['onUploadHomework'];
  /** Mirror the active plan id back to the parent (nudge/freestyle changes). */
  onLessonPlanIdChange?: (id: string) => void;
  /** Mirror lesson progress back to the parent (for its own commit/analytics). */
  onLessonProgressChange?: (p: { plan: LessonPlanType | null; currentSegmentId: string }) => void;
  /** Mirror completed-segment ids back to the parent. */
  onCompletedSegmentsChange?: (ids: string[]) => void;

  // Optional UI
  /** Plans for the in-session free-practice nudge picker; omit to disable. */
  availableLessonPlans?: ComponentProps<typeof LessonNudgePicker>['plans'];
}

interface LessonProgressState {
  plan: LessonPlanType | null;
  currentSegmentId: string;
  /** Task 27 §C: the segment the board displays (the chip strip follows it). */
  displayedSegmentId?: string;
}

export default function TutorSession(props: TutorSessionProps) {
  const {
    subject, topic, level, studentName, studentId, embedToken, sessionId, sessionStartedAtMs,
    sessionGoal, mockReview, refetchMockReview, lessonPlanId, voice, voiceEngine, ttsProvider, sessionMode = 'voice', brainVersion, cartesiaVoiceId, cartesiaVoiceSpeed, tutorLanguages, switchLanguages, onLanguageSwitch, openerPrefetch, lessonCloseAutoEnd, levelCheck, pronunciation, speechRate, thinkingCue = false, sessionMaxMinutes,
    topicDisplayName, headerBrand, loadDesmos = true, onEndSession, embedded, onMilestone, onTranscriptUpdate,
    onWhiteboardCommand, onUsageUpdate, onBrainUsage, onBrainBusyChange, onDebugEvent, onTrackInteraction,
    onTranscriptionStatus, onProposePlanSwap, onConfirmPlanLos, onBeforeTypedSubmit,
    onUploadHomework, onLessonPlanIdChange, onLessonProgressChange,
    onCompletedSegmentsChange, availableLessonPlans, resumeState,
    socialMemory, progressDigest, lastOpener, readinessNote, practiceLocator, tutorOpens, goalNote, onOpenerRecord, isTrial, openScope, lessonContext, inFlow, prewarm, onRelayReady,
    targetKind, checkpointStale, teacherPersona, sessionWrapMinutes, sessionStopCeilingMinutes, maxDurationExplicit,
    onPracticeStatsChange,
    humorControl = true, voiceMuteControl = false, paceChip = true, mobileFinish,
    standby = false, videoHost, getLessonNow, onStudentWake, onResumeLesson, getOpeningNote, videoControl,
    sessionTimer = true, endControlVisible = true, toolsLow = false, toolCluster = false, toolsCollapsed = false,
  } = props;
  // The chrome wording of this session's language. TutorSession renders the provider, so it asks the table itself.
  const S = sessionStrings(tutorLanguages);
  // Embed-only (see the prop docs): the retail page can never get it.
  const mobileFinishOn = !!embedded && mobileFinish === true;

  // Task E8: SessionStage's mobile "expand" button lives deep in this
  // component's slot tree and keeps its own expanded/collapsed local state.
  // That state must reset whenever the session ends (so it can't desync if
  // the student re-enters) — but every end path (End/Pause button, VTR- or
  // SessionControls-driven end incl. the demo time-limit auto-stop, header
  // back-nav) ultimately calls this one `onEndSession` prop. Wrapping it
  // ONCE here, at its single entry boundary, reaches every path below
  // without touching each call site's own teardown logic. Mirrors the
  // 'evelyn:open-transcript' window-event bridge already used to reach
  // SessionStage from up here.
  // Round-4 item 5: the Adaptive-menu Finish/Discard entries stash their
  // intent here BEFORE running VTR's endSession() teardown — that handle
  // calls onEndSession with no args, so the intent rides a ref through the
  // teardown and is forwarded at this single choke point.
  const endIntentRef = useRef<'finish' | 'discard' | undefined>(undefined);
  const handleEndSession = useCallback((reason?: 'time_limit') => {
    window.dispatchEvent(new Event('evelyn:session-ending'));
    onEndSession(reason, endIntentRef.current);
  }, [onEndSession]);

  // --- Session-view state (owned here) ---
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [whiteboardCommands, setWhiteboardCommands] = useState<WhiteboardCommand[]>([]);
  const [lessonProgress, setLessonProgress] = useState<LessonProgressState>({ plan: null, currentSegmentId: '' });
  // Task 27 §G: the on-stage notice while the microphone is re-acquired.
  const [stageNotice, setStageNotice] = useState<string | null>(null);
  const [completedSegmentIds, setCompletedSegmentIds] = useState<string[]>([]);
  // Agenda rail (2026-08-10): cached content labels for the current plan.
  // Rendered stage-only (buildRailModel's fallback) until this lands, then
  // upgrades in place — session boot never waits on the Haiku call.
  const [segmentLabels, setSegmentLabels] = useState<SegmentLabels | null>(null);
  const railPlanId = lessonProgress.plan?.id ?? null;
  useEffect(() => {
    setSegmentLabels(null);
    if (!railPlanId || !TUTOR_AGENDA_RAIL) return;
    let cancelled = false;
    fetch(`/api/tutor/lesson-plans/${encodeURIComponent(railPlanId)}/rail-labels`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!cancelled && d && typeof d === 'object') setSegmentLabels(d.labels ?? null); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [railPlanId]);
  const [liveVoiceState, setLiveVoiceState] = useState<VoiceState>('idle');
  // Wallclock ms when the student actually starts the voice session (mic tap).
  // Drives the SessionControls timer so it counts from start, not page mount.
  const [voiceStartedAtMs, setVoiceStartedAtMs] = useState<number | null>(null);
  // Standby (partner spec v1.2 §5): the clock stops while standing by. On
  // leaving, the start anchor moves forward by the standby time, so every
  // reader of voiceStartedAtMs keeps counting active time only.
  const [standbySinceMs, setStandbySinceMs] = useState<number | null>(null);
  const standbySinceRef = useRef<number | null>(null);
  useEffect(() => {
    if (standby) {
      if (standbySinceRef.current === null) standbySinceRef.current = Date.now();
    } else if (standbySinceRef.current !== null) {
      const since = standbySinceRef.current;
      standbySinceRef.current = null;
      setVoiceStartedAtMs((prev) => shiftAnchor(prev, since, Date.now()));
    }
    setStandbySinceMs(standbySinceRef.current);
  }, [standby]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [tutorVoiceMuted, setTutorVoiceMuted] = useState(false);
  const [whiteboardActiveThisTurn, setWhiteboardActiveThisTurn] = useState(false);
  const [listeningHint, setListeningHint] = useState<'didnt-catch' | null>(null);
  const [boardNav, setBoardNav] = useState<BoardNav | null>(null);
  // True while a resumed session is rehydrated but the student hasn't continued
  // yet — drives the "Continue lesson" overlay over the board (its click is the
  // gesture that unlocks audio + kicks the brain to pick up the lesson).
  const [awaitingResume, setAwaitingResume] = useState(false);
  // R35 T-A: full-stage "joining" overlay (board + caption + dock) shown only
  // for the first voice mic-click of a fresh session, until the tutor's audio
  // actually starts — see VoiceTutorRealtime's onWarmupOverlayChange doc.
  const [warmupOverlay, setWarmupOverlay] = useState(false);
  // Task Y5: matches VoiceTutorRealtime's new -1 ("slow") default so the
  // pill renders correctly on first paint, before any onPaceBiasChange
  // callback fires (a callback only fires here when the resolved value
  // differs from the default — see pace-preference.ts).
  const [paceBias, setPaceBias] = useState(DEFAULT_PACE_BIAS);
  const [paceBiasFlash, setPaceBiasFlash] = useState(false);
  // Task W4: "Speak slower" TTS toggle — SEPARATE from paceBias above
  // (paceBias/"Slow down" changes explain depth; this only changes TTS
  // synthesis speed). Mirrored from VoiceTutorRealtime's internal state via
  // onSpeakingRateChange so the ⋯ menu item can render its ✓ state.
  const [speakingRate, setSpeakingRate] = useState<'slow' | 'normal'>('normal');
  // Task Y1: starter-chip practiceOverride state — mirrored from
  // VoiceTutorRealtime's internal ref via onPracticeOverrideChange so the
  // "Practice problems" chip can render its active state (Humor ✓ idiom).
  const [practiceOverrideActive, setPracticeOverrideActive] = useState(false);
  // Mock-review pre-start agenda — mirrored from VoiceTutorRealtime via
  // onMockAgendaChange. Non-empty ⇒ SessionStage shows the tappable question
  // list instead of the generic starter chips.
  const [mockAgenda, setMockAgenda] = useState<MockReviewAgendaItem[]>([]);
  const [mockAgendaRemaining, setMockAgendaRemaining] = useState<string | null>(null);
  // Mid-session Agenda drawer rows + pick handler — also mirrored from
  // VoiceTutorRealtime via onMockAgendaChange. Non-empty ⇒ SessionStage shows
  // the header "Agenda" button + the jump panel.
  const [mockDrawer, setMockDrawer] = useState<MockReviewDrawerRow[]>([]);
  // Agenda round 5: correct-question drawer rows (every non-miss served item),
  // shown behind the drawer's "show correct questions too" disclosure.
  const [mockCorrectDrawer, setMockCorrectDrawer] = useState<MockReviewDrawerRow[]>([]);
  // Agenda round 5: the mid-session Agenda drawer open-state, OWNED here (lifted
  // from SessionStage) so it can auto-open once at mock-review start and so the
  // open flag can drive SessionStage's pre-start collapse. Threaded down as a
  // controlled prop + change callback.
  const [agendaDrawerOpen, setAgendaDrawerOpen] = useState(false);
  // One-time latch: the drawer auto-opens exactly ONCE, when its data first
  // arrives (empty→non-empty) during pre-start. Never re-opens on later data
  // refreshes or after the student closes it.
  const agendaAutoOpenedRef = useRef(false);
  const pickAgendaItemRef = useRef<(itemId: string) => void>(() => {});
  // Agenda round 4: one-way latch flipped the instant a pre-start agenda row
  // or a drawer row is picked (both route through handleControlMessage / the
  // pick handler). SessionStage collapses the lingering pre-start chips to a
  // muted "Starting…" line so the list can't be double-tapped before the board
  // renders. Never reset — the board content hides the overlay from then on.
  const [agendaEngaged, setAgendaEngaged] = useState(false);
  // Start watchdog: the pre-start idle event logs at most once per session
  // (see the watchdog effect below the `started` derivation).
  const startWatchdogIdleLoggedRef = useRef(false);
  // #7 hybrid (2026-07-17): standing difficulty preference — mirrored from
  // VoiceTutorRealtime via onDifficultyBiasChange (chip clicks AND blob
  // restore) so the Harder/Easier menu items render their sticky ✓×N state.
  const [difficultyBias, setDifficultyBias] = useState(0);
  // R34 T4: per-device Manual mic mode — mirrored from VoiceTutorRealtime
  // via onManualMicChange (⋯ menu toggle AND the runtime's mount-time
  // localStorage restore) so the ⋯ menu's Auto/Manual row renders the
  // correct active state on first paint.
  const [manualMic, setManualMic] = useState(false);
  // Practice meter (2026-07-17): live problem-work stats from the runtime.
  // Drives the header meter that REPLACES the segment beats when practice
  // mode is active (or no plan exists) — segment pills answer "where am I
  // in this lesson's content", which is the wrong question mid-practice.
  const [practiceStats, setPracticeStats] = useState<{ active: boolean; presented: number; solved: number; streak: number } | null>(null);
  const [, setIsPerceptionInterrupted] = useState(false);
  const [voiceTrouble, setVoiceTrouble] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pacingMenuOpen, setPacingMenuOpen] = useState(false);
  const [selectedLessonPlanId, setSelectedLessonPlanId] = useState<string | undefined>(lessonPlanId);
  // A plan may carry its own introduction for the start screen (plan metadata `startCard`).
  const [startCard, setStartCard] = useState<{ title?: string; lines: string[] } | undefined>(undefined);
  // A plan may carry a cover for the start screen (plan metadata `cover`, LessonCover.tsx).
  const [cover, setCover] = useState<{ data: LessonCoverData; minutes?: number } | undefined>(undefined);
  // Until the plan has answered, the start screen is held blank: the orb showed first and the cover replaced it.
  const [coverPending, setCoverPending] = useState(false);
  useEffect(() => {
    if (!selectedLessonPlanId) { setStartCard(undefined); setCover(undefined); setCoverPending(false); return; }
    let gone = false;
    setCoverPending(TUTOR_LESSON_COVER);
    fetch(`/api/tutor/lesson-plans/${encodeURIComponent(selectedLessonPlanId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { plan?: { estimatedMinutes?: number; metadata?: { cover?: unknown; startCard?: { title?: string; lines?: string[] } } } } | null) => {
        const card = data?.plan?.metadata?.startCard;
        const c = TUTOR_LESSON_COVER ? readLessonCover(data?.plan?.metadata?.cover) : undefined;
        if (!gone) setCover(c ? { data: c, ...(typeof data?.plan?.estimatedMinutes === 'number' ? { minutes: data.plan.estimatedMinutes } : {}) } : undefined);
        if (!gone) setStartCard(card && Array.isArray(card.lines) && card.lines.length ? { ...(card.title ? { title: card.title } : {}), lines: card.lines } : undefined);
      })
      .catch(() => { /* the generic start lines stand */ })
      .finally(() => { if (!gone) setCoverPending(false); });
    return () => { gone = true; };
  }, [selectedLessonPlanId]);
  const [nudgeDismissed, setNudgeDismissed] = useState(false);
  // Phase 2: pen mode + ink-fade epoch. The epoch bumps when a tutor turn
  // completes (isProcessing falling edge, tracked via the existing
  // prevBusyRef in handleTutorBusy) — strokes older than the current epoch
  // fade on the board.
  const [boardPenActive, setBoardPenActive] = useState(false);
  const [inkEpoch, setInkEpoch] = useState(0);
  // Stable identity: WhiteboardCanvas's idle-timer effect keys its 45s
  // timeout on this prop, so an inline arrow here (a new function every
  // TutorSession render — captions/voice state re-render often) would
  // re-arm the timer on every render and the idle-exit would rarely fire.
  const handlePenIdle = useCallback(() => setBoardPenActive(false), []);

  const micLevelRef = useRef(0);
  const localHandleRef = useRef<RealtimeHandle | null>(null);
  // Parent-shared when provided (see TutorSessionProps.handleRef); both are
  // stable useRef objects so this never changes identity across renders.
  const realtimeHandleRef = props.handleRef ?? localHandleRef;
  const paceBiasFlashTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pacingMenuRef = useRef<HTMLDivElement>(null);
  // Round 3 (A13): the menu panel itself is portalled out of the header (see
  // the render below), so it is no longer a descendant of pacingMenuRef.
  const pacingMenuPanelRef = useRef<HTMLDivElement>(null);
  const [pacingMenuPos, setPacingMenuPos] = useState<{ top: number; right: number } | null>(null);
  // Focus management for the portalled menu: focus its first item on open,
  // hand focus back to the ⋯ trigger on close (Escape, outside click, item
  // chosen). A close caused by window blur skips the restore — in the portal
  // embed that blur means the student clicked the PARENT page, and focusing
  // back into the iframe would steal their focus.
  const pacingMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const pacingMenuClosedByBlurRef = useRef(false);
  const pacingMenuWasOpenRef = useRef(false);
  const prevBusyRef = useRef(false);
  // P2 (demo feedback R2): one-shot guard for the session-started window
  // event — onSessionStarted can fire from several VTR paths; the portal
  // must see exactly one start signal (its countdown anchors on the first).
  // CRITICAL: resumed mounts must not re-emit (contract: resume does not
  // re-anchor the parent's demo clock — the original first start already
  // fired). Initialize as true when resuming so the dispatch never fires.
  const sessionStartedDispatchedRef = useRef(Boolean(resumeState));

  // R34 T1: End/Pause two-tap confirm. First click arms (3s window); a
  // stray/accidental tap no longer terminally ends the session (2026-07-26
  // trial failure: one tap ended a 38s demo). Second click within the
  // window runs the existing end path unchanged.
  const [endArmed, setEndArmed] = useState(false);
  const endArmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Never leak the arm timer past unmount.
  useEffect(() => () => {
    if (endArmTimerRef.current) {
      clearTimeout(endArmTimerRef.current);
      endArmTimerRef.current = null;
    }
  }, []);

  // Close the adjust-lesson menu on outside click / Escape — without this
  // the only way to dismiss it was toggling the ⋯ button again (observed
  // live 2026-07-13).
  useEffect(() => {
    if (!pacingMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (pacingMenuRef.current && !pacingMenuRef.current.contains(e.target as Node) && !pacingMenuPanelRef.current?.contains(e.target as Node)) {
        setPacingMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPacingMenuOpen(false);
    };
    // In the portal embed, a click on the PARENT page never reaches this
    // document — but it does steal focus, so window blur is the signal.
    const onBlur = () => { pacingMenuClosedByBlurRef.current = true; setPacingMenuOpen(false); };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('blur', onBlur);
    };
  }, [pacingMenuOpen]);

  // M4: open → first menu item; close → back to the ⋯ trigger (unless blur).
  useEffect(() => {
    if (pacingMenuOpen && pacingMenuPos) {
      if (!pacingMenuWasOpenRef.current) {
        pacingMenuWasOpenRef.current = true;
        pacingMenuPanelRef.current?.querySelector<HTMLElement>('button:not([disabled]), [href], input, [tabindex]:not([tabindex="-1"])')?.focus();
      }
      return;
    }
    if (!pacingMenuOpen && pacingMenuWasOpenRef.current) {
      pacingMenuWasOpenRef.current = false;
      if (!pacingMenuClosedByBlurRef.current) pacingMenuTriggerRef.current?.focus();
    }
    pacingMenuClosedByBlurRef.current = false;
  }, [pacingMenuOpen, pacingMenuPos]);

  // Round 3 (A13): the menu is portalled (below) — anchor it under its
  // trigger's bounding rect, re-measured on resize while open. Being set only
  // client-side, `pacingMenuPos` doubles as the portal's mounted guard.
  useEffect(() => {
    if (!pacingMenuOpen) { setPacingMenuPos(null); return; }
    const place = () => {
      const r = pacingMenuRef.current?.getBoundingClientRect();
      if (r) setPacingMenuPos({ top: Math.round(r.bottom + 8), right: Math.max(8, Math.round(window.innerWidth - r.right)) });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [pacingMenuOpen]);

  const {
    preferences: studentPreferencesForChip,
    setPreference: setStudentPreferenceForChip,
    clearPreference: clearStudentPreferenceForChip,
  } = useStudentPreferences();

  // --- Internal handlers ---
  // Task 9 fix round 1: display-only thumbnail entries for uploads whose
  // extraction failed (no echo entry exists to carry the image). Local to
  // this component and merged ONLY into TranscriptView's list below — never
  // into `transcript` / onTranscriptUpdate, so the brain history and every
  // save path are exactly what they were before Task 9.
  const [uploadDisplayEntries, setUploadDisplayEntries] = useState<TranscriptEntry[]>([]);
  const addUploadDisplayEntry = useCallback((dataUrl: string) => {
    setUploadDisplayEntries((prev) => [...prev, {
      id: `upload-display-${Date.now()}`,
      timestamp: new Date(),
      role: 'student',
      text: '',
      image: { dataUrl },
      displayOnly: true,
    }]);
  }, []);
  const displayTranscript = useMemo(
    () => (uploadDisplayEntries.length === 0
      ? transcript
      : [...transcript, ...uploadDisplayEntries].sort(
          (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
        )),
    [transcript, uploadDisplayEntries],
  );

  const handleVoiceTranscriptUpdate = useCallback((entries: TranscriptEntry[]) => {
    setTranscript(entries);
    onTranscriptUpdate?.(entries);
  }, [onTranscriptUpdate]);

  // Resume-seed batches apply exactly once: `whiteboardCommands` above
  // outlives VoiceTutorRealtime instances (VTR is keyed on sessionId and can
  // remount within a session), so a replayed seed would append a duplicate of
  // the whole restored board (see resume-seed.ts). Guard lifetime ==
  // TutorSession instance == buffer lifetime; a dropped seed is not forwarded
  // (the parent's buffers already hold it too).
  const resumeSeedGuardRef = useRef(createSeedGuard());
  const handleVoiceWhiteboardCommand = useCallback((commands: WhiteboardCommand[], meta?: WhiteboardBatchMeta) => {
    if (!acceptWhiteboardBatch(resumeSeedGuardRef.current, meta)) return;
    setWhiteboardActiveThisTurn(true);
    setWhiteboardCommands((prev) => [...prev, ...commands]);
    onWhiteboardCommand?.(commands, meta);
  }, [onWhiteboardCommand]);

  const handleTutorBusy = useCallback((busy: boolean) => {
    if (busy && !prevBusyRef.current) setWhiteboardActiveThisTurn(false);
    // Phase 2 ink fade: a tutor turn just completed (falling edge) — bump the
    // epoch so older student strokes fade on the board.
    if (!busy && prevBusyRef.current) setInkEpoch((e) => e + 1);
    prevBusyRef.current = busy;
    setIsProcessing(busy);
    onBrainBusyChange?.(busy);
  }, [onBrainBusyChange]);

  const handleTranscriptionStatus = useCallback<NonNullable<VTRProps['onTranscriptionStatus']>>((status, errorType) => {
    setVoiceTrouble(status === 'failed'
      ? "We're having a technical issue with voice right now — please use the typed chat below for the time being."
      : null);
    onTranscriptionStatus?.(status, errorType);
  }, [onTranscriptionStatus]);

  const handleUsage = useCallback<NonNullable<VTRProps['onUsageUpdate']>>((usage) => {
    onUsageUpdate?.(usage);
  }, [onUsageUpdate]);

  const applyLessonPlanId = useCallback((id: string) => {
    setSelectedLessonPlanId(id);
    onLessonPlanIdChange?.(id);
  }, [onLessonPlanIdChange]);

  const handleTryYourselfAnswer = useCallback((answer: string, expected: string | undefined, isCorrect: boolean | null, relation?: TryYourselfRelationDetail) => {
    // Marker text lives in ONE place (tryYourselfAnswer.ts) — this handler
    // exists twice (TutorSession.tsx and tutor/page.tsx) and the copies must
    // not drift.
    realtimeHandleRef.current?.sendTextMessage(buildTryYourselfMarker(answer, expected, isCorrect, relation));
  }, []);

  // Control channel: a navigation/selection marker for the brain (e.g. an
  // agenda pick) that must NOT render a "Student wrote:" board card or get
  // wrapped as "[The student wrote on the whiteboard: …]". Same idiom as the
  // try-yourself marker — a bracketed synthetic send that relayUserTranscript
  // suppresses from the visible transcript. The marker itself carries the full
  // framing, so we just relay it verbatim.
  const handleControlMessage = useCallback((marker: string) => {
    // Agenda round 4: any control marker here is an agenda/drawer pick — latch
    // the pre-start cluster closed immediately (one-way).
    setAgendaEngaged(true);
    realtimeHandleRef.current?.sendTextMessage(marker);
  }, [realtimeHandleRef]);

  // Upload/drawing status the student can SEE (voice and text sessions alike):
  // an in-progress line while the Vision extraction runs, and — on failure —
  // a "try again" line that does not depend on the brain turn succeeding (a
  // network drop that kills the extraction usually kills that turn too).
  // The token makes a stale timer/request unable to clear a newer notice.
  const [mediaNotice, setMediaNotice] = useState<{ tone: 'progress' | 'error'; text: string } | null>(null);
  const mediaNoticeTokenRef = useRef(0);
  const showMediaNotice = useCallback((type: StudentMediaType, phase: StudentMediaPhase): number => {
    const token = ++mediaNoticeTokenRef.current;
    setMediaNotice(studentMediaNotice(type, phase));
    if (phase !== 'analyzing') {
      setTimeout(() => { if (mediaNoticeTokenRef.current === token) setMediaNotice(null); }, 12000);
    }
    return token;
  }, []);

  const handleStudentInput = useCallback((type: 'text' | 'drawing' | 'image', content: string) => {
    const cmd: WhiteboardCommand = type === 'image'
      ? { action: 'showSvgDiagram', title: 'Student Upload', svg: `<svg viewBox="0 0 400 300" xmlns="http://www.w3.org/2000/svg"><image href="${content}" x="5" y="5" width="390" height="290" preserveAspectRatio="xMidYMid meet"/></svg>` } as WhiteboardCommand
      : type === 'drawing'
      ? { action: 'showSvgDiagram', title: 'Student Drawing', svg: `<svg viewBox="0 0 400 150" xmlns="http://www.w3.org/2000/svg"><image href="${content}" x="5" y="5" width="390" height="140" preserveAspectRatio="xMidYMid meet"/></svg>` } as WhiteboardCommand
      : { action: 'showSvgDiagram', title: 'Student Answer', svg: `<svg viewBox="0 0 400 60" xmlns="http://www.w3.org/2000/svg"><rect x="5" y="5" width="390" height="50" rx="8" fill="#eff6ff" stroke="#bfdbfe" stroke-width="1"/><text x="200" y="22" text-anchor="middle" font-size="11" fill="#6b7280">Student wrote:</text><text x="200" y="42" text-anchor="middle" font-size="16" font-weight="bold" fill="#1e40af">${content.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</text></svg>` } as WhiteboardCommand;
    setWhiteboardCommands((prev) => [...prev, cmd]);
    // One `image_upload` event per student image/drawing, emitted HERE because
    // every entry point funnels through this function: the Stage's own upload
    // control calls it directly, and the modal fallback below calls it too.
    // It used to be emitted only by that fallback, so a Stage upload — the
    // common one — left no event in the session's debug log.
    if (type !== 'text') onDebugEvent?.('image_upload', studentMediaDebugDetail(type, content, !!embedded));
    if (realtimeHandleRef.current) {
      if (type === 'text') {
        realtimeHandleRef.current.sendTextMessage(`[The student wrote on the whiteboard: "${content}". Respond to what they wrote.]`);
      } else {
        // GreenApple round-2 Task 9: an UPLOAD's image rides the send so the
        // student's transcript entry shows it as a live-only thumbnail (never
        // persisted, never sent to the brain — see TranscriptEntry.image).
        // Drawings are board captures, not uploads, so they keep the
        // original meta-less send. The file name isn't plumbed through
        // onUploadHomework(base64, mime), so alt falls back to the default.
        // Only the SUCCESS send carries it (it lands on the existing echo
        // entry); the two failure sends stay meta-less and the thumbnail is
        // a local display-only entry (fix round 1).
        // Fix round 2: homework-help sessions only (same gate as the persona
        // label) so every other brand / voice session's DOM is unchanged.
        const showThumb = type === 'image' && sessionGoal === 'homework-help';
        const sendMeta = showThumb ? { image: { dataUrl: content } } : undefined;
        const showFailedUpload = () => { if (showThumb) addUploadDisplayEntry(content); };
        // Round-18 (2026-07-17): instant acknowledgment. The Vision
        // extraction below takes a few seconds, during which the dock shows
        // only a generic "Thinking…" — it reads as stuck and tempts the
        // student to re-click. Speak a canned one-liner the moment the
        // upload lands so the wait is explained; the brain's real response
        // follows once extraction returns.
        realtimeHandleRef.current?.speakText(
          type === 'drawing'
            ? 'Got your drawing — one moment while I take a look.'
            // "one moment", not "one sec": the TTS layer once expanded the
            // abbreviation as the trig function and said "one secant". That
            // rule is context-gated now (tts-pronunciation.ts), but canned
            // copy should not lean on a pronunciation rule at all.
            // R50b (live, portal-d7825123): "read" is a HOMOGRAPH and Cartesia
            // spoke the PAST tense — "one sec while I *red* it". The drawing
            // variant never had the problem because "take a look" has no
            // ambiguous pronunciation, so the fix is to match it rather than
            // to fight the TTS. Avoid read/lead/live/tear/wind/row/bow in any
            // future ack copy: the engine picks a pronunciation and there is
            // no in-band way to tell it which, so different words are the
            // only reliable fix.
            : 'Got your upload — one moment while I look it over.',
        );
        // Explicit binding: keeps the narrowed type inside the async closure.
        const mediaType: StudentMediaType = type;
        const noticeToken = showMediaNotice(mediaType, 'analyzing');
        (async () => {
          // The brain-input wording, the success/unreadable/failed split and
          // the persisted card are decided in ./upload-flow (tested by
          // scripts/test-upload-flow.ts). A non-2xx or a network error is
          // "failed" — it used to be reported to the brain as an unreadable
          // image, and a thrown fetch as something the student "drew".
          let outcome: ReturnType<typeof classifyExtraction>;
          try {
            // The request body is built in ./upload-flow (extractionRequestBody):
            //  - mimeType comes from the data URL. R50 T1: it was hardcoded
            //    'image/png', true for the whiteboard-capture caller (a canvas
            //    export) but a bug once the UPLOAD button was routed through
            //    here — the route validates it and passes it to the vision API
            //    as `media_type`, so a GIF announced as PNG is rejected.
            //    Praveen's live upload WAS a gif.
            //  - extractOnly: this path only uses `extractedProblem`, so the
            //    route skips its second model call (the legacy tutor reply),
            //    which added seconds to this wait and was thrown away.
            const requestBody = JSON.stringify(extractionRequestBody({ dataUrl: content, subject, topic, level }));
            // Bounded: a hung request used to leave the "reading the
            // problem…" notice up forever. On timeout the abort rejects into
            // the catch below — the same "failed" path as a network error.
            const { httpOk, body } = await runWithAbortTimeout(EXTRACTION_TIMEOUT_MS, async (signal) => {
              const resp = await fetch('/api/tutor/extract-homework', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: requestBody,
                signal,
              });
              return { httpOk: resp.ok, body: await resp.json() as unknown };
            });
            // Extraction cost counts toward the session, as it did under the
            // page-level upload handler. It goes up the brain-usage channel
            // (the only Claude-priced one this component has); no `model`, so
            // the host keeps pricing at the brain model it already tracks.
            const usage = httpOk ? extractionUsage(body) : null;
            if (usage) onBrainUsage?.(usage);
            outcome = classifyExtraction({ httpOk, body });
          } catch {
            outcome = classifyExtraction({ threw: true });
          }
          const handle = realtimeHandleRef.current;
          if (outcome.kind === 'extracted' && handle) {
            if (mediaNoticeTokenRef.current === noticeToken) setMediaNotice(null);
            // Persistence: `cmd` above (the image) is on the LIVE board only.
            // An upload's saved record is this compact text card, sent through
            // the same channel as every tutor-drawn command so the host logs
            // it (→ saved whiteboardCommands → replay / PDF). Not added to the
            // local board: the student is already looking at their image.
            if (mediaType === 'image') onWhiteboardCommand?.([buildUploadedProblemCard(outcome.problem)]);
            handle.sendTextMessage(buildStudentMediaBrainInput(mediaType, outcome), sendMeta);
          } else {
            // Handle gone mid-extraction (session torn down) reads as a failure.
            const failure = outcome.kind === 'extracted' ? { kind: 'failed' as const } : outcome;
            showFailedUpload();
            if (mediaNoticeTokenRef.current === noticeToken) showMediaNotice(mediaType, failure.kind);
            onDebugEvent?.('image_upload_failed', `${mediaType}: ${failure.kind}`);
            handle?.sendTextMessage(buildStudentMediaBrainInput(mediaType, failure));
          }
        })();
      }
    } else if (type !== 'text') {
      // No live tutor handle: nothing can extract or answer. Say so instead of
      // leaving a boarded image and silence.
      showMediaNotice(type, 'not-ready');
    }
    onTrackInteraction?.('click', `whiteboard-${type}`, { content: content.slice(0, 100) });
  }, [subject, topic, level, onTrackInteraction, addUploadDisplayEntry, sessionGoal, onWhiteboardCommand, onDebugEvent, showMediaNotice, onBrainUsage, embedded]);

  /**
   * R50 T1 — the embed's upload button was a silent no-op.
   *
   * `SessionControls` renders the dropzone unconditionally (and promises
   * "The tutor will extract problems from this image"), reads the file,
   * base64-encodes it, calls `onUploadHomework`, then CLOSES THE MODAL — so
   * a failure here looks exactly like a success. `/tutor/page.tsx` passes a
   * real handler; the embed never has, so the prop fell through to
   * `?? (() => {})` and every embed upload was dropped on the floor.
   * Measured over prod Mongo: 0 of 318 embed sessions have ever emitted an
   * `image_upload` event, against 14 direct-route sessions that did.
   *
   * Routed into `handleStudentInput('image', …)` rather than reimplemented,
   * because that path already does what an upload should: it speaks an
   * instant "Got your upload — one moment while I look it over.", boards it
   * the board, extracts it, and hands the brain the extracted text. The
   * default is deliberately NOT a no-op — a prop that silently does nothing
   * is what made this invisible for the life of the embed.
   */
  const handleUploadHomeworkFallback = useCallback((base64Data: string, mimeType: string) => {
    // The `image_upload` debug event is emitted inside handleStudentInput
    // (once, for every entry point) — not here, or this path would log two.
    handleStudentInput('image', `data:${mimeType};base64,${base64Data}`);
  }, [handleStudentInput]);

  const dispatchQuick = useCallback((text: string) => {
    realtimeHandleRef.current?.stopSpeaking();
    realtimeHandleRef.current?.sendTextMessage(text);
  }, []);

  // #7 hybrid: bracketed directive sent alongside a difficulty-chip click.
  // Bracketed = synthetic (no session-start / timer side effects), and the
  // BRAIN decides the hybrid branch — it knows the conversation state
  // (mid-attempt vs between problems) better than any client heuristic.
  const difficultyChangeDirective = (bias: number): string => {
    const label = bias < 0 ? 'easier' : bias === 0 ? 'back to normal' : bias === 1 ? 'harder' : 'much harder';
    return `[difficulty-preference-changed: the student set their standing difficulty preference to "${label}" via the session controls. This governs every upcoming problem (see <difficulty_preference>) — they should not have to re-ask. If the student has FINISHED or given up on the current problem — or no problem is active — serve the NEXT problem now at the new level (generate_problem). If they are MID-attempt, acknowledge the change in a few words and continue the current problem unchanged; do NOT replace it.]`;
  };

  const handleStudentMark = useCallback((ev: StudentMarkEvent) => {
    realtimeHandleRef.current?.pushStudentMark?.(ev);
  }, [realtimeHandleRef]);

  // R2 E3: drag machinery for tutor ink notes bottoms out here — this is
  // the owner of `whiteboardCommands`/`setWhiteboardCommands` for the
  // live embed session (VoiceTutorRealtime itself never renders
  // WhiteboardCanvas or owns this state; it only appends via
  // onWhiteboardCommand). Addressed by the command's stamped `id`, not
  // array position — see InkNotesOverlay's NoteSource doc comment for why
  // an index can't be trusted once page-relocation/dedup/removeItems are
  // in play.
  //
  // Mutates the command object IN PLACE (matches this codebase's existing
  // convention — see VoiceTutorRealtime's handleWhiteboardCommand, which
  // freely stamps `id`/`targetId`/`_duplicateOf`/etc. onto the same
  // command objects rather than copying) rather than replacing it with a
  // spread copy. That matters here specifically: the embed page
  // (tutor-portal/embed/page.tsx) keeps its OWN `{cmd, capturedAt}[]`
  // mirror of these same command OBJECT REFERENCES for the session-save
  // payload, populated once when `onWhiteboardCommand` first appends a
  // batch and never re-synced afterward. A copy-on-write update here
  // would leave that mirror holding a stale pre-drag object — an in-place
  // mutation is visible from both arrays for free, no extra plumbing.
  // The returned array is still a NEW reference (spread) so React's
  // setState/useMemo dependency chain (WhiteboardCanvas's `pages` memo
  // keys off the `commands` array identity) re-renders normally.
  //
  // Safe under StrictMode's dev double-invoke of setState updaters: the
  // mutation is idempotent — re-running `(prev[idx] as any).userPos =
  // ref.userPos` a second time against the same `id` just assigns the
  // same `userPos` value again (a plain field overwrite, not an
  // accumulation like a counter increment would be), so invoking this
  // updater twice on the identical `prev` produces the identical result
  // either way.
  const handleInkNoteMoved = useCallback((ref: { kind: 'handwrite' | 'scribble'; id: string; userPos: { dx: number; dy: number } }) => {
    setWhiteboardCommands((prev) => {
      const idx = prev.findIndex((c) => (c as { id?: string }).id === ref.id && c.action === ref.kind);
      if (idx < 0) return prev;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (prev[idx] as any).userPos = ref.userPos;
      return [...prev];
    });
  }, []);

  // Student marks (tap-to-point + Phase 2 pen): flag AND claude-brain only —
  // the Realtime-authored engines have no dispatcher for resolveStudentMark.
  const studentMarksOn = TUTOR_STUDENT_MARKS && voiceEngine === 'claude-brain';

  // --- Composed slot elements ---
  const topicLabel = topicDisplayName || 'AI Tutor';

  // One-problem homework (2026-10-20): the `homework-problem` plan's problem,
  // reported by VoiceTutorRealtime's onHomeworkProblem; null for every other
  // plan. Drives the stage's ProblemPanel and the board's lead item (its
  // figure), so it is declared before boardEl.
  const [homeworkProblem, setHomeworkProblem] = useState<HomeworkProblemMeta | null>(null);

  // v2: planner tabs down the left edge of the board (BoardPlannerTabs.tsx); the board gives them a narrow margin.
  // The first page has its tab from the start: a "1" that appeared only when page 2 did looked like two pages
  // arriving at once. The centre pill is gone in v2: the tabs move between pages and each page carries its own
  // heading (Praveen, biology, embed-1794520770137).
  // v2: the teacher the student picked, as the turn engine takes it (name, and the manner in the persona's own words).
  // A persona with a background brings its intro and background too: the tutor's persona card (v2/turn.ts, Task 6c).
  const v2Teacher = useMemo(() => (teacherPersona?.name ? { name: teacherPersona.name, ...(teacherPersona.nameIsRole ? { nameIsRole: true } : {}), ...(teacherPersona.style?.teaching ? { style: teacherPersona.style.teaching } : {}), ...(teacherPersona.background?.trim() ? { background: teacherPersona.background, ...(teacherPersona.intro?.trim() ? { intro: teacherPersona.intro } : {}) } : {}) } : undefined), [teacherPersona]);
  const v2StudentBackground = useMemo(() => v2Background({ socialMemory, progressDigest, readinessNote, practiceLocator, goalNote }), [socialMemory, progressDigest, readinessNote, practiceLocator, goalNote]);
  const plannerTabs = brainVersion === 'v2' && whiteboardCommands.length > 0;
  const boardEl = (
    <div className={`relative h-full${plannerTabs ? ' pl-8' : ''}`}>
      {plannerTabs && <BoardPlannerTabs index={boardNav?.index ?? 0} count={Math.max(1, boardNav?.count ?? 1)} titles={boardNav?.titles ?? []} goTo={boardNav?.goTo ?? (() => {})} pendingIndex={boardNav?.pendingIndex} />}
      <WhiteboardCanvas
        commands={whiteboardCommands}
        // v2: no "preparing" skeleton. A v2 reply is ready in a second or two and its board items arrive with their
        // sentences; the placeholder (a different height from what follows, or followed by nothing) only made the
        // board jump up and down (Praveen, embed-1794342128162).
        tutorBusy={brainVersion !== 'v2' && isProcessing && whiteboardActiveThisTurn}
        tutorTurnActive={isProcessing}
        onClear={() => setWhiteboardCommands([])}
        onAttentionShift={() => {}}
        onTryYourselfAnswer={handleTryYourselfAnswer}
        suppressEmptyState
        chrome="minimal"
        // GDI run 4: the embed shows the current page's title ("Part 3 ·
        // Level check · レベルチェック") as a slim header line.
        // Fix round 1 (review m-1): fixed-script plans only, so no other
        // embed partner (GAC, GameClass) sees a layout change.
        pageTitleHeader={TUTOR_PAGE_TITLE_HEADER && !!embedded && isFixedScriptPlan(lessonProgress.plan)}
        allowHorizontalScroll={sessionMode === 'text'}
        onNavChange={setBoardNav}
        bookHeader={brainVersion === 'v2' ? (lessonContext?.title ?? lessonProgress.plan?.title ?? topicLabel) : undefined}
        openOnLastPage={!!resumeState}
        onStudentMark={studentMarksOn ? handleStudentMark : undefined}
        penMode={studentMarksOn && boardPenActive}
        onPenIdle={handlePenIdle}
        inkEpoch={inkEpoch}
        onInkNoteMoved={handleInkNoteMoved}
        // GAC acceptance 2026-10-21 (round 5): the one-problem session's
        // pre-built figure is drawn on the board as page 1's first item —
        // not a strip above the pages (owner: "the figure must be drawn on
        // the WB"), not a command the tutor could supersede or clear.
        leadItem={homeworkProblem?.figure ? <ProblemFigure figure={homeworkProblem.figure} /> : undefined}
        className="h-full"
      />
      {awaitingResume && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-white/65 backdrop-blur-[1.5px]">
          <button
            onClick={() => realtimeHandleRef.current?.resumeContinue()}
            className="flex items-center gap-2 px-7 py-3.5 rounded-full bg-blue-600 text-white text-base font-semibold shadow-lg hover:bg-blue-700 hover:scale-[1.03] active:scale-95 transition-all"
          >
            <Play className="w-5 h-5" />
            {S.continueLesson}
          </button>
          <p className="text-sm text-slate-600">{S.pickUpWhereLeftOff}</p>
        </div>
      )}
    </div>
  );

  const transcriptEl = (
    <TranscriptView
      transcript={displayTranscript}
      isProcessing={isProcessing}
      // Follow-to-bottom telemetry (`transcript_follow`), text mode only.
      onDebugEvent={sessionMode === 'text' ? onDebugEvent : undefined}
      // Persona label only for homework-help sessions (GreenApple pilot);
      // wider rollout to other persona brands is a parked follow-up.
      tutorLabel={sessionGoal === 'homework-help' ? teacherPersona?.name : undefined}
      emptyHint={sessionMode === 'text' ? S.typeToBegin : undefined}
      stickToBottom={sessionMode === 'text'}
      onQuickAnswer={(text) => {
        realtimeHandleRef.current?.stopSpeaking();
        realtimeHandleRef.current?.sendTextMessage(text);
      }}
      picker={availableLessonPlans && availableLessonPlans.length > 0 && !nudgeDismissed ? (
        <LessonNudgePicker
          plans={availableLessonPlans}
          recentTurns={transcript.slice(-6).map((t) => ({ role: t.role, text: t.text }))}
          lessonStarted={!!selectedLessonPlanId || !!lessonProgress.plan}
          currentTopicId={topic}
          introText={topicDisplayName ? `I see you chose ${topicDisplayName} — nice. You can tell me ANY topic in this area, or jump straight into one of these lessons:` : undefined}
          onSelect={(plan) => {
            applyLessonPlanId(plan.id);
            setNudgeDismissed(true);
            realtimeHandleRef.current?.sendTextMessage(
              `Let's do: ${plan.title}. [SYSTEM OVERRIDE: The student has explicitly selected the lesson "${plan.title}" via the in-session picker. Disregard any prior teasing or conversational tangent. This is now the active lesson. Begin teaching it immediately by calling show_segment_card with the FIRST authored segment id from the plan that is now loaded; do not invent segment ids and do not narrate any other topic.]`,
            );
          }}
          onDismiss={() => setNudgeDismissed(true)}
        />
      ) : undefined}
    />
  );

  // --- Derived presence/caption (computed BEFORE the dock so the caption can
  //     ride inside it as VTR's captionSlot — the one-line merged bar) ---
  // R38: `historyOnly` entries are the "(rendered: tool, tool, …)"
  // tool-only-turn placeholder (see TranscriptEntry.historyOnly doc) — they
  // exist purely for the brain's next-turn context and are never meant to
  // reach the student. lastTutorEntry now skips them everywhere it's used
  // (live caption text, the caption's click-to-scroll transcript id, and the
  // Q-pin's owning-turn tracking) — pointing the caption/click-target at one
  // of these would either leak debug text into the dock or scroll to an
  // entry TranscriptView filters out and never renders, so no consumer here
  // wants the raw latest entry including these placeholders.
  const lastTutorEntry = latestSubstantiveTutorEntry(transcript);
  const lastEntry = transcript[transcript.length - 1];
  const started = transcript.length > 0 || liveVoiceState !== 'idle';
  const derivedVoiceState: VoiceState =
    isProcessing ? 'thinking' : lastEntry?.role === 'tutor' ? 'speaking' : 'listening';
  const voiceState: VoiceState =
    liveVoiceState !== 'idle' ? liveVoiceState : started ? derivedVoiceState : 'idle';
  // Thinking cue (GDI sessions 2026-10-15): large on-stage state while the
  // tutor prepares a reply, in the language the tutor is speaking.
  const thinkingCueText = thinkingCueVisible(thinkingCue, started, voiceState)
    ? thinkingCueLabel(thinkingCueLanguage(tutorLanguages, lastTutorText(transcript)))
    : null;

  // Agenda round 5: auto-open the Agenda drawer ONCE when its rows first arrive,
  // but only during pre-start (session not yet started and no agenda pick made).
  // The one-way latch means later data refreshes and a student-initiated close
  // never re-trigger it. Pre-start + drawer-open makes SessionStage collapse the
  // center agenda list to a hint (the drawer is now the single agenda surface).
  useEffect(() => {
    if (agendaAutoOpenedRef.current) return;
    if (mockDrawer.length === 0) return;           // wait for data
    if (started || agendaEngaged) return;          // pre-start only
    agendaAutoOpenedRef.current = true;
    setAgendaDrawerOpen(true);
  }, [mockDrawer, started, agendaEngaged]);

  // Start watchdog (2026-08-17 triage, portal-96a436f0: a session sat 4
  // minutes pre-start with zero telemetry). START_WATCHDOG_MS after mount —
  // or after an agenda pick latched agendaEngaged — with the session still
  // not started: un-latch a stuck agenda pick so the orb is a start button
  // again, and always leave a start_watchdog debug event. The idle variant
  // logs once per session (a student reading the pre-start screen is
  // legitimate); the restore variant fires whenever a pick strands the UI.
  useEffect(() => {
    if (started) return;
    const t = setTimeout(() => {
      const action = resolveStartWatchdog({ started: false, agendaEngaged });
      if (action === 'restore-start') {
        onDebugEvent?.('start_watchdog', 'agenda pick stuck pre-start — restoring the start orb');
        setAgendaEngaged(false);
      } else if (action === 'log-idle' && !startWatchdogIdleLoggedRef.current) {
        startWatchdogIdleLoggedRef.current = true;
        onDebugEvent?.('start_watchdog', `pre-start idle ${Math.round(START_WATCHDOG_MS / 1000)}s — session not started`);
      }
    }, START_WATCHDOG_MS);
    return () => clearTimeout(t);
  }, [started, agendaEngaged, onDebugEvent]);
  const liveCaption = lastTutorEntry?.text?.replace(/\*{1,2}([^*]+)\*{1,2}/g, '$1') || undefined;
  // Caption word-sync: stable poll getter for the CaptionTicker. Reads the
  // engine handle imperatively — no React state churn at poll frequency.
  const getSpokenCaption = useCallback((): SpokenCaption | null => {
    return realtimeHandleRef.current?.getSpokenCaption?.() ?? null;
  }, [realtimeHandleRef]);
  // Dock caption (2026-07-14 one-line bar): the tutor's live sentence sits
  // INSIDE the voice dock, replacing VTR's state-text block. Tap → transcript
  // drawer, via the window event bridge (the drawer state lives in
  // SessionStage, two composition levels down from the VTR element).
  // CaptionTicker is mount-gated on liveCaption — load-bearing for its poll
  // probe (must not mount before VTR's handle-population effect has run).
  // With no caption yet, the slot doubles as the mic-state line (R1: the old
  // status row under the textbox is gone); once a caption exists, muted state
  // shows as a small MUTED chip beside it.
  // Round-5 feedback: the state cues ("Hearing you…", "Thinking…") must stay
  // visible even when a caption exists — they're how the student knows the
  // tutor isn't stuck. Transient perception/composition states REPLACE the
  // caption for their duration; while the tutor speaks, a SPEAKING chip +
  // waveform ride alongside the caption; muted keeps the MUTED chip.
  const statusOverride =
    listeningHint === 'didnt-catch' ? { text: 'Didn’t catch that — mind repeating?', cls: 'text-amber-600' }
    : voiceState === 'hearing' ? { text: 'Hearing you…', cls: 'text-blue-600' }
    : voiceState === 'processing' ? { text: 'Got that — one sec…', cls: 'text-amber-600' }
    : voiceState === 'thinking' ? { text: 'Thinking…', cls: 'text-slate-400' }
    // R34 T4: Manual mic mode has a buffered, unsent turn — same override
    // idiom as hearing/processing/thinking above (replaces the caption
    // rather than riding alongside it as a chip, like muted does) since
    // it's the actionable state the student needs to see until they tap ✓.
    : voiceState === 'manual-held' ? { text: 'Held — tap ✓ to send', cls: 'text-blue-600' }
    : null;
  // 2026-07-26 pre-start redesign: pre-start now reads "or start here — talk
  // or type", because the ORB is the primary start control and this line's
  // job is to tell a student who can't or won't speak that typing works too.
  const dockStatus = {
    text: preStartDockCaption({ started, muted: voiceState === 'muted' }),
    cls: voiceState === 'muted' ? 'text-slate-500' : started ? 'text-slate-400' : 'text-slate-500',
  };
  // Embed option `voiceMute`: silence the tutor's voice and read instead.
  const voiceMuteBtn = voiceMuteControl && started ? (
    <button
      type="button"
      onClick={() => {
        const next = !tutorVoiceMuted;
        setTutorVoiceMuted(next);
        realtimeHandleRef.current?.setTutorVoiceMuted?.(next);
      }}
      aria-pressed={tutorVoiceMuted}
      aria-label={tutorVoiceMuted ? S.tutorVoiceOn : S.muteTutorVoice}
      title={tutorVoiceMuted ? S.tutorVoiceOffTitle : S.muteTutorVoice}
      className={`grid h-8 w-8 shrink-0 place-items-center rounded-full transition-colors ${
        tutorVoiceMuted ? 'bg-red-50 text-red-500 hover:bg-red-100' : 'text-slate-500 hover:bg-slate-100'
      }`}
    >
      {tutorVoiceMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
    </button>
  ) : null;
  // Embed option `videoControl` (partner spec v1.2 §3.5): play/pause for the
  // HOST's video. Shows the host's last reported state; the click only asks —
  // the host's own `video_state` reply is what changes it.
  const videoBtn = videoControl ? (
    <button
      type="button"
      onClick={videoControl.onToggle}
      aria-label={videoControl.state === 'playing' ? 'Pause the video' : 'Play the video'}
      title={videoControl.state === 'playing' ? 'Pause the video' : 'Play the video'}
      className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-slate-200 text-slate-600 transition-colors hover:bg-slate-100"
    >
      {videoControl.state === 'playing' ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
    </button>
  ) : null;
  const dockCaptionEl = sessionMode === 'text' ? null : standby && started ? (
    // Standing by (partner spec v1.2 §1): the tutor is silent and not
    // listening while the video plays. Wraps instead of truncating — a
    // narrow side panel must show the whole line.
    <div className="w-full min-w-0 flex items-center gap-2">
      <span className="block min-w-0 flex-1 text-xs font-medium leading-snug text-slate-600">{STANDBY_LINE}</span>
      {voiceMuteBtn}
    </div>
  ) : statusOverride ? (
    <span className={`block truncate text-xs font-medium ${statusOverride.cls}`}>{statusOverride.text}</span>
  ) : liveCaption ? (
    // R42 (2026-08-10): click target shrunk to the caption text itself —
    // the old button wrapped the ENTIRE dock row (chips + meter included),
    // so any tap near the mic meter or state chip also opened the
    // transcript, which read as an accidental/unintended open.
    <div className="w-full min-w-0 flex items-center gap-2">
      {voiceState === 'muted' && (
        <span className="shrink-0 rounded bg-red-50 px-1 py-0.5 text-[10px] font-bold text-red-500">MUTED</span>
      )}
      {voiceState === 'speaking' && (
        <span className="shrink-0 rounded bg-emerald-50 px-1 py-0.5 text-[10px] font-bold text-emerald-600">SPEAKING</span>
      )}
      <button
        type="button"
        title="Open transcript"
        // Round-15 Issue 9 (2026-07-16): pass the last tutor entry's id so
        // TranscriptView scrolls to (and flashes) the message the caption is
        // showing — the listener early-returns without an entryId, leaving
        // the scroll wherever it last was. Same event shape as the Q-pill
        // below. R42: detail.source='caption' attributes the transcript_drawer
        // debug event fired by SessionStage's window-event listener.
        onClick={() => window.dispatchEvent(
          new CustomEvent('evelyn:open-transcript', { detail: { entryId: lastTutorEntry?.id, source: 'caption' } }),
        )}
        className="min-w-0 flex-1 text-left"
      >
        <CaptionTicker text={liveCaption} getSpoken={TUTOR_CAPTION_SYNC ? getSpokenCaption : undefined} />
      </button>
      {voiceState === 'speaking' && <MicMeter level={0} speaking />}
      {voiceMuteBtn}
    </div>
  ) : voiceMuteBtn ? (
    <div className="w-full min-w-0 flex items-center gap-2">
      <span className={`block min-w-0 flex-1 truncate text-xs font-medium ${dockStatus.cls}`}>{dockStatus.text}</span>
      {voiceMuteBtn}
    </div>
  ) : (
    <span className={`block truncate text-xs font-medium ${dockStatus.cls}`}>{dockStatus.text}</span>
  );

  // --- Q pin v2 (2026-07-15 round-4): pin the gist of the tutor's question.
  //     LLM-FIRST: the gist is fetched as soon as the turn TEXT is final
  //     (audio still playing — Haiku returns in ~200ms, long before the
  //     question sentence is reached), so the mid-cut ellipsis fallback that
  //     round-4 flagged never flashes. The complete last-"?"-sentence is the
  //     fallback ONLY when the API call fails. Reveal timing: the pin appears
  //     when the question sentence starts being SPOKEN (caption-sync poll
  //     matches its opening words) — or at audio end as the backstop —
  //     persists through the student's turn, and disappears when the next
  //     turn starts composing.
  const [questionPin, setQuestionPin] = useState<{ turnId: string; gist: string } | null>(null);
  const [pinShownForTurn, setPinShownForTurn] = useState<string | null>(null);
  const pinFetchedTurnRef = useRef<string | null>(null);
  // Host video: counts delivered moment banners. A pin fetch started before
  // a moment arrived belongs to a question the moment has superseded.
  const momentBannerSeqRef = useRef(0);
  // R47 Task 3c: a Q-pin is scoped to the segment it was asked in — R38's
  // persist-until-replaced semantics has no staleness bound across a
  // segment ADVANCE, so a question pinned against an earlier problem could
  // still be showing several turns later at a later segment (live: session
  // portal-1349716e, ~22:37 — "Ready for one with a billionaire in the
  // mix?" stuck at Recap). Clear on any change of the lesson cursor's
  // segment id (the same signal the rail uses — set via onLessonPlanProgress
  // for both a normal advance AND the to:'free' cursor release, see
  // shouldClearQpinOnSegmentChange's doc for the "clear on any change,
  // including to-free" call). Tracked with a ref (not state) purely to
  // compare against the PREVIOUS id without re-running on every render;
  // the guard also keeps mount (prev === next, both '') a no-op.
  const prevQpinSegmentIdRef = useRef(lessonProgress.currentSegmentId);
  useEffect(() => {
    const prev = prevQpinSegmentIdRef.current;
    const next = lessonProgress.currentSegmentId;
    prevQpinSegmentIdRef.current = next;
    if (shouldClearQpinOnSegmentChange(prev, next)) setQuestionPin(null);
  }, [lessonProgress.currentSegmentId]);
  // R50 T5 — segment-length telemetry, the shared root of two live defects.
  //
  // portal-14bbe45a held ONE segment from t=213 to t=1152.9 (940s, 6+
  // questions) and portal-1f44f0eb ran its opening segment to t=621.8 — and
  // inside that one, after resolving "which floor is closest to the lobby"
  // and correcting a false denial about it, the tutor moved to a different
  // problem and then RE-POSED the resolved one (t=474.9), narrating "that
  // closes out our try-yourself" though the cursor had never moved.
  //
  // Both the Q-pin bound (R47) and the problem-card tracking key off segment
  // ADVANCE, so both degrade together whenever the brain stays put. This
  // measures how often that happens before anything is changed about it —
  // the R48/R49b detectors were shipped without that step and produced zero
  // signal for ten days, which reads identically to "no problem".
  /** Substantive tutor turns inside one segment before it is called overlong.
   *  Live reference points: portal-14bbe45a ran 6+ questions in one segment,
   *  portal-1f44f0eb re-posed a resolved problem in its opening segment. */
  const OVERLONG_SEGMENT_TURNS = 6;
  const overlongSegmentRef = useRef<{ segId: string; baseline: number; fired: boolean } | null>(null);
  useEffect(() => {
    const segId = lessonProgress.currentSegmentId ?? '';
    const tutorTurns = transcript.filter((t) => t.role === 'tutor' && !t.historyOnly).length;
    const st = overlongSegmentRef.current;
    if (!st || st.segId !== segId) {
      // Baseline at segment entry, so the count is turns-WITHIN-segment and
      // not turns-so-far — the whole point is the length of ONE segment.
      overlongSegmentRef.current = { segId, baseline: tutorTurns, fired: false };
      return;
    }
    if (st.fired) return;
    // Task 7w (OVERLONG_QUIET): where the v2 part clock governs the part, its own lines pace it; no warning beside them.
    if (v2OverlongQuiet(brainVersion === 'v2', { mode: sessionMode === 'text' ? 'text' : 'voice', plan: lessonProgress.plan ?? undefined, timeBoxMinutes: sessionMaxMinutes ?? undefined })) return;
    const within = tutorTurns - st.baseline;
    if (within >= OVERLONG_SEGMENT_TURNS) {
      st.fired = true;   // once per segment, never a per-turn stream
      onDebugEvent?.(
        'segment_overlong',
        `segment "${segId || '(none)'}" has run ${within} substantive tutor turns without advancing`,
      );
    }
  }, [transcript, lessonProgress.currentSegmentId, lessonProgress.plan, brainVersion, sessionMode, sessionMaxMinutes, onDebugEvent]);

  // R50 T2: turn-distance staleness bound. R38 made the pin survive later
  // tutor turns (an idle nudge must not kill a live question) and R47 bounded
  // it to the SEGMENT — but neither bounds it INSIDE one long segment, and
  // that is where it failed live: portal-14bbe45a held one segment for 940s
  // across six questions while the pin stayed on the first of them.
  //
  // This is deliberately a belt to R47's braces. It does not need to know WHY
  // a replacement was missed — a pin more than QPIN_MAX_TUTOR_TURNS_BEHIND
  // substantive tutor turns behind is stale by construction. Only substantive
  // turns count, which is what keeps R38's guarantee intact.
  useEffect(() => {
    if (!TUTOR_QUESTION_PIN || !questionPin) return;
    if (!isQpinStaleByTurns(transcript, questionPin.turnId)) return;
    onDebugEvent?.(
      'qpin_stale_cleared',
      `>${QPIN_MAX_TUTOR_TURNS_BEHIND} tutor turns behind — "${questionPin.gist.slice(0, 60)}"`,
    );
    setQuestionPin(null);
  }, [transcript, questionPin, onDebugEvent]);

  // R55: clear the pin when the question has been ANSWERED.
  //
  // R47 bounded the pin to its SEGMENT and R50 to a turn distance; neither
  // asks the question that actually matters. Live (portal-8a9685e1): a pin
  // answered at t=50.5 and affirmed at t=62.4 stayed up until t=150.0, and a
  // second one answered at t=1430.3 stayed up until t=1602.7 — 87s and 167s
  // showing a question the student had already settled.
  //
  // Praveen's constraint is encoded by construction, not by a special case: a
  // pin may live across MANY turns, because a re-explanation after a wrong
  // answer means the same question is still open. Turn count is not the
  // signal; "has it been answered?" is. So we require an answer-shaped student
  // turn AND an affirming tutor turn, and keep the pin on any correction,
  // hint, re-explanation, or student question.
  //
  // REFUSALS ARE EMITTED, ONCE PER (pin, reason), so the skip ratio is
  // readable. A guard whose refusals are unobservable cannot be tuned, only
  // guessed at. Deduped rather than streamed because this effect runs on every
  // transcript change and `debugEvents` is an embedded array under a 16MB
  // per-document ceiling.
  const qpinAnswerRefusalRef = useRef<string>('');
  useEffect(() => {
    if (!TUTOR_QUESTION_PIN || !TUTOR_QPIN_CLEAR_ON_ANSWER || !questionPin) return;
    // Task 7z (UNHEARD_ASK_OWED): v2 only, words said over the pinned ask they did not hear do not clear it.
    const decision = shouldClearQpinOnAnswer(transcript, questionPin.turnId, { movedOnClears: sessionMode === 'text', ...(TUTOR_V2_UNHEARD_ASK_OWED && brainVersion === 'v2' ? { unheardGist: questionPin.gist } : {}) });
    if (!decision.clear) {
      const key = `${questionPin.turnId}:${decision.reason}`;
      if (qpinAnswerRefusalRef.current !== key) {
        qpinAnswerRefusalRef.current = key;
        onDebugEvent?.(
          'qpin_answer_clear_refused',
          `${decision.reason}${decision.coverCategory ? ` (${decision.coverCategory})` : ''} — "${questionPin.gist.slice(0, 60)}"`,
        );
      }
      return;
    }
    onDebugEvent?.(
      'qpin_cleared_answered',
      `${decision.reason === 'moved-on' ? 'answered, and the reply asked nothing more' : 'answered and affirmed'} — "${questionPin.gist.slice(0, 60)}"`,
    );
    setQuestionPin(null);
  }, [transcript, questionPin, onDebugEvent, sessionMode, brainVersion]);

  // R47 Task 3c (review fix): live mirror of the segment id, kept in sync
  // every time it changes — separate from prevQpinSegmentIdRef above
  // (which holds a PREVIOUS-value-for-diffing semantic the clear effect
  // owns). The gist-fetch effect below dispatches a network call and only
  // applies its result in .then/.catch, ~200ms later. When the SAME turn
  // that asks the pinned question also advances the segment
  // (ask-then-advance), the clear effect fires synchronously and empties
  // questionPin — but the in-flight fetch's callback would otherwise
  // resurrect it unconditionally once it resolves, reopening the stale-pin
  // bug this task exists to fix. Mirrors the onLessonPlanProgressRef
  // prop-mirror idiom used in VoiceTutorRealtime.tsx for the same
  // "read the live value from inside an async callback" need.
  const currentSegmentIdLiveRef = useRef(lessonProgress.currentSegmentId);
  useEffect(() => {
    currentSegmentIdLiveRef.current = lessonProgress.currentSegmentId;
  }, [lessonProgress.currentSegmentId]);
  // Round-28b: BOTH voice engines failed a sentence (Cartesia retries +
  // voice-matched ElevenLabs fallback) — show the unspoken text as a
  // transient captions pin at the board bottom. Cleared when the tutor's
  // audio actually resumes (voiceState → speaking) or after 30s.
  const [voiceHiccup, setVoiceHiccup] = useState<string | null>(null);
  const voiceHiccupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleVoiceHiccup = useCallback((text: string) => {
    setVoiceHiccup(text);
    if (voiceHiccupTimerRef.current) clearTimeout(voiceHiccupTimerRef.current);
    voiceHiccupTimerRef.current = setTimeout(() => setVoiceHiccup(null), 30_000);
  }, []);
  useEffect(() => {
    if (voiceState === 'speaking' && voiceHiccup) {
      // Audio is flowing again — the pin has served its purpose.
      if (voiceHiccupTimerRef.current) clearTimeout(voiceHiccupTimerRef.current);
      setVoiceHiccup(null);
    }
  }, [voiceState, voiceHiccup]);
  // Task 15: homework action pin — set once when a homework assignment is
  // finalized this session with a locator (see `onHomeworkAssigned` on the
  // VTR element below). Unlike the Q-pin/hiccup-pin above, this does NOT
  // clear on segment or transcript changes — it stays on the board until
  // the student dismisses it or the session ends.
  const [homeworkPin, setHomeworkPin] = useState<string | null>(null);
  // Homework mode (GreenApple round 2): current problem / total, reported by
  // VoiceTutorRealtime's onHomeworkProgress. Stays null for non-homework
  // plans (the callback never fires for them).
  const [homeworkProgress, setHomeworkProgress] = useState<{ current: number; total: number; text?: string; solved?: number } | null>(null);
  // Which lesson-plan id's fetch has settled (loaded or failed). While the
  // selected plan is still loading, a homework session shows "Getting your
  // first problem ready…"; once it settles with no homework plan (fetch
  // failure, or academy's freestyle fallback with no plan at all) the
  // stage falls back to the ordinary "Type your question" copy instead of
  // spinning forever.
  const [settledPlanId, setSettledPlanId] = useState<string | null>(null);
  // Streaming entries update text sentence-by-sentence; only fetch once the
  // turn is finalized so the gist sees the whole turn. Finalization is the
  // `streaming` flag flipping false — the entry KEEPS its `tutor-streaming-*`
  // id on purpose (see TranscriptEntry.streaming doc), which is why an
  // id-prefix check here silently killed every pin (round-5 regression).
  const lastTutorFinal = lastTutorEntry && !lastTutorEntry.streaming ? lastTutorEntry : null;

  useEffect(() => {
    if (!TUTOR_QUESTION_PIN) return;
    const entry = lastTutorFinal;
    if (!entry || !entry.text) return;
    // GDI run 3 (2026-10-29): a language lesson asks in the imperative
    // ("Next, tell me one thing… starting with "I have…""). The same
    // predicate as the sentence board; the ask sentence is pinned verbatim
    // when the turn has no question or the gist model returns nothing.
    const languageSession = sessionAllowsNonLatin(tutorLanguages) || subject === 'languages';
    const askFallback = (why: string): boolean => {
      if (!languageSession) return false;
      const ask = lastAskSentence(entry.text);
      if (!ask) return false;
      setQuestionPin({ turnId: entry.id, gist: ask });
      onDebugEvent?.('qpin_set_ask', `${why}: "${ask.slice(0, 60)}"`);
      return true;
    };
    // Tutor brain v2: the pin belongs to the tutor's latest reply. A new reply retires the old pin at once
    // (it stayed up after "let's move on", embed-1794336536781), and every reply is sent for a gist, since
    // v2 often asks through an instruction with no "?".
    const v2Pin = brainVersion === 'v2';
    if (v2Pin && pinFetchedTurnRef.current !== entry.id) setQuestionPin((prev) => (prev && prev.turnId !== entry.id ? null : prev));
    if (v2Pin && entry.askOnBoard) { pinFetchedTurnRef.current = entry.id; return; }
    if (!entry.text.includes('?') && !v2Pin) {
      if (!languageSession || pinFetchedTurnRef.current === entry.id) return;
      if (askFallback('no question')) pinFetchedTurnRef.current = entry.id;
      return;
    }
    if (pinFetchedTurnRef.current === entry.id) return;
    pinFetchedTurnRef.current = entry.id;
    // GDI run 4 (2026-10-29): a new turn that asks something replaces the
    // previous pin NOW (language sessions) — the gist below lands ~200 ms
    // later, and when it dropped, the old pin lingered until the stale sweep.
    if (languageSession && pinReplacedByTurn(questionPin?.turnId, entry.id, languagePinCandidate(entry.text))) {
      onDebugEvent?.('qpin_replaced', `new ask in turn ${entry.id} — "${(questionPin?.gist ?? '').slice(0, 60)}"`);
      setQuestionPin((prev) => (prev && prev.turnId !== entry.id ? null : prev));
    }
    // Language sessions: the gist came back empty but the turn ends with a
    // question — pin that question verbatim (live: "Now, can you tell me one
    // more thing you sold, or a customer you helped?" was dropped).
    const verbatimFallback = (): boolean => {
      if (!languageSession) return false;
      const q = repairFragmentGist(verbatimQuestionPin(entry.text), entry.text, questionPin?.gist);
      if (!q) return false;
      setQuestionPin({ turnId: entry.id, gist: q });
      onDebugEvent?.('qpin_set_verbatim', `"${q.slice(0, 60)}"`);
      return true;
    };
    // R47 Task 3c (review fix): capture the segment this turn belongs to
    // BEFORE the async call. If the lesson cursor has moved on by the time
    // the fetch resolves, the turn's question is no longer scoped to the
    // student's current segment — resurrecting it would reopen the
    // ask-then-advance bug class (see currentSegmentIdLiveRef doc above).
    const segIdAtFetch = currentSegmentIdLiveRef.current;
    const momentSeqAtFetch = momentBannerSeqRef.current;
    void fetch('/api/tutor/question-gist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ turnText: entry.text, ...(v2Pin ? { anyAsk: true } : {}) }),
    })
      // Task Y2: the route now returns non-200 for an internal failure
      // (Anthropic 5xx/timeout/parse) and 200 for every model verdict,
      // including deliberate NONE. Rejecting here on !r.ok is what makes
      // the .catch() fallback below an ERROR-only path — a deliberate
      // NONE resolves gist to '' in the .then branch and pins nothing,
      // without ever touching lastQuestionSentence.
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`gist ${r.status}`))))
      .then((d) => {
        // Strip markdown emphasis the Haiku producer sometimes emits
        // (Task X8: "*in order to*" showed as literal asterisks — the pin
        // renders through InlineMathText, which only special-cases $...$
        // math, not *emphasis*).
        // Task 33 fix round 2 (R10-2): a "The question is:" lead is never the gist.
        // Task 34 §C: a tag / continuation fragment ("and then what?") is never the gist.
        // Final review M-4: the repair is language-session only.
        const rawGist = typeof d?.gist === 'string' ? stripMarkdownEmphasis(d.gist.trim()) : '';
        const gist = languageSession ? (repairFragmentGist(stripQuestionLead(rawGist, entry.text), entry.text, questionPin?.gist) ?? '') : rawGist;
        // gist === '' means the model judged the turn's "?" conversational
        // plumbing (a repeat-request / mishear) — deliberately NO pin then.
        // R47 Task 3c (review fix): segment moved on since this fetch
        // started — the clear effect already emptied questionPin for the
        // OLD segment; do not resurrect it for a question that no longer
        // matches the student's current problem context.
        if (currentSegmentIdLiveRef.current !== segIdAtFetch) {
          // R50 T2: this drop was previously silent. The Q-pin path emitted
          // NO debug events at all, which is why a live stale pin could not
          // be root-caused from the stored session — every branch is now
          // visible in triage.
          onDebugEvent?.('qpin_drop', `segment moved during fetch (${segIdAtFetch} -> ${currentSegmentIdLiveRef.current})`);
          return;
        }
        if (momentBannerSeqRef.current !== momentSeqAtFetch) {
          onDebugEvent?.('qpin_drop', 'a host moment arrived during fetch');
          return;
        }
        // Task 30 fix round 1 S9: a gist not grounded in the turn (an invented
        // example answer) is replaced by the turn's verbatim ask sentence.
        if (gist && TUTOR_QPIN_GIST_GROUNDED && !gistGrounded(gist, entry.text)) {
          const verbatimRaw = verbatimQuestionPin(entry.text) ?? lastAskSentence(entry.text) ?? lastQuestionSentence(entry.text);
          const verbatim = verbatimRaw && languageSession ? stripQuestionLead(verbatimRaw, entry.text) : verbatimRaw;
          onDebugEvent?.('qpin_gist_ungrounded', `"${gist.slice(0, 60)}"${verbatim ? ` → "${verbatim.slice(0, 60)}"` : ' → dropped'}`);
          if (verbatim) setQuestionPin({ turnId: entry.id, gist: verbatim });
        } else if (gist) {
          setQuestionPin({ turnId: entry.id, gist });
          onDebugEvent?.('qpin_set', `"${gist.slice(0, 60)}"`);
        } else if (!askFallback('gist empty') && !verbatimFallback()) {
          onDebugEvent?.('qpin_drop', 'gist empty (model judged the "?" conversational)');
        }
      })
      .catch(() => {
        if (currentSegmentIdLiveRef.current !== segIdAtFetch) {
          onDebugEvent?.('qpin_drop', 'segment moved during fetch (error path)');
          return;
        }
        if (momentBannerSeqRef.current !== momentSeqAtFetch) {
          onDebugEvent?.('qpin_drop', 'a host moment arrived during fetch (error path)');
          return;
        }
        const fallbackRaw = lastQuestionSentence(entry.text);
        const fallback = fallbackRaw && languageSession ? repairFragmentGist(stripQuestionLead(fallbackRaw, entry.text), entry.text, questionPin?.gist) : fallbackRaw;
        if (fallback) {
          setQuestionPin({ turnId: entry.id, gist: fallback });
          onDebugEvent?.('qpin_set', `fallback: "${fallback.slice(0, 60)}"`);
        } else if (!askFallback('gist failed')) {
          onDebugEvent?.('qpin_drop', 'gist request failed and no fallback sentence');
        }
      });
  }, [lastTutorFinal]);

  // Reveal: poll the caption-sync audio-locked reveal while this turn is
  // speaking; when the question sentence's opening words have been spoken,
  // show the pin. In EVERY other voice state, mark it shown immediately —
  // round-6 found a hole where a gist landing after speech ended but during
  // 'thinking'/'hearing' (fast student answers) never got marked and the
  // pin silently skipped a turn. Marking is separate from display: the
  // render gate below still hides it once the turn goes stale or the next
  // turn is composing.
  useEffect(() => {
    if (!questionPin || pinShownForTurn === questionPin.turnId) return;
    if (voiceState !== 'speaking') { setPinShownForTurn(questionPin.turnId); return; }
    // R38: the staleness guard below (pin's turn must still be
    // lastTutorFinal) only matters for the speaking-probe path — it reads
    // lastTutorFinal.text to build the spoken-caption probe, which is
    // meaningless once a newer turn is the one actually speaking. Under the
    // persist-until-replaced semantics, a pin whose owning turn was
    // superseded (idle nudge, board-only turn) while NOT speaking is marked
    // shown by the branch above and never reaches this guard; it only fires
    // while the (now different) latest turn is mid-speech.
    if (questionPin.turnId !== lastTutorFinal?.id) return;
    // An imperative-ask pin (qpin_set_ask) probes its own sentence, not an
    // earlier conversational "?" of the same turn.
    const q = lastAskSentence(lastTutorFinal.text) === questionPin.gist
      ? questionPin.gist
      : (lastQuestionSentence(lastTutorFinal.text) ?? questionPin.gist);
    const probe = normalizeSpoken(q).slice(0, 16);
    if (!probe) return;
    const id = setInterval(() => {
      const c = getSpokenCaption();
      if (c?.live && normalizeSpoken(c.text).includes(probe)) {
        setPinShownForTurn(questionPin.turnId);
      }
    }, 300);
    return () => clearInterval(id);
  }, [questionPin, pinShownForTurn, voiceState, lastTutorFinal, getSpokenCaption]);

  // Task Y2 (2026-07-16): the marking effect above already encodes
  // reveal-safety (probe-matched while speaking, or marked-shown
  // immediately in any non-speaking state, including 'thinking') — a
  // second, narrower `voiceState !== 'thinking'` gate here silently
  // dropped gists that finished marking-shown but landed/settled during
  // the NEXT turn's 'thinking' (student answered fast).
  // R38: no lastTutorEntry staleness clause — the pin persists across
  // non-question tutor turns (idle nudge, board-only) and is retired only
  // by ✕ or by the gist effect pinning the NEXT question.
  // R23: the pin can obstruct the board — dismissable via ✕. The root is a
  // div[role=button] (not <button>) because the ✕ inside must be a real
  // button and nested buttons are invalid HTML. Dismiss = setQuestionPin(null)
  // only: pinFetchedTurnRef already blocks a same-turn re-fetch, so the pin
  // cannot re-appear until the next finalized turn.
  // Host video (partner spec v1.2): the banner of the moment the tutor just
  // stepped in on — the host's own title, so the student sees why the tutor
  // opened. It sits in the question pin's place until the tutor's own
  // question is pinned, the tutor hands back to the video, or ✕.
  // A moment supersedes the question pinned before it (live 10-15: the
  // opener's question was still pinned when the first moment came, and as
  // the pin outranks the banner, no banner was ever seen).
  const [momentBannerState, setMomentBannerState] = useState<{ id: number; label: string; title: string } | null>(null);
  const handleMomentBanner = useCallback((b: { label: string; title: string } | null) => {
    momentBannerSeqRef.current += 1;
    setMomentBannerState(b ? { id: momentBannerSeqRef.current, ...b } : null);
    if (b) {
      setQuestionPin(null);
      onDebugEvent?.('moment_banner', `${b.label}: "${b.title.slice(0, 60)}"`);
    } else {
      onDebugEvent?.('moment_banner', 'none (moment has no title)');
    }
  }, [onDebugEvent]);
  useEffect(() => {
    if (standby) setMomentBannerState(null);
  }, [standby]);

  const questionPinEl =
    TUTOR_QUESTION_PIN && questionPin && pinShownForTurn === questionPin.turnId ? (
      <div
        role="button"
        // R42 (2026-08-10): tabIndex + the Enter/Space key handler removed —
        // this pin sat over the board and a stray focus + keypress (tab
        // order, a scanner, etc.) opened the transcript with no visible
        // action to explain why. Click stays the only way in.
        onClick={() => window.dispatchEvent(new CustomEvent('evelyn:open-transcript', { detail: { entryId: questionPin.turnId, source: 'qpin' } }))}
        title={S.questionPinTitle}
        className="ss-cap w-full flex items-center gap-2 rounded-xl bg-amber-50/95 border border-amber-200 shadow-md px-3 py-1.5 text-left cursor-pointer"
      >
        <span className="shrink-0 grid place-items-center w-5 h-5 rounded-md bg-amber-400 text-white text-[10px] font-bold">Q</span>
        <span className="min-w-0 text-sm font-medium leading-snug text-amber-900"><InlineMathText text={questionPin.gist} forceMath /></span>
        <button
          type="button"
          aria-label={S.dismissQuestionPin}
          onClick={(e) => {
            e.stopPropagation();
            setQuestionPin(null);
          }}
          className="shrink-0 grid place-items-center w-5 h-5 rounded-md text-amber-700/70 hover:bg-amber-100 hover:text-amber-900"
        >
          ✕
        </button>
      </div>
    ) : undefined;

  // The tutor's own question replaces the moment banner for good.
  useEffect(() => {
    if (questionPinEl && momentBannerState) setMomentBannerState(null);
  }, [questionPinEl, momentBannerState]);
  const momentBannerEl = momentBannerState ? (
    <div className="ss-cap w-full flex items-center gap-2 rounded-xl bg-violet-50/95 border border-violet-200 shadow-md px-3 py-1.5 text-left">
      <span className="shrink-0 rounded-md bg-violet-500 text-white text-[10px] font-bold px-1.5 py-0.5 whitespace-nowrap">{momentBannerState.label}</span>
      <span className="min-w-0 text-sm font-medium leading-snug text-violet-950 line-clamp-2">{momentBannerState.title}</span>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={(e) => {
          e.stopPropagation();
          setMomentBannerState(null);
        }}
        className="shrink-0 grid place-items-center w-5 h-5 rounded-md text-violet-700/70 hover:bg-violet-100 hover:text-violet-900"
      >
        ✕
      </button>
    </div>
  ) : undefined;

  // Round-28b: voice-hiccup captions pin — board-bottom sibling of the
  // Q-pin, shown only when a sentence could not be spoken by EITHER voice
  // engine. Renders the unspoken text (math via KaTeX) under a short
  // "shifting to captions" chip.
  const hiccupPinEl = voiceHiccup ? (
    <div className="ss-cap w-full flex items-start gap-2 rounded-xl bg-slate-50/95 border border-slate-300 shadow-md px-3 py-1.5">
      <span className="shrink-0 mt-0.5 rounded-md bg-slate-500 text-white text-[10px] font-bold px-1.5 py-0.5 whitespace-nowrap">Voice hiccup — captions</span>
      <span className="min-w-0 text-sm font-medium leading-snug text-slate-800"><InlineMathText text={voiceHiccup} /></span>
      <button
        type="button"
        aria-label="Dismiss captions pin"
        onClick={() => setVoiceHiccup(null)}
        className="shrink-0 grid place-items-center w-5 h-5 rounded-md text-slate-500 hover:bg-slate-200 hover:text-slate-800"
      >
        ✕
      </button>
    </div>
  ) : undefined;

  // Task 15: homework action pin — board-bottom sibling of the Q-pin, shown
  // once a homework assignment is finalized this session with a locator.
  const actionPinEl = homeworkPin ? (
    <div className="ss-cap w-full flex items-center gap-2 rounded-xl bg-emerald-50/95 border border-emerald-200 shadow-md px-3 py-1.5" data-testid="action-pin">
      <span className="shrink-0 grid place-items-center w-5 h-5 rounded-md bg-emerald-500 text-white text-[10px] font-bold">H</span>
      <span className="min-w-0 text-sm font-medium leading-snug text-emerald-900">{homeworkPin}</span>
      <button
        type="button"
        aria-label="Dismiss homework pin"
        onClick={() => setHomeworkPin(null)}
        className="shrink-0 grid place-items-center w-5 h-5 rounded-md text-emerald-700/70 hover:bg-emerald-100 hover:text-emerald-900"
      >
        ✕
      </button>
    </div>
  ) : undefined;

  // R1: End/Pause in the header. MUST run VTR's full teardown (handleRef
  // endSession = TTS hard-stop + recording finalize + final profile commit)
  // — calling onEndSession directly would skip the final transcript commit.
  // First press arms (3s), second confirms. `intent` is 'finish' only from
  // the small-screen Finish button (embed option `mobileFinish`) — it takes
  // the SAME path as the ⋯ menu's "Finish lesson": stash the intent, run
  // VTR's full endSession() teardown; handleEndSession forwards the intent.
  const pressEndControl = (intent?: 'finish') => {
    if (!endArmed) {
      setEndArmed(true);
      if (endArmTimerRef.current) clearTimeout(endArmTimerRef.current);
      // 3s to confirm; disarm quietly if the student hesitates. Guards the
      // 2026-07-26 trial failure: one stray tap ended a 38s demo terminally.
      endArmTimerRef.current = setTimeout(() => setEndArmed(false), 3000);
      return;
    }
    if (endArmTimerRef.current) { clearTimeout(endArmTimerRef.current); endArmTimerRef.current = null; }
    setEndArmed(false);
    if (intent) endIntentRef.current = intent;
    const h = realtimeHandleRef.current;
    if (h?.endSession) h.endSession();
    else handleEndSession();
  };
  const endControlEl = (
    <EndControl
      armed={endArmed}
      mobileFinish={mobileFinishOn}
      onPress={pressEndControl}
    />
  );

  const voiceInputEl = (
    <>
      {voiceTrouble && (
        <div className="mb-1 px-3 py-1.5 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900 flex items-center gap-2"><span>⚠️</span><span>{voiceTrouble}</span></div>
      )}
      {mediaNotice && (
        <div
          role="status"
          aria-live="polite"
          data-testid="upload-notice"
          data-tone={mediaNotice.tone}
          className={`mb-1 px-3 py-1.5 rounded-md text-xs flex items-center gap-2 border ${mediaNotice.tone === 'error' ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-blue-50 border-blue-200 text-blue-900'}`}
        >
          {mediaNotice.tone === 'error'
            ? <span>⚠️</span>
            : <span className="inline-block h-3 w-3 shrink-0 rounded-full border-2 border-blue-300 border-t-blue-600 animate-spin" aria-hidden />}
          <span>{mediaNotice.text}</span>
        </div>
      )}
      {brainVersion === 'v2' && sessionMode !== 'text' && voiceEngine === 'claude-brain' ? (
        <TutorVoiceV2
          key={sessionId}
          recordSessionId={sessionId || undefined}
          onResumeAwaitingTapChange={setAwaitingResume}
          subject={subject}
          level={level}
          studentName={studentName || undefined}
          lessonPlanId={selectedLessonPlanId || undefined}
          embedToken={embedToken}
          standby={standby}
          teacher={v2Teacher}
          studentId={studentId || undefined}
          practiceLocator={practiceLocator}
          inFlow={inFlow}
          sessionId={sessionId || undefined}
          resumeState={resumeState ?? undefined}
          background={v2StudentBackground}
          onLessonPlanProgress={(p) => { setLessonProgress(p); onLessonProgressChange?.(p); }}
          onCompletedSegmentsChange={(ids) => { setCompletedSegmentIds([...ids]); onCompletedSegmentsChange?.([...ids]); }}
          onMilestone={onMilestone}
          topic={topic || undefined}
          trial={isTrial || openScope || undefined}
          levelCheck={levelCheck}
          pronunciation={pronunciation}
          sessionMaxMinutes={sessionMaxMinutes}
          sessionWrapMinutes={sessionWrapMinutes}
          sessionStopCeilingMinutes={sessionStopCeilingMinutes}
          lessonCloseAutoEnd={lessonCloseAutoEnd}
          composerSlot={videoBtn}
          handleRef={realtimeHandleRef}
          voice={voice}
          ttsProvider={ttsProvider}
          cartesiaVoiceId={cartesiaVoiceId}
          cartesiaVoiceSpeed={cartesiaVoiceSpeed}
          speechRate={speechRate ?? speechRateForLevel(level)}
          tutorLanguages={tutorLanguages}
          switchLanguages={switchLanguages}
          onLanguageSwitch={onLanguageSwitch}
          thinkingCue={thinkingCue}
          onTranscriptUpdate={handleVoiceTranscriptUpdate}
          onWhiteboardCommand={handleVoiceWhiteboardCommand}
          onEndSession={handleEndSession}
          onLessonClosed={() => setQuestionPin(null)}
          onSessionStarted={() => setVoiceStartedAtMs((prev) => prev ?? Date.now())}
          onTutorBusy={handleTutorBusy}
          onVoiceStateChange={setLiveVoiceState}
          onStageNotice={setStageNotice}
          onBrainUsage={onBrainUsage}
          onDebugEvent={onDebugEvent}
          onError={(err) => setError(err.message)}
        />
      ) : brainVersion === 'v2' && sessionMode === 'text' ? (
        <TutorClientV2
          key={sessionId}
          subject={subject}
          level={level}
          studentName={studentName || undefined}
          lessonPlanId={selectedLessonPlanId || undefined}
          embedToken={embedToken}
          standby={standby}
          teacher={v2Teacher}
          studentId={studentId || undefined}
          practiceLocator={practiceLocator}
          inFlow={inFlow}
          sessionId={sessionId || undefined}
          resumeState={resumeState ?? undefined}
          background={v2StudentBackground}
          onLessonPlanProgress={(p) => { setLessonProgress(p); onLessonProgressChange?.(p); }}
          onCompletedSegmentsChange={(ids) => { setCompletedSegmentIds([...ids]); onCompletedSegmentsChange?.([...ids]); }}
          onMilestone={onMilestone}
          topic={topic || undefined}
          trial={isTrial || openScope || undefined}
          levelCheck={levelCheck}
          prewarm={prewarm}
          tutorLanguages={tutorLanguages}
          switchLanguages={switchLanguages}
          onLanguageSwitch={onLanguageSwitch}
          sessionMaxMinutes={sessionMaxMinutes}
          sessionWrapMinutes={sessionWrapMinutes}
          sessionStopCeilingMinutes={sessionStopCeilingMinutes}
          lessonCloseAutoEnd={lessonCloseAutoEnd}
          composerSlot={videoBtn}
          handleRef={realtimeHandleRef}
          onTranscriptUpdate={handleVoiceTranscriptUpdate}
          onWhiteboardCommand={handleVoiceWhiteboardCommand}
          onEndSession={handleEndSession}
          onLessonClosed={() => setQuestionPin(null)}
          onSessionStarted={() => setVoiceStartedAtMs((prev) => prev ?? Date.now())}
          onTutorBusy={handleTutorBusy}
          onBrainUsage={onBrainUsage}
          onDebugEvent={onDebugEvent}
          onHomeworkProblem={setHomeworkProblem}
          onHomeworkProgress={setHomeworkProgress}
          onError={(err) => setError(err.message)}
        />
      ) : (
      <VoiceTutorRealtime
        key={sessionId}
        subject={subject}
        topic={topic}
        level={level}
        studentName={studentName || undefined}
        hasOpenQuestion={questionPin != null}
        // Task 29 §J1: the lesson closed — the pin is no longer an open question.
        onLessonClosed={(source) => {
          onDebugEvent?.('qpin_cleared_closed', `${source}${questionPin ? ` — "${questionPin.gist.slice(0, 60)}"` : ' — no pin'}`);
          setQuestionPin(null);
        }}
        studentId={studentId}
        embedToken={embedToken}
        socialMemory={socialMemory}
        progressDigest={progressDigest}
        lastOpener={lastOpener}
        readinessNote={readinessNote}
        practiceLocator={practiceLocator}
        tutorOpens={tutorOpens}
        goalNote={goalNote}
        onOpenerRecord={onOpenerRecord}
        isTrial={isTrial}
        openScope={openScope}
        lessonContext={lessonContext}
        inFlow={inFlow}
        prewarm={prewarm}
        standby={standby}
        videoHost={videoHost}
        getLessonNow={getLessonNow}
        onStudentWake={onStudentWake}
        onResumeLesson={onResumeLesson}
        getOpeningNote={getOpeningNote}
        onMomentBanner={handleMomentBanner}
        composerSlot={videoBtn}
        onRelayReady={onRelayReady}
        targetKind={targetKind}
        checkpointStale={checkpointStale}
        teacherPersona={teacherPersona}
        sessionId={sessionId}
        sessionStartedAtMs={sessionStartedAtMs}
        sessionGoal={sessionGoal}
        mockReview={mockReview}
        lessonPlanId={selectedLessonPlanId || undefined}
        captionSlot={dockCaptionEl}
        hideEndButton
        voice={voice}
        onTranscriptUpdate={handleVoiceTranscriptUpdate}
        onWhiteboardCommand={handleVoiceWhiteboardCommand}
        onUsageUpdate={handleUsage}
        onBrainUsage={onBrainUsage}
        onDebugEvent={onDebugEvent}
        onHomeworkAssigned={(a) => {
          const t = homeworkPinText(a);
          if (TUTOR_ACTION_PIN && t) {
            setHomeworkPin(t);
            onDebugEvent?.('action_pin_set', t.slice(0, 80));
          }
        }}
        onError={(err) => setError(err.message)}
        onTranscriptionStatus={handleTranscriptionStatus}
        onEndSession={handleEndSession}
        onMilestone={onMilestone}
        onTrackInteraction={onTrackInteraction}
        handleRef={realtimeHandleRef}
        validateToolCalls={voiceEngine === 'realtime-validated'}
        claudeBrainMode={voiceEngine === 'claude-brain'}
        useRealtimeV2={voiceEngine === 'realtime-2'}
        ttsProvider={ttsProvider}
        sessionMode={sessionMode}
        silentSecondsPerWord={sessionMode === 'text' ? textModeSecondsPerWord(process.env.NEXT_PUBLIC_TUTOR_TEXT_MODE_SPW) : undefined}
        cartesiaVoiceId={cartesiaVoiceId}
        cartesiaVoiceSpeed={cartesiaVoiceSpeed}
        tutorLanguages={tutorLanguages}
        openerPrefetch={openerPrefetch}
        lessonCloseAutoEnd={lessonCloseAutoEnd}
        levelCheck={levelCheck}
        pronunciation={pronunciation}
        speechRate={speechRate}
        thinkingCue={thinkingCue}
        onLessonPlanProgress={(p) => { setLessonProgress(p); onLessonProgressChange?.(p); }}
        onStageNotice={setStageNotice}
        onHomeworkProgress={setHomeworkProgress}
        onHomeworkProblem={setHomeworkProblem}
        onLessonPlanLoadSettled={setSettledPlanId}
        segmentLabels={segmentLabels}
        onTutorBusy={handleTutorBusy}
        onVoiceStateChange={setLiveVoiceState}
        resumeState={resumeState}
        onResumeAwaitingTapChange={setAwaitingResume}
        onWarmupOverlayChange={setWarmupOverlay}
        onSessionStarted={() => {
          if (!sessionStartedDispatchedRef.current) {
            sessionStartedDispatchedRef.current = true;
            // Same window-event bridge as 'evelyn:session-ending' (above) —
            // the embed page relays it to the parent as a postMessage. The
            // timestamp rides in detail so the portal can anchor its
            // countdown on the exact same instant this component's own
            // timer uses (same-browser clock — no skew).
            window.dispatchEvent(
              new CustomEvent('evelyn:session-started', { detail: { startedAtMs: Date.now() } }),
            );
          }
          setVoiceStartedAtMs((prev) => prev ?? Date.now());
        }}
        onMicLevel={(l) => { micLevelRef.current = l; }}
        onListeningHint={setListeningHint}
        onVoiceHiccup={handleVoiceHiccup}
        onPaceBiasChange={(bias) => {
          setPaceBias(bias);
          setPaceBiasFlash(true);
          if (paceBiasFlashTimeoutRef.current) clearTimeout(paceBiasFlashTimeoutRef.current);
          paceBiasFlashTimeoutRef.current = setTimeout(() => setPaceBiasFlash(false), 1600);
        }}
        onSpeakingRateChange={setSpeakingRate}
        onPracticeOverrideChange={setPracticeOverrideActive}
        onMockAgendaChange={(agenda, remainingLine, drawer, onPick, correctDrawer) => {
          setMockAgenda(agenda); setMockAgendaRemaining(remainingLine);
          setMockDrawer(drawer); pickAgendaItemRef.current = onPick;
          setMockCorrectDrawer(correctDrawer ?? []);
        }}
        refetchMockReview={refetchMockReview}
        onStudentInput={handleStudentInput}
        onControlMessage={handleControlMessage}
        onDifficultyBiasChange={setDifficultyBias}
        onManualMicChange={setManualMic}
        onPracticeStatsChange={(s) => { setPracticeStats(s); onPracticeStatsChange?.(s); }}
        onInterruptedChange={setIsPerceptionInterrupted}
        onBeforeTypedSubmit={onBeforeTypedSubmit}
        onProposePlanSwap={onProposePlanSwap}
        onConfirmPlanLos={onConfirmPlanLos}
        onCompletedSegmentsChange={(ids) => { setCompletedSegmentIds([...ids]); onCompletedSegmentsChange?.([...ids]); }}
        sessionMaxMinutes={sessionMaxMinutes}
        sessionWrapMinutes={sessionWrapMinutes}
        maxDurationExplicit={maxDurationExplicit}
        dockVariant="island"
      />
      )}
    </>
  );

  // Practice meter: swaps in for the segment beats while practice mode is
  // active (and for plan-less sessions once a problem has been shown).
  const showPracticeMeter = !!practiceStats
    && (practiceStats.active || !lessonProgress.plan)
    && practiceStats.presented > 0;
  const practiceMeterEl = showPracticeMeter && practiceStats ? (
    <div className="flex items-center gap-2 text-xs whitespace-nowrap" aria-label={S.practiceProgress}>
      <span className="rounded-full bg-blue-50 border border-blue-200 text-blue-700 px-2 py-0.5 font-medium">
        {practiceStats.active ? S.practice : S.problems}
      </span>
      <span className="font-semibold text-slate-700">{S.solvedN(practiceStats.solved)}</span>
      {practiceStats.streak >= 2 && (
        <span className="font-semibold text-amber-600">🔥 ×{practiceStats.streak}</span>
      )}
      <span className="text-slate-400">{S.shownN(practiceStats.presented)}</span>
    </div>
  ) : null;
  // Agenda rail (2026-08-10) replaces the old LessonPlanProgress strip as the
  // `beats` slot's plan-progress content when the flag is on — the rail
  // handles plan progress instead. When the flag is off, fall back to the
  // exact pre-rail composition (practice meter still takes precedence) so
  // flag-off is byte-identical to the old behavior.
  // Task 27 §C: the chips follow the DISPLAYED segment (the part page on the
  // board), not the pointer — a held part is active and not yet completed.
  const chipSegmentId = lessonProgress.displayedSegmentId ?? lessonProgress.currentSegmentId ?? '';
  const chipCompletedIds = displayedCompletedSegments(completedSegmentIds, chipSegmentId, lessonProgress.currentSegmentId ?? '');
  const beatsEl = practiceMeterEl ?? (TUTOR_AGENDA_RAIL ? null : (lessonProgress.plan ? (
    <LessonPlanProgress plan={lessonProgress.plan} currentSegmentId={chipSegmentId} completedSegmentIds={chipCompletedIds} />
  ) : null));

  const railModel = TUTOR_AGENDA_RAIL && lessonProgress.plan
    ? buildRailModel(lessonProgress.plan, chipSegmentId,
        new Set(chipCompletedIds), segmentLabels, secondTutorLanguage(tutorLanguages))
    : null;
  const railItems = railModel?.items ?? null;
  const agendaRailEl = railItems && railItems.length > 0
    ? <AgendaRail items={railItems} orientation="horizontal" offPlan={railModel?.offPlan} /> : undefined;
  const agendaRailVerticalEl = railItems && railItems.length > 0
    ? <AgendaRail items={railItems} orientation="vertical" offPlan={railModel?.offPlan} /> : undefined;

  // Task 8h (ruling 2): the header clock shows the margin only for a session that has one (time-box.ts v2MarginMin: a part-flow
  // lesson, never past the host's own maximum); every other session counts down to its box, as on main.
  const v2MarginMinutes = brainVersion === 'v2' ? v2ClientMarginMin({ mode: sessionMode === 'text' ? 'text' : 'voice', plan: lessonProgress.plan, boxMin: sessionMaxMinutes, ceilingMin: sessionStopCeilingMinutes }) : 0;
  // Demo-polish (2026-10-29): the stage's fullscreen machinery, for the header button.
  const [fullscreenApi, setFullscreenApi] = useState<FullscreenApi | null>(null);
  const controlsEl = (
    <SessionControls
      fullscreen={fullscreenApi}
      sessionId={sessionId}
      startedAtMs={voiceStartedAtMs}
      frozenAtMs={standbySinceMs}
      hideTimer={!sessionTimer}
      maxDuration={sessionMaxMinutes}
      overrunMinutes={v2MarginMinutes}
      onEndSession={handleEndSession}
      onUploadHomework={onUploadHomework ?? handleUploadHomeworkFallback}
      hideUpload={brainVersion === 'v2'}
      transcript={transcript}
      whiteboardCommands={whiteboardCommands}
      topicName={topicLabel}
      sessionGoal={sessionGoal}
      studentName={studentName || undefined}
      subject={subject}
      level={level}
    />
  );

  // ⋯ pacing + humor menu
  const humorBand = gradeBandFor(level || '');
  const HUMOR_CHOICES: Array<{ value: StudentPreferences['humorCeiling'] | null; label: string; minBand: 'K-2' | '3-5' | '6-8' | '9-12' }> = [
    { value: null, label: S.humorDefault, minBand: 'K-2' },
    { value: 'off', label: S.humorSerious, minBand: 'K-2' },
    { value: 'light', label: S.humorLight, minBand: 'K-2' },
    { value: 'medium', label: S.humorMedium, minBand: '3-5' },
    { value: 'heavy', label: S.humorHeavy, minBand: '6-8' },
  ];
  const BAND_RANK: Record<'K-2' | '3-5' | '6-8' | '9-12', number> = { 'K-2': 0, '3-5': 1, '6-8': 2, '9-12': 3 };
  const currentHumor = studentPreferencesForChip.humorCeiling ?? null;
  const adaptiveMenuEl = (
    <div ref={pacingMenuRef} className="relative flex items-center gap-1">
      {/* Task Y5: ALWAYS visible (not just when bias ≠ 0 / flashing) —
          discoverability was the whole point: a student should be able to
          see + tap into the pace control without ever having touched it.
          Subdued neutral styling at "normal" (0), warmer amber/green +
          transient flash highlight otherwise — same as before. Tappable
          (button, not span) to open this same adaptive/session menu. */}
      {paceChip && !activityModeOn() && <button
        type="button"
        onClick={() => setPacingMenuOpen((o) => !o)}
        aria-label={S.tapToAdjust(paceBias < 0 ? S.paceSlow : paceBias > 0 ? S.paceFast : S.paceNormal)}
        className={`text-[11px] px-2 py-0.5 rounded-full border transition-all duration-200 ${
          paceBiasFlash ? 'bg-blue-100 border-blue-400 text-blue-800'
          : paceBias < 0 ? 'bg-amber-50 border-amber-300 text-amber-800'
          : paceBias > 0 ? 'bg-green-50 border-green-300 text-green-800'
          : 'bg-slate-50 border-slate-200 text-slate-500'
        }`}
      >
        {paceBias < 0 ? `${S.paceSlow}${Math.abs(paceBias) > 1 ? ` ×${Math.abs(paceBias)}` : ''}`
          : paceBias > 0 ? `${S.paceFast}${paceBias > 1 ? ` ×${paceBias}` : ''}`
          : S.paceNormal}
      </button>}
      <button ref={pacingMenuTriggerRef} onClick={() => setPacingMenuOpen((o) => !o)} className="grid place-items-center w-9 h-9 rounded-full hover:bg-slate-100 text-slate-600 text-lg leading-none">⋯</button>
      {pacingMenuOpen && pacingMenuPos && typeof document !== 'undefined' && createPortal(
        // The "Adjust the lesson" menu (opened via the Pace pill or the ⋯
        // button — both toggle this one menu). It used to render in place with
        // z-[60] (text) / z-50 (voice), but it lives inside the header row,
        // which sits in the stage's `relative z-30` top bar — a stacking
        // context — so no z-index could lift it above the sibling transcript
        // panel (z-50); it opened BEHIND the panel (round 3 live check, A13).
        // Now a portal in BOTH modes, `position: fixed` under its trigger.
        // Target = the fullscreen element while the stage is browser-
        // fullscreen (anything under <body> is invisible then), else <body> —
        // same pattern as SessionControls' ResizableModal.
        <div
          ref={pacingMenuPanelRef}
          data-testid="adjust-lesson-menu"
          style={{ position: 'fixed', top: pacingMenuPos.top, right: pacingMenuPos.right }}
          className="z-[60] w-52 max-h-[70dvh] overflow-y-auto rounded-2xl bg-white border border-slate-200 shadow-xl p-1.5 text-sm"
        >
          <p className="px-3 pt-1 pb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{S.adjustLesson}</p>
          {/* #7 hybrid (2026-07-17): Harder/Easier are now a STANDING
              preference, not a one-shot "give me a harder one" utterance.
              Each click steps the durable difficultyBias (sticky ✓×N, menu
              stays open — same idiom as the pace items below) and sends a
              bracketed directive letting the BRAIN apply the hybrid: fetch
              the next problem now at the new level if the student is
              between problems, or just acknowledge and keep the current
              problem if they're mid-attempt. The bias also rides every
              turn (<difficulty_preference>) and deterministically upgrades
              generate_problem's 'same' difficulty at the stream route, so
              the student never has to re-ask. */}
          <button onClick={() => { const next = Math.min(2, difficultyBias + 1); if (next !== difficultyBias) { realtimeHandleRef.current?.setDifficultyBias(next); realtimeHandleRef.current?.sendTextMessage(difficultyChangeDirective(next)); } }} className={`w-full text-left px-3 py-2 rounded-xl ${difficultyBias > 0 ? 'bg-blue-50 text-blue-700 font-medium' : 'hover:bg-slate-50 text-slate-700'}`}>
            <span className="inline-block w-3">{difficultyBias > 0 ? '✓' : ''}</span> {S.harder}{difficultyBias > 0 ? ` ×${difficultyBias}` : ''}
          </button>
          <button onClick={() => { const next = Math.max(-1, difficultyBias - 1); if (next !== difficultyBias) { realtimeHandleRef.current?.setDifficultyBias(next); realtimeHandleRef.current?.sendTextMessage(difficultyChangeDirective(next)); } }} className={`w-full text-left px-3 py-2 rounded-xl ${difficultyBias < 0 ? 'bg-blue-50 text-blue-700 font-medium' : 'hover:bg-slate-50 text-slate-700'}`}>
            <span className="inline-block w-3">{difficultyBias < 0 ? '✓' : ''}</span> {S.easier}
          </button>
          <div className="my-1 border-t border-slate-100" />
          {/* Task W3: pace items keep the menu OPEN on click (delta is
              ±1 per click, clamped ±2 — a second/third click must be able
              to land without re-opening the menu). Sticky ✓×N state
              mirrors the Humor ✓ pattern below so the active pace choice
              is visible on the menu item itself, not just the transient
              pill beside the ⋯ button. */}
          <button onClick={() => { realtimeHandleRef.current?.stepPaceBias(-1); }} className={`w-full text-left px-3 py-2 rounded-xl ${paceBias < 0 ? 'bg-blue-50 text-blue-700 font-medium' : 'hover:bg-slate-50 text-slate-700'}`}>
            <span className="inline-block w-3">{paceBias < 0 ? '✓' : ''}</span> {S.slowDown}{paceBias < 0 ? ` ×${Math.abs(paceBias)}` : ''}
          </button>
          <button onClick={() => { realtimeHandleRef.current?.stepPaceBias(1); }} className={`w-full text-left px-3 py-2 rounded-xl ${paceBias > 0 ? 'bg-blue-50 text-blue-700 font-medium' : 'hover:bg-slate-50 text-slate-700'}`}>
            <span className="inline-block w-3">{paceBias > 0 ? '✓' : ''}</span> {S.speedUp}{paceBias > 0 ? ` ×${paceBias}` : ''}
          </button>
          {/* GAC acceptance 2026-10-22 (hw-13): a one-problem homework session
              ends through the host's own "I've finished" / "Back to list" —
              Wrap up / Finish lesson / Discard session here were redundant. */}
          {!homeworkProblem && (
            <>
              <div className="my-1 border-t border-slate-100" />
              <button onClick={() => { realtimeHandleRef.current?.stopSpeaking(); realtimeHandleRef.current?.sendTextMessage("I'm done — let's wrap up."); setPacingMenuOpen(false); }} className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-50 text-slate-700">{S.wrapUp}</button>
            </>
          )}
          {/* Round-4 item 5 (embed-only): the portal's bottom-strip
              Finish/Discard buttons moved here. Each stashes its intent in
              endIntentRef, then runs VTR's FULL endSession() teardown (TTS
              hard-stop + recording finalize + final profile commit) — same
              fallback shape as the End button above; handleEndSession
              forwards the intent to the embed's session_ended postMessage. */}
          {embedded && !isTrial && !homeworkProblem && (
            <>
              <div className="my-1 border-t border-slate-100" />
              <button
                onClick={() => {
                  setPacingMenuOpen(false);
                  endIntentRef.current = 'finish';
                  const h = realtimeHandleRef.current;
                  if (h?.endSession) h.endSession();
                  else handleEndSession();
                }}
                className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-50 text-slate-700"
              >
                {S.finishLesson}
              </button>
              <button
                onClick={() => {
                  setPacingMenuOpen(false);
                  endIntentRef.current = 'discard';
                  const h = realtimeHandleRef.current;
                  if (h?.endSession) h.endSession();
                  else handleEndSession();
                }}
                className="w-full text-left px-3 py-2 rounded-xl hover:bg-red-50 text-red-600"
              >
                {S.discardSession}
              </button>
            </>
          )}
          {/* Round-5: the TRIAL/demo counterpart. The demo funnel used to spend
              a whole portal row above the iframe on this one button; moving it
              here is what let that row go away on mobile. Only "finish" makes
              sense for a trial — there is no cross-session continuity to
              discard, and the host already treats session_ended as the wall
              trigger, so this needs no new host→engine contract. */}
          {embedded && isTrial && (
            <>
              <div className="my-1 border-t border-slate-100" />
              <button
                onClick={() => {
                  setPacingMenuOpen(false);
                  endIntentRef.current = 'finish';
                  const h = realtimeHandleRef.current;
                  if (h?.endSession) h.endSession();
                  else handleEndSession();
                }}
                className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-50 text-slate-700"
              >
                {sessionGoal === 'homework-help' ? S.finishedProblem : S.finishedConcept}
              </button>
            </>
          )}
          {/* R34 T4: Manual mic — per-device opt-in, TUTOR_MANUAL_MIC-gated.
              Auto/Manual segmented pair mirrors the "Pace: slow ×1" pill's
              active/inactive styling above; keeps the menu open on tap, same
              idiom as the Harder/Easier/pace rows (a mis-tap must be
              correctable without reopening). setManualMic (imperative
              handle) sends any buffered turn when leaving Manual — see
              VoiceTutorRealtime. */}
          {/* Text mode has no mic at all — TUTOR_MANUAL_MIC's Auto/Manual
              toggle would be pure dead chrome there (owner desktop test,
              re-review 2026-09-19). Voice: byte-identical (the added check
              is `sessionMode !== 'text'`, which is always true for voice
              since sessionMode defaults to 'voice'). */}
          {TUTOR_MANUAL_MIC && sessionMode !== 'text' && (
            <>
              <div className="my-1 border-t border-slate-100" />
              <div className="px-3 pt-1 pb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{S.mic}</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => realtimeHandleRef.current?.setManualMic(false)}
                    className={`text-[11px] px-2 py-0.5 rounded-full border transition-all duration-200 ${
                      !manualMic ? 'bg-blue-50 border-blue-300 text-blue-800 font-medium' : 'bg-slate-50 border-slate-200 text-slate-500'
                    }`}
                  >
                    {S.micAuto}
                  </button>
                  <button
                    type="button"
                    onClick={() => realtimeHandleRef.current?.setManualMic(true)}
                    className={`text-[11px] px-2 py-0.5 rounded-full border transition-all duration-200 ${
                      manualMic ? 'bg-blue-50 border-blue-300 text-blue-800 font-medium' : 'bg-slate-50 border-slate-200 text-slate-500'
                    }`}
                  >
                    {S.micManual}
                  </button>
                </div>
              </div>
            </>
          )}
          {/* Hidden when the host turned the option off (embed-ui-options). */}
          {humorControl && (
            <>
            <div className="my-1 border-t border-slate-100" />
            <p className="px-3 pt-1 pb-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{S.humor}</p>
            {HUMOR_CHOICES.filter((c) => BAND_RANK[humorBand] >= BAND_RANK[c.minBand]).map((c) => {
              const isSel = currentHumor === c.value;
              return (
                <button
                  key={c.value ?? 'default'}
                  onClick={() => {
                    if (c.value === null) clearStudentPreferenceForChip('humorCeiling');
                    else setStudentPreferenceForChip('humorCeiling', c.value);
                    setPacingMenuOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2 rounded-xl ${isSel ? 'bg-blue-50 text-blue-700 font-medium' : 'hover:bg-slate-50 text-slate-700'}`}
                >
                  <span className="inline-block w-3">{isSel ? '✓' : ''}</span> {c.label}
                </button>
              );
            })}
            </>
          )}
          {/* Fix W4-review-1: only openai-mini honors
              voice.__experimental_controls.speed — Cartesia sonic-3.5
              ignores it (verified 2026-07-16, task-W4-report.md), and
              'realtime' does too, so the toggle would be a no-op (inert)
              for any non-openai-mini persona, including for embed
              students. Gate to openai-mini specifically rather than
              excluding cartesia alone. Plumbing (routes/cache/state) is
              intentionally kept; widen this gate only once another
              provider is verified to honor speed (validate with the
              provisioned TEST keys, never prod keys). */}
          {ttsProvider === 'openai-mini' && (
            <>
              <div className="my-1 border-t border-slate-100" />
              <p className="px-3 pt-1 pb-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{S.voice}</p>
              {/* Task W4: "Speak slower" TTS toggle — a SEPARATE knob from
                  "Slow down" above (that one asks for more explanation depth;
                  this one only slows the synthesized audio). Sticky ✓ state
                  mirrors the Humor pattern above. */}
              <button
                onClick={() => {
                  realtimeHandleRef.current?.setSpeakingRate(speakingRate === 'slow' ? 'normal' : 'slow');
                  setPacingMenuOpen(false);
                }}
                className={`w-full text-left px-3 py-2 rounded-xl ${speakingRate === 'slow' ? 'bg-blue-50 text-blue-700 font-medium' : 'hover:bg-slate-50 text-slate-700'}`}
              >
                <span className="inline-block w-3">{speakingRate === 'slow' ? '✓' : ''}</span> {S.speakSlower}
              </button>
            </>
          )}
        </div>,
        ((document as Document & { webkitFullscreenElement?: Element | null }).fullscreenElement
          ?? (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement
          ?? document.body),
      )}
    </div>
  );

  const objective = (() => {
    if (!lessonProgress.plan) return undefined;
    const segId = lessonProgress.currentSegmentId || '';
    const lo = lessonProgress.plan.los?.find((l) => segId.startsWith(`${l.id}-`) || segId === l.id);
    return lo?.description;
  })();

  const pacingChipsOn = (() => {
    const v = process.env.NEXT_PUBLIC_PACING_V2_BUTTONS;
    if (!v) return true;
    const s = String(v).trim().toLowerCase();
    return s !== 'false' && s !== '0' && s !== 'off' && s !== 'no';
  })();
  const quickActionItems = getQuickActions(transcript, { enablePacing: pacingChipsOn });
  const quickActionsEl = quickActionItems.length > 0 ? (
    <div className="flex flex-wrap items-center justify-center gap-1.5">
      {quickActionItems.map((a) => (
        <button
          key={a.label}
          disabled={isProcessing}
          onClick={() => dispatchQuick(a.text)}
          className={`px-3.5 py-1.5 text-sm font-medium rounded-full border transition disabled:opacity-40 disabled:cursor-not-allowed ${
            a.tone === 'stuck' ? 'bg-white text-amber-700 border-amber-300 hover:bg-amber-50'
            : a.tone === 'skip' ? 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            : 'bg-white text-blue-700 border-blue-300 hover:bg-blue-50'
          }`}
        >
          {a.label}
        </button>
      ))}
    </div>
  ) : null;

  return (
    <SessionStringsProvider languages={tutorLanguages}>
      {loadDesmos && (
        <Script src="https://www.desmos.com/api/v1.11/calculator.js?apiKey=47658ec5a4894397ae1e1a46a6174a9a" strategy="lazyOnload" />
      )}
      <SessionStage
        onFullscreenApi={setFullscreenApi}
        sessionMode={sessionMode}
        sessionGoal={sessionGoal}
        homeworkProgress={homeworkProgress}
        problemPanel={homeworkProblem}
        homeworkPlanPending={!!selectedLessonPlanId && settledPlanId !== selectedLessonPlanId}
        // Host-supplied `title` (in-flow embeds) wins over the plan's title; otherwise unchanged.
        lessonTitle={lessonContext?.title ?? (lessonProgress.plan ? lessonProgress.plan.title : topicLabel)}
        subtitle={
          lessonProgress.plan
            ? `${topicDisplayName} · ${S.gradeN(lessonProgress.plan.grade)}`
            : (mockReview || sessionGoal === 'mock-review')
              ? `${topicDisplayName || 'Mock exam'} · Mock exam review`
              : `${topicDisplayName || S.openPractice} · ${S.freePractice}`
        }
        // Beside an activity of the host's app (v2/activity.ts): the header names the activity, as the host named it.
        {...(activityModeOn() ? { lessonTitle: currentActivity()?.title ?? topicLabel, subtitle: currentActivity()?.chapter ?? '' } : {})}
        headerBrand={headerBrand}
        hasPlan={!!lessonProgress.plan}
        isFreePractice={!lessonProgress.plan}
        objective={objective}
        startCard={startCard}
        cover={cover ? { ...cover, teacherName: teacherPersona?.name } : undefined}
        coverPending={coverPending}
        beats={beatsEl}
        agendaRail={agendaRailEl}
        agendaRailVertical={agendaRailVerticalEl}
        controls={controlsEl}
        toolsLow={toolsLow}
        toolCluster={toolCluster}
        toolsCollapsed={toolsCollapsed}
        headerClock={!sessionTimer ? undefined : (
          <HeaderClock
            startedAtMs={voiceStartedAtMs}
            frozenAtMs={standbySinceMs}
            maxMinutes={sessionMaxMinutes}
            countDown={!!maxDurationExplicit}
            overrunMinutes={v2MarginMinutes}
          />
        )}
        adaptiveMenu={adaptiveMenuEl}
        /* GAC acceptance 2026-10-21: a one-problem homework session has the
           host's two controls — "I've finished this problem" (finish) and
           "Back to list" (pause) — so End/Pause was a third button for the
           same two actions. */
        endControl={endControlVisible && !homeworkProblem ? endControlEl : null}
        questionPin={questionPinEl ?? momentBannerEl}
        questionPinKey={questionPinEl && questionPin ? questionPin.turnId : momentBannerEl && momentBannerState ? `moment-${momentBannerState.id}` : undefined}
        hiccupPin={hiccupPinEl}
        actionPin={actionPinEl}
        voiceState={voiceState}
        thinkingCueText={stageNotice ?? thinkingCueText}
        warmupOverlay={warmupOverlay}
        micLevelRef={micLevelRef}
        listeningHint={listeningHint}
        started={started}
        liveCaption={liveCaption}
        getSpokenCaption={TUTOR_CAPTION_SYNC ? getSpokenCaption : undefined}
        boardEmpty={whiteboardCommands.length === 0 && !homeworkProblem?.figure}
        board={boardEl}
        boardPages={brainVersion === 'v2' ? undefined : boardNav ?? undefined}
        hideQuickStarts={brainVersion === 'v2'}
        voiceInput={voiceInputEl}
        // Center-orb start (2026-07-26). Synchronous call into the handle —
        // handleMicClick's unlockAudio() must run inside this click's gesture
        // stack or iOS never resumes the AudioContext.
        onOrbStart={() => realtimeHandleRef.current?.startSession?.()}
        onDebugEvent={onDebugEvent}
        transcript={transcriptEl}
        transcriptCount={transcript.length}
        nudgeActive={!!availableLessonPlans && availableLessonPlans.length > 0 && !nudgeDismissed}
        quickActions={quickActionsEl}
        onStudentInput={handleStudentInput}
        onControlMessage={handleControlMessage}
        mockAgenda={mockAgenda}
        mockAgendaRemaining={mockAgendaRemaining}
        mockDrawer={mockDrawer}
        mockCorrectDrawer={mockCorrectDrawer}
        onPickAgendaItem={(itemId) => pickAgendaItemRef.current?.(itemId)}
        agendaDrawerOpen={agendaDrawerOpen}
        onAgendaDrawerOpenChange={setAgendaDrawerOpen}
        agendaEngaged={agendaEngaged}
        practiceOverrideActive={practiceOverrideActive}
        practiceModeActive={practiceOverrideActive || (practiceStats?.active ?? false)}
        onTogglePracticeOverride={(active) => realtimeHandleRef.current?.setPracticeOverride(active)}
        boardPenActive={boardPenActive}
        onToggleBoardPen={studentMarksOn ? () => setBoardPenActive((v) => !v) : undefined}
      />
      {error && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[60] bg-red-600 text-white px-4 py-2 rounded-lg shadow-lg text-sm">{error}</div>
      )}
    </SessionStringsProvider>
  );
}
