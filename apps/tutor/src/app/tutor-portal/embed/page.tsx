'use client';

/**
 * Embeddable Voice Tutor — lives inside partner iframes.
 *
 * Reads session config from a JWT token query param.
 * Skips setup/summary — goes straight to the tutoring session.
 * Applies partner branding (colors, logo, product name).
 *
 * Engine: all embeds run on claude-brain. The legacy `engine` token
 * field (standard / premium) is accepted for backwards compatibility
 * but does not change routing — every session goes through the brain
 * orchestrator with realtime voice.
 */

import { resolveOpenScope } from '@/lib/tutor/portal/demo-topic-choice';
import { useState, useCallback, useRef, useEffect, useMemo, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import LessonSummaryPanel from './LessonSummaryPanel';
import { toStoredWhiteboardCommands } from './stored-whiteboard';
import { Loader2 } from 'lucide-react';
import { buildDisplayName } from '@/lib/tutor/topic-taxonomy';
import { lookupModelRate, rateForPrompt } from '@/lib/tutor/ai/model-rates';
import { readPriorUsageTotals } from '@/lib/tutor/ai/usage-totals';
import TutorSession from '@/app/tutor/components/session/TutorSession';
import { type TutorMilestone, type TutorResumeState, type RealtimeHandle } from '@/app/tutor/components/VoiceTutorRealtime';
import type { SessionResult, LessonProgress, SocialThread, ProgressDigest } from '@evelyn/portal-contract/v1';
import type { LessonPlan } from '@/lib/tutor/lesson-plan/types';
import { homeworkProblemOf } from '@/lib/tutor/lesson-plan/homework-problem-meta';
import { KEYED_VERDICT_DEBUG_TYPE } from '@/lib/tutor/voice/keyed-verdict';
import { buildLessonProgress } from '@/lib/tutor/portal/lesson-progress';
import { resolveResumeOutcome } from '@/lib/tutor/portal/resume';
import { endedDurationSeconds, readActiveSecondsField } from '@/lib/tutor/recordings/active-seconds';
import { acceptWhiteboardBatch, createSeedGuard } from '@/lib/tutor/whiteboard/resume-seed';
import { parseEmbedConfig } from '@/lib/tutor/portal/parse-embed-config';
import { parseLessonContext, parseEntry, clampTitle } from '@/lib/tutor/embed/lesson-context';
import { parseActivityAnswer, parseActivityClaim, parseActivityOpen, parseActivityQuestion, parseActivityState } from '@/lib/tutor/v2/activity';
import { activityActiveSec, activityModeOn, enterActivityMode, hostActivityAnswer, hostActivityOpened, hostActivityQuestion, hostActivityState } from '@/lib/tutor/v2/activity-store';
import { TUTOR_V2_ACTIVITY } from '@/lib/tutor/orchestrator/flags';
import { isPedagogyOpenerFlagValue } from '@/lib/tutor/ai/opening-behavior';
import { unloadSaveStatus } from '@/lib/tutor/voice/lesson-close';
import { TUTOR_CLOSED_LESSON_COMPLETES, TUTOR_BRAIN_V2_CLAIM, TUTOR_TELEMETRY_SURVIVAL, TUTOR_DEFER_SESSION_DOC, TUTOR_EMBED_CARTESIA_DEFAULT, TUTOR_HOST_START, TUTOR_HOST_LESSON, TUTOR_HOST_QUESTION_READ, TUTOR_EXTRA_LANGUAGES, TUTOR_THINKING_CUE, TUTOR_V2_FLAG_CLOCK_PAUSE } from '@/lib/tutor/orchestrator/flags';
import { v2ClientMarginMin } from '@/lib/tutor/v2/time-box';
import { parseTutorLanguages } from '@/lib/tutor/voice/tts-language';
import { lessonVoiceId } from '@/lib/tutor/voice/lesson-language';
import { shouldFlushEarly } from '@/lib/tutor/orchestrator/flush-policy';
import type { TeacherPersonaWire } from '@core/ai/teacher-persona';
import { isVoiceCode } from '@core/voice/voice-codes';
import { resolveEmbedPersona } from '@/lib/tutor/portal/embed-persona';
import { cartesiaSpeedForVoiceId, cartesiaRegistryVoiceGender, CARTESIA_DEFAULT_VOICE_ID } from '@core/voice/cartesia-voice-registry';
import { parseSpeechRate } from '@/lib/tutor/voice/speech-rate';
import { resolveThinkingCueClaim } from '@/lib/tutor/voice/thinking-cue';
import { resolveSessionMode } from '@/lib/tutor/voice/resolve-session-mode';
import { resolveTtsProvider } from '@/lib/tutor/voice/resolve-tts-provider';
import { parseHostEnd, goodbyeFor, isAllowedHostOrigin, shouldPostActivity, shouldAcceptHostEnd, type HostEndReason } from '@/lib/tutor/portal/host-end';
import {
  CLOCK_POST_MS, INITIAL_INACTIVE_CLOCK, INITIAL_LESSON_HOST_STATE, RESUME_CONFIRM_MS, STANDBY_IDLE_END_MS,
  activeSeconds, clockMessage, currentPositionSeconds, isStandingBy, markInactive, panelToggleCommand, parseHostPause, parseHostResume, parseMoment, inferExitTicket,
  parseVideoState, parseHostQuestion, parseHostAnswer, questionReadLine, questionTakesOver, momentFollowsRead, pickEncouragement, questionDoneMessage, HOST_LINE_DONE_MAX_MS, reconcileMomentPosition, reduceLessonHost, renderMomentDirective, videoForPrompt, momentBanner, lessonStartHook, type InactiveClock, type LessonHostEvent, type LessonHostState,
} from '@/lib/tutor/portal/host-lesson';
import { LESSON_CACHE_MAX_CHARS, lessonCacheKey, parseLessonTimeline, renderLessonNow, timelineStats, type TimelineEntry } from '@/lib/tutor/portal/host-lesson-timeline';
import { HOST_START_VIDEO_WAIT_MS, PREWARM_IDLE_MS, decideHostStart, isAutoplayBlocked, shouldAwaitVideoState, isPrewarmParam, parseHostStart, prewarmIdleAction, tokenExpSec } from '@/lib/tutor/portal/host-start';
import { POOL_BLOCKED_LINE, POOL_GOODBYE_LINE, clockPoolSeconds, effectiveCapSec, poolSnapshotFromWire, poolStopSec, poolTimeBox, startDecision, type PoolSnapshot, type PoolTimeBox } from '@/lib/tutor/portal/partner-pool';

// Opener-recency / extraction-carrier gate (mirrors the same flag read in
// VoiceTutorRealtime.tsx and page.tsx — one env var, read per module).
const TUTOR_PEDAGOGY_OPENER_EMBED = isPedagogyOpenerFlagValue(process.env.NEXT_PUBLIC_TUTOR_PEDAGOGY_OPENER);
// Partner minute pool (spec 2026-10-21): start gate, wall-clock sitting cap,
// exhausted end, per-partner parked idle. Off ⇒ every path exactly as before.
const TUTOR_PARTNER_POOL = process.env.NEXT_PUBLIC_TUTOR_PARTNER_POOL !== 'off';

// Debug-event types persisted for embed sessions (prefix match). Measurement
// events only — keep this list short; every entry lands in Mongo for every
// real student session. turn_latency: Phase-0 humanlike-latency baseline;
// ack_/tts_ws_/render_dropped/rule8: later phases of the same plan.
// Round 29: the original measurement-only allowlist made portal incidents
// undiagnosable — a session where the student's reply never transcribed
// (portal-ed8acbfd, 2026-07-24) persisted just 2 events, with every
// perception/reliability breadcrumb dropped. The reliability families are
// one short line per utterance, so real-student volume stays modest.
const EMBED_DEBUG_EVENT_PREFIXES = [
  'turn_latency', 'opener_prefetch', 'unreadable_word', 'unknown_name', 'late_tail', 'romaji', 'english_instruction', 'language_drift', 'bridge_skipped', 'run_together', 'retry_cap', 'katakana_english', 'katakana_echo', 'katakana_reading', 'stock_opener', 'identical_retry', 'post_close_', 'tool_markup_', 'max_tokens_tail', 'already_answered', 'output_budget', 'voice_only', 'no_english_reply', 'learner_address', 'praise_variety', 'correct_retry', 'readiness_ask', 'pronunciation_claim', 'wait_request', 'ack_', 'tts_ws_', 'render_dropped', 'rule8',
  // 2026-10-19 (GDI fixes 1–5 round): the cut-tool continuation, the
  // mid-lesson close drop and the prompted-repeat note — embed-1792367246990
  // ran blind on all three because this list ate them.
  'premature_close', 'tool_call_continued', 'thin_turn_rescue', 'prompted_repeat',
  // Typed turn (2026-11-04, Task 7): typed_turn / typed_turn_field / typed_turn_effect /
  // typed_turn_fallback / typed_turn_bridge_missing / typed_turn_nudge — the bot harness reads them.
  'typed_turn',
  // Tutor brain v2 voice client (2026-11-10): v2_bargein, v2_board_timing, v2_own_voice_dropped… — the first
  // board-timing check ran blind because this list ate them.
  'v2_',
  'perception_', 'ink_', 'error', 'MicSilentWarning', 'mic_',
  'brain_watchdog', 'dispatch_', 'production_ws_', 'session_mint',
  'try_alone',
  // 2026-09-10: mid-session topic switch in the embed. 'propose_plan_swap'
  // is the brain's tool call (now emitted even when dropped); 'plan_swap_'
  // covers the embed handler's applied/failed outcomes.
  'propose_plan_swap', 'plan_swap_',
  // Round-6e: the round-6b AEC/route diagnostics never persisted for portal
  // sessions — this whitelist silently ate them, so the app-switch reverb
  // investigation ran blind. stage3_ covers the timeout-resume recovery.
  'playback_route', 'shared_mic', 'stage3_', 'voice_mute', 'noise_nag',
  // 2026-10-02 in-flow: fixed first words spoken before the brain's first sentence.
  'bridge_spoken', 'bridge_audio',
  // Demo-polish (2026-10-29): ack/brain opener de-dup, wrap line, goodbye.
  'opener_filler_', 'wrap_line_', 'timebox_farewell_',
  // Drop 2 (spec v1.1 §3): prewarm_ready / prewarm_expired, host_start /
  // host_start_ignored (start_blocked rides the 'start_' prefix below).
  'prewarm_', 'host_start',
  // Spec v1.2 (one continuous lesson): standby_enter / standby_leave /
  // standby_idle_end, video_state / video_command / video_resume_unconfirmed,
  // moment_received / moment_delivered / moment_dropped, lesson_timeline,
  // host_pause / host_resume, student_wake, resume_lesson_called / _fired / _dropped.
  // persona_resolved: catalogue persona id / voice code / fallbacks.
  'persona_',
  'standby', 'video_', 'moment_', 'lesson_timeline', 'lesson_start', 'host_pause', 'host_resume', 'student_wake', 'resume_lesson',
  // Spec v1.6 (question read-aloud): host_question / host_question_skipped,
  // host_answer, host_line_spoken / host_line_cut / host_line_skipped, question_done.
  'host_question', 'host_answer', 'host_line_', 'question_done',
  // GDI trial: working_level_set / _refused / _known (lib/tutor/level/working-level.ts).
  'working_level',
  // GDI trial: pronunciation_armed / _clip_sent / _note_planted / _unavailable
  // (lib/tutor/pronunciation/clip-capture.ts). Exact names, so the existing
  // 'pronunciation_claim' prefix keeps its own meaning.
  'pronunciation_armed', 'pronunciation_clip_sent', 'pronunciation_note_planted', 'pronunciation_unavailable',
  // Task 14 §F: the client armed the clip itself from the tutor's ask:
  'pronunciation_auto_armed',
  'pronunciation_start_ignored_tutor_speaking', 'pronunciation_hold_skipped', 'pronunciation_disarmed_segment_advance',
  // Task 24 §A1 / §A4: which tap fed the clip; the not-attempted note rewritten as unscored.
  'pronunciation_tap', 'pronunciation_note_rewritten',
  // Task 6f: v2's result of the assess call (pronunciation-recorder.ts) and its disarm. Missing here, the replays showed a
  // clip sent and then nothing: the no_vendor answer was logged and dropped by this list.
  'pronunciation_scored', 'pronunciation_failed', 'pronunciation_disarmed',
  // Task 8g (PRON_ONSET_GRACE): an attempt begun just before the tutor's voice ended, recorded.
  'pronunciation_start_at_voice_end', 'pronunciation_voice_end_echo_dropped',
  // Task 8k (PRON_PAUSE_HOLD): an armed attempt held across a short pause, its words, and its end.
  'pronunciation_pause_held', 'pronunciation_attempt_words', 'pronunciation_attempt_released',
  // Fix waves 9–10 (W9-B3 rearm, 23 §G2 redelivery, W10-3c re-plant): the next trial dump must show them.
  'pronunciation_rearmed', 'pronunciation_note_redelivered', 'pronunciation_note_replanted',
  'recap_sentences_boarded', 'pronunciation_note_dropped_menu_pick',
  // Round-7g: idle re-engagement nudge firings (idle_nudge_sent).
  'idle_nudge',
  // R40: a Start tap that landed before the relay connected and was queued
  // (the dead-first-tap class, embed-1785808658013) — proves the queue ran.
  // 2026-08-17 (portal-96a436f0): 'start_' also admits start_tap — every
  // orb/mic tap now records its resolved action, so a swallowed pre-start
  // tap can never again leave a zero-telemetry dead session.
  'start_',
  // 2026-10-21 partner minute pool: partner_pool_snapshot / _unavailable /
  // _cap_end / _exhausted — why a pooled partner's session refused to start
  // or ended early.
  'partner_pool',
  // 2026-08-17 (portal-35b9a5d8): figure_evolve_replace / figure_redraw_replace
  // / figure_evolve_removed — the supersede trail for "the diagram is
  // overlapping, redraw it" fixes; without these the portal replay can't
  // show WHY an item vanished.
  'figure_',
  // 2026-08-18 (portal-a972c7e9): denied_answer_stashed /
  // denied_answer_reversal_kill — the deny-then-assert self-contradiction
  // guard's trail.
  'denied_answer',
  // 2026-08-07 triage (embed-1786076855391): the brain/judge/tool families
  // were all absent from this list, so an embed session that misbehaved
  // (request treated as a correct answer) persisted 13 events and NO record
  // of what the brain did or what the judge said about it — the same triage
  // on a /tutor session had 166. Trap discovered: 'brain_watchdog' above
  // does NOT cover 'brain_turn' (prefix match). All one-short-line-per-turn
  // families; real-student volume stays modest vs the transcript payload.
  'brain_', 'judge', 'tool_call', 'verdict_', 'render_sync', 'cover_silent',
  'turn_length', 'completion_gated', 'auto_', 'pacing_', 'improvised_answer',
  //   R58: solver-dispute correction note + false-final-assertion kill:
  'improvised_mismatch_note_planted', 'false_assertion_kill', 'verdict_replant_requested',
  //   2026-10-06, voice answer judging (voice/voice-judging.ts): a verdict
  //   sentence held for the parallel pre-check, released at its deadline, or
  //   cut before audio (voice_verdict_hold_started / _hold_deadline / _cut /
  //   _cut_tool_skipped). 'verdict_' above already covers the frames.
  //   The same family from the text round, absent until now: the mode
  //   announcement for a turn and the text-mode opener kill.
  //   and what the counting path recorded from the checks.
  'voice_verdict_', 'work_then_match', 'precheck_verdict_kill', 'counting_',
  //   R58: student-declared hold family (armed/active/swallowed/resumed/
  //   check_in) + first-session tip + noise-floor nudge:
  'student_hold_', 'first_session_tip', 'noise_floor_',
  'scribble_dedup', 'queue_drain', 'student_echo', 'vbs_',
  // 2026-10-06b (portal-10beb4f5): three scribbles vanished with
  // "no command survived processing" and NO recorded reason — the
  // scribble_reject_* family (empty / no_match / whole_item / iframe) was not
  // on this list. Likewise the shaded-region net (shaded_region_net_planted /
  // _note_consumed), shipped the same day without a row here.
  'scribble_reject_', 'shaded_region_',
  // 2026-10-13: student molecule edits are silent notes now
  // (molecule_edit_note_planted / _note_consumed); molecule_edit_answered and
  // molecule_check_requested record the two cases the tutor does answer —
  // the trail for "why did / didn't the tutor react to my molecule".
  'molecule_',
  // Final review 2026-09-07: session_struggles_attached — the <session_struggles>
  // ledger block is now WRAP-GATED, so this row is the record of WHY it rode a
  // given turn (utterance / recap segment / recap wrap / ≥75% of the budget).
  // Without it a close_session_notes call has no visible trigger.
  'session_struggles',
  // Agenda rail (2026-08-10): agenda_rail_active — one line per fresh plan
  // start, proves the opener resolved a non-zero agenda item count (rail
  // preview clause armed). No card is ever dispatched.
  'agenda_',
  // R42 (2026-08-10): transcript_drawer — every open/close of the
  // transcript drawer with its trigger source (icon/caption/qpin/event),
  // added to diagnose the header-icon ghost-second-open bug.
  'transcript_',
  // R42: mcq_letter_normalized — a spoken letter homophone ("See.") was
  // rewritten to the literal MCQ choice letter before dispatch.
  'mcq_letter_normalized',
  // Task 4, verdict-detector round (2026-08-10): praise_echo_kill (the
  // opener disagreeing with what the STUDENT said, praise-echo-check.ts)
  // was absent from this list — same class of gap as the 2026-08-07
  // brain_/judge_/tool_call_ triage above.
  'praise_echo',
  // Fold-in, round-3 whole-branch review: praise_contradiction_kill (R38,
  // the brain contradicting its OWN opener later in the same turn) was the
  // gap flagged as out-of-scope in the note above — closing it here so
  // embed sessions get the same triage coverage /tutor sessions already have.
  'praise_contradiction',
  // Task 5, verdict-detector round (2026-08-10): inverse_verdict_kill /
  // inverse_verdict_advisory / inverse_verdict_unverified_pinned /
  // inverse_verdict_correction_note_planted — the false-DENIAL counterpart
  // to praise_echo above (tutor denies an answer that matches the verified
  // expected answer). Same triage-gap class.
  'inverse_verdict',
  // Task 6, verdict-detector round (2026-08-10): echo_carveout — the
  // perception classifier rescued a would-be self-echo drop because the
  // utterance matched the verified expected answer and the tutor never
  // spoke it (perception-classifier.ts, expectedAnswerCarveOut). Same
  // triage-gap class as the two entries above.
  'echo_carveout',
  // R48 Task 2 (2026-08-12): exercise_no_board — a posed voice-only
  // exercise (Rule 3e, exercise-board-check.ts) with zero board-rendering
  // tool calls this turn. No existing prefix covers 'exercise_'; same
  // triage-gap class as the 2026-08-07 brain_/judge_/tool_call_ note above.
  'exercise_',
  // R48 Task 3 (2026-08-12): evidence_held / evidence_late_fire — the
  // explicit-complete segment-evidence row is now HELD across the stream and
  // released at post-stream credit resolution, so the learner-model outcome
  // reflects the same turn's verified-correct answer. No existing prefix
  // covers 'evidence_' (the older 'segment_evidence_on_advance' was likewise
  // uncovered); two short lines per completed evaluative segment.
  'evidence_',
  // ⚠ R54 (2026-08-22) — THIRD TIME THIS LIST HAS SILENTLY EATEN A FAMILY.
  // The two notes above record the first two. This time an audit found
  // **148 of 283 emitted event types uncovered**, i.e. 52% of the engine's
  // instrumentation discarded for the surface where essentially all real
  // students are. Consequences that had already reached conclusions:
  //   · `posed_problem_unboarded` (R51) was shipped WITH A WATCH CONDITION —
  //     "if it never fires on a turn nobody wrote it for it is over-narrow" —
  //     that was UNFALSIFIABLE, because the event never reached Mongo.
  //   · `quantities_unanchored` (R49b) reading 0 across the corpus measured
  //     this allowlist, not the detector.
  //   · `image_upload` reading 0 across 318 embed sessions was reported as
  //     evidence uploads never worked. It was evidence of this filter.
  // A coverage gate now exists (scripts/test-embed-debug-coverage.ts) so a
  // new event type can never again be dropped silently — adding one forces
  // a choice between persisting it and naming it as deliberately excluded.
  //
  // Added here: the R50-R53 diagnostic families, plus the correctness family
  // (a tutor stating something false is the single most important thing to
  // have a record of, and NONE of it was being kept).
  'qpin_', 'segment_overlong', 'posed_problem_unboarded',
  'quantities_unanchored', 'board_contradiction', 'map_pins_', 'image_upload',
  'whiteboard_false_claim', 'fact_wrong', 'wrong_final_answer',
  'answer_miscorrection', 'spoken_card_mismatch', 'voice_board_mismatch',
  'context_loss', 'uncertain_transcript', 'noise_filtered',
  // R54 continued — the remaining families the audit surfaced. These are
  // INCIDENT-level events (one row when something goes wrong), not per-turn
  // breadcrumbs, so the volume argument for keeping this list short does not
  // apply to them. Grouped by what they let you answer during triage:
  //   why a claim was killed / retried:
  'arith_claim_kill', 'simplification_verdict_kill', 'give_up_render_kill',
  'contradiction_inversion_retry', 'self_correction_retry',
  'nonanswer_praise_retry', 'bare_assent_praise_retry', 'kill_suppressed_final_attempt',
  //   why something vanished from the board:
  'killed_render', 'figure_evolve_removed', 'prescribed_render',
  //   portal-704e3e01 (2026-09-04): a lesson-STATE tool withheld because its
  //   turn was already killed (kill-scope.ts) — the advance/mark_complete
  //   counterpart to the killed_render family above.
  'kill_withheld_lesson_tool',
  //   whether the card matched what was said (content drift):
  'show_problem_', 'show_problem_substitution_skipped', 'show_segment_card', 'show_worked_example',
  'problem_equation_drift', 'board_anchor_flagged', 'meta_narration_dropped',
  //   pedagogy advisories:
  'bare_praise_ending_advisory', 'affirmative_no_advance_advisory',
  'disclaimer_verbatim_reuse_advisory', 'socratic_bulldozing',
  'try_yourself', 'turn_cap_flagged', 'required_phrase_missing',
  //   language lessons: a re-ask of a sentence the student just said correctly was killed + retried:
  'repeat_after_correct',
  //   Task 25 §G: a third wording of a sentence the student already tried twice:
  'repeat_ask_third_version',
  //   Task 28 §D: a repeat ask after two tries of the same sentence (killed + retried):
  'repeat_ask_after_two_tries',
  //   language lessons: the client put a quoted sentence on the board itself:
  'sentence_board_auto',
  //   a show_sentence already on the board (any page) was not drawn again:
  'show_sentence_duplicate_skipped',
  //   Task 22 §E: the student read the board question aloud — no brain turn:
  'board_read_aloud',
  //   Task 21 §D3: a duplicate pronunciation model re-highlighted / drawn again:
  'show_sentence_duplicate_rehighlighted', 'show_sentence_duplicate_reshown',
  //   Task 25 (GDI run 13): a sentence spoken as split TTS parts (§B), a quote
  //   skipped as a translation (§C2), no auto arm on a part's entry turn (§D2),
  //   a required-phrase kill deferred on a cut turn (§F2):
  'tts_sentence_split', 'sentence_board_quote_skipped', 'pronunciation_auto_arm_skipped', 'required_phrase_deferred',
  //   Task 27 (GDI run 14): the turn-end part card (it never reached the dump —
  //   §B traced 493 s through it) and a student card sent to the page before a
  //   part page that painted first (§B fallback):
  'segment_card_auto', 'student_card_on_previous_page',
  //   §C: the part chip held on the displayed part until the new part's page paints:
  'rail_segment_held', 'rail_segment_released',
  //   Task 28 §A (GDI run 15): a level-check answer the tutor recast, not carded:
  'sentence_board_levelcheck_skipped',
  //   §F: a move-on request the attempt did not act on (killed + retried):
  'move_on_ignored',
  //   fixed-script lessons: the client moved / held the segment cursor, FACT note delivered:
  'fixed_script_',
  'validator_tts_hold_',
  //   Task 45 (voice run 23): the no-ask continuation's verdict echo dropped, the card
  //   question answered in substance, the part page break anchored to the transition
  //   sentence (and the brain-idle flush waiting for it), a repeated pronunciation item:
  'noask_continue_verdict_echo_dropped', 'card_question_answered_in_substance', 'page_break_anchored', 'auto_newpage_on_advance_flush_waits', 'pronunciation_item_repeated',
  //   Task 46 (voice run 24): the paraphrased re-paint dropped, the stall timer re-armed while speaking:
  'authored_card_paraphrase_dropped', 'render_sync_stall_rearmed',
  //   the dedup family (R49b's retry-context bug lived here):
  'dedup_',
  //   learner-model writes:
  'evidence_', 'segment_evidence', 'mark_segment_complete_cross_lo_rejected',
  //   R58 backward-mark exemption (accepts "advance then mark prior LO"):
  'mark_segment_complete_prior_lo_accepted',
  'advance_', 'inferred_advance_from_segment_card',
  //   latency covers + startup/recovery failures:
  'cover_', 'cutoff_resume', 'warmup_', 'listening_no_dispatch',
  //   problem pipeline:
  'generate_problem_unrendered', 'generated_problem_received',
  'no_problem_available_observed', 'new_problem_keyword',
  'expected_answer_pinned', 'student_problem_detected',
  //   session dynamics + resume:
  'topic_shift', 'fatigue_detected', 'long_session_checkin', 'session_',
  'resume_from_clause', 'mid_session_regreet_dropped', 'duplicate_response',
  'skip_button', 'opener_', 'student_turn_detection_error',
  // Session-triage fixes (2026-09-01): one of the two evidence sessions
  // fixed by this branch was an embed session — these three are its
  // diagnostics, so they must persist for embed sessions too. Full names
  // (not broad prefixes) so unrelated future events under the same
  // family root don't get swept in unintentionally.
  //   a false-assertion kill downgraded because its anchor had gone stale:
  'false_assertion_downgraded_stale_anchor',
  //   a queue-time merge/drop decision for a near-duplicate student final:
  'student_turn_coalesced',
  'pre_audio_supersede',
  'lesson_closed',
  'late_fallback_barge_stopped_speech',
  'post_close_pleasantry_silenced',
  'thinking_cue_chime',
  'thinking_cue_ack_skipped',
  //   the "give me a moment" think-time hold armed for a turn:
  'think_time_hold_set',
  // portal-704e3e01 (2026-09-04): page retitled from the problem that actually
  // renders instead of the authored one from segment advance time.
  'auto_newpage_retitled_from_render',
  // Task 14 §K: a post-turn auto card held off the next part's page.
  'auto_newpage_on_advance_held_for_auto_card',
  // Task 23 §A2: an empty segment page kept the batch (no topic-shift page on top).
  'auto_new_page_skipped_empty_segment_page',
  // Task 29 §D: a fixed-script part page kept the batch (no topic-shift page); a measured-pronunciation turn boarded no spoken problem.
  'auto_new_page_skipped_segment_page', 'spoken_problem_skipped_pronunciation',
  // Task 29 §E: an idle nudge re-asked a pending repeat; the no-speech pronunciation note waited past a nudge turn.
  'idle_nudge_repeat_ask', 'pronunciation_note_held_for_nudge',
  // Task 29 §J1 / §K2: the Q-pin cleared on lesson_closed; a continuation sentence the turn already said.
  'qpin_cleared_closed', 'continuation_duplicate_dropped',
  // Task 24 §C: the transition ask was off the new part (killed once); the part page waits for the transition turn's end.
  'transition_ask_off_part', 'auto_newpage_on_advance_deferred_next_turn',
  // Task 29 §A3: a turn under a pending offer note that did not ask the offer (killed once).
  'transition_offer_missing',
  // Task 30 §A1: an answer to the pending offer / menu kept past the self-voice lookback gates.
  'self_voice_exempt_pending_answer',
  // Task 30 §F1: a spoken sentence that near-copied the one before it.
  'adjacent_duplicate_sentence_dropped',
  // Task 30 §H: a student turn picked an option of the menu the tutor read.
  'menu_pick_resolved',
  // Task 30 §J2: a standalone digit in a language-lesson transcript spelled out.
  'language_digit_words',
  // Task 30 fix round 1 S2: a plan sentence right after a dropped narration sentence.
  'meta_narration_dropped_plan_continuation',
  // Task 30 fix rounds 2–3: the done-frame text backfill filtered; the same question asked a third time (killed once / let through).
  'meta_narration_backfill_filtered', 'same_question_third_time', 'same_question_third_time_unmade',
  // Task 30 fix round 4 R3-7a: a close refused once while the part's required phrases are unsaid.
  'close_before_required_phrases',
  // Task 30 fix round 4 R3-13: the next unasked numbered card question named on a student turn.
  'numbered_question_note_planted',
  // Task 30 fix round 5 R4-3: a glossed brain card replaces a same-text brain card.
  'show_sentence_brain_replace',
  // Task 30 fix round 6 R5-1: the Start opener waited for the lesson plan.
  'opener_waits_for_plan', 'opener_plan_wait_done', 'opener_stood_down_student_spoke',
  // Task 30 fix round 8 A4: the empty-turn fallback re-asked the pending question.
  'empty_turn_fallback_reask',
  'silent_turn_fallback',
  'question_lead_in_held',
  'question_lead_in_dropped',
  'repeat_after_correct_reask_dropped',
  'readiness_ask_dropped',
  'teaching_language_first',
  // Task 39 §B: the off-card retry question dropped; the engine's card question.
  'transition_ask_off_card_dropped', 'transition_ask_engine_fallback',
  // Task 39 §D: a wrap-up / stop choice after the part's entry menu.
  'menu_wrap_up_dropped',
  // Task 39 §E: the offer-accepted turn asked nothing / said "Let's move on.".
  'offer_accepted_no_ask', 'offer_accepted_move_on_dropped',
  // Task 39 fix round 1: R26-1 return ask; R26-3 lone yes to a brain-made choice.
  'non_answer_return_ask', 'lone_yes_choice_note_planted',
  'fixed_script_advance_refused_offer_first',
  // Task 40 §A: two answers=neither verdicts on the same ask.
  'neither_streak_move_on_note_planted', 'neither_streak_reask_dropped', 'neither_streak_confirmed', 'move_on_no_ask_fallback',
  // Task 40 §C: the move-on note and the close note on one turn.
  'move_on_then_close_note',
  // Task 41 §B: a judge-correct reply's ask re-asked.
  'correct_reply_reask_dropped',
  // Task 42 §D: the menu part's authored menu appended by the engine.
  'menu_entry_engine_fallback',
  // Task 31 fix round 9 §D: the brain's own advance plants the part's entry note.
  'fixed_script_entry_note_planted',
  // Task 31 fix round 9 §F: the two-answers check-in note.
  'probe_checkin_note_planted',
  // Tasks 33–35 (final review I-3): the offer re-ask kill, the stop choice,
  // the no-attempt move-on, the answered-question guard, the personal retry.
  'offer_reasked_after_accept',
  'stop_request_choice_planted', 'stop_request_confirmed', 'stop_request_finish_chosen',
  'no_attempt_move_on_note_planted', 'no_attempt_reask_dropped',
  'answered_in_part_note_planted', 'answered_question_reask_dropped',
  'same_question_retry_ask_dropped', 'same_question_retry_move_on',
  // Task 36 §A: the check-in turn's re-ask dropped.
  'probe_reask_dropped',
  // Holistic-pedagogy round (2026-09-05): ledger / recap / homework / guard.
  'gap_inferred', 'gap_recurred',
  // 2026-10-02: ledger-only `wrong` inferred from an answer attempt the
  // tutor corrected (portal-bf533c4b) — the row that explains a gap's signals.
  'ledger_wrong_inferred',
  'recap_offer_armed', 'recap_offer_reply', 'recap_started', 'recap_returned',
  'recap_wrap_nudged', 'recap_overrun', 'recap_offer_unvoiced',
  'practice_assigned', 'practice_assigned_auto', 'practice_assign_failed', 'practice_assign_skipped',
  'homework_announce_dropped', 'stuck_cue_ignored', 'stuck_cue_vetoed', 'opener_retry',
  'mcq_letter_reconciled', 'correction_recheck_dropped', 'embed_config', 'practice_assign_fallback', 'judge_advisory_suppressed', 'posed_computation_kill',
  'profile_commit_final', 'profile_commit_keepalive_skipped',
  'homework_checked',
  'false_praise_opener_kill', 'false_praise_opener_advisory',
  // Task 8: the advisory tier's note only lands when the slot is free — this
  // is what separates "advisory fired" from "the brain was actually told".
  'false_praise_opener_correction_note_planted',
  // R1 2026-09-07: the label-duplicate drop was invisible in embed sessions for months
  'show_equation_label',
  // Task 6, live-check-3 fixes round (2026-09-07): authored_ending_kill — the
  // seed's authored solution-count verdict contradiction guard's trail.
  'authored_ending',
  // Live check 6 nets (2026-09-07, portal-63ee9f2c): spoken problem boarded,
  // auto card on advance, settled-key retirement, generated-problem drop,
  // correction-note hold on an open question, segment-overlong runtime note,
  // MCQ choices on authored cards.
  'spoken_problem_boarded', 'auto_card_on_advance', 'active_problem_resolved',
  'generate_problem_unused_dropped', 'judge_correction_note_timeout_held', 'judge_correction_note_dropped',
  'segment_overlong_note', 'show_segment_card_mcq_choices', 'spoken_equation_boarded',
  // Task 7, live-check-3 fixes round (2026-09-07): pacing_credit_withheld —
  // the judge-flagged-denial withhold that keeps the tutor's own mis-grading
  // out of the student's incorrect streak / struggle ledger. Already covered
  // by the broader 'pacing_' prefix above; named explicitly per-family so the
  // coverage gate documents the decision rather than relying on that prefix's
  // breadth.
  'pacing_credit',
  // Task 12, live-check-3 fixes round (2026-09-07): practice_draft_upserted /
  // practice_draft_empty / practice_draft_failed — homework drafted DURING
  // the session on recurrence / recap still-struggling / incorrect streak.
  'practice_draft',
  // Task 13 fix round 1 (2026-09-07): homework_pointer_spoken — the ONE
  // runtime-spoken sentence that tells the student what was assigned and
  // where. The brain never says it (it cannot see the close tool's result on
  // the brain path), so this event is the only record that it was said.
  'homework_pointer',
  // Task 14, live-check-3 fixes round (2026-09-07): homework_state_rehydrated /
  // homework_state_rehydrate_failed — a resumed page reloading the drafted-LO
  // set + struggle ledger from the server (page memory is lost on resume).
  'homework_state',
  // Task 15, live-check-3 fixes round (2026-09-07): action_pin_set — the
  // homework action pin landing on the board at close.
  'action_pin',
  // Task 16, live-check-3 fixes round (2026-09-07): resume_board_seeded /
  // resume_board_seed_mismatch — addendum A6 investigation hook: what the
  // resume-seed replay actually rebuilt into the catalog (persisted commands
  // vs catalog items/pages), so a resume that scrolls to a remembered card
  // while the catalog offers only one feature leaves a record.
  'resume_board',
  // 2026-10-02 shared prompt cache: turn-1 warm/cold signal per session.
  'cache_start',
  // 2026-10-06 board / graph / flow round (portal-897212b5, portal-347539a7).
  // graph_ineq_check — the inequality gate + region check on a graph (pass /
  // skipped / mismatch / repaired / style aligned). scribble_other_page_dropped
  // and scribble_retargeted_in_view — a mark that would have switched pages.
  // ('killed_render', 'advance_', 'transcript_' and 'tool_call' above already
  // cover killed_render_withheld_answer / _discarded_answer,
  // advance_homework_guard, transcript_follow and the unlocatable-scroll drop.)
  'graph_ineq_', 'scribble_other_page_', 'scribble_retargeted_',
  // ⚠ 2026-10-09 — FOURTH TIME. The text-session round of 2026-10-08 added
  // seven event types and none reached this list: the coverage gate was
  // already red on main (an undecided backlog), so the new failures were
  // invisible inside it, and a partner text session that stalled left no
  // record of why. The gate now has a ratchet that fails on any NEW type
  // while the backlog stays named (scripts/test-embed-debug-coverage.ts).
  //   a typed message vs the automatic opening turn (opening_turn_superseded,
  //   typed_queued_after_opening), and held for the homework plan
  //   (typed_held_for_homework / typed_homework_released / _wait_timeout):
  'opening_turn_superseded', 'typed_',
  //   a failed realtime connect that a text session does not surface:
  'realtime_connect_failed_text',
  //   the wrong-whole-answer reveal guard (_hit / _retry / _fallback):
  'whole_answer_reveal_',
  //   whether the tutor opened a text session or stood down for the student
  //   (text_kickoff, homework_text_kickoff, homework_text_kickoff_skipped),
  //   and which homework problem the session moved to. Older than this
  //   round, never listed; they are the first thing a homework triage asks.
  'text_kickoff', 'homework_text_kickoff', 'homework_current_problem',
  // 2026-10-19 homework ledger: each problem the answer check found solved
  // (also the record a resumed page rebuilds the ledger from).
  'homework_problem_solved',
  // 2026-10-20 one-problem homework: each keyed verdict and the once-only
  // "every key part confirmed" — the homework-problem outcome route reads both.
  KEYED_VERDICT_DEBUG_TYPE, 'homework_problem_done',
  // 2026-11-14 tutor v2: its tutor closed a one-problem session — the outcome reads it as the finish button.
  'homework_session_closed',
  // ('opener_' above covers opener_stall_retry; 'judge' covers
  // judge_precheck_disagreement — a judge issue set aside because a
  // high-confidence answer pre-check and the tutor agreed.)
];

/** The contract's milestone enum (derived from SessionResult — the package
 *  exports the type via this field rather than a standalone alias). */
type SessionMilestone = SessionResult['milestone'];

/** Ranking so the embed reports the FURTHEST milestone reached. Keyed by the
 *  contract enum — assigning a TutorMilestone here proves it maps to a valid
 *  SessionMilestone at compile time. */
const MILESTONE_RANK: Record<SessionMilestone, number> = {
  none: 0,
  first_concept_complete: 1,
  first_try_yourself_success: 2,
  recap_reached: 3,
};
import type { SessionGoal, TranscriptEntry } from '@/lib/tutor/types';
import { EMBED_DOCUMENT_TITLE, partnerFrameTitle } from '@/lib/tutor/portal/partner-frame-metadata';
import { resolveEmbedUiOptions } from '@/lib/tutor/portal/embed-ui-options';
import { v2CanRunSession, resolvePartnerSessionOptions } from '@/lib/tutor/portal/partner-session-options';
import type { MockReviewContext } from '@/lib/tutor/mock-exam/review-focus';
import { sessionStrings } from '@/lib/tutor/i18n/session-strings';
import { SessionStringsProvider } from '@/lib/tutor/i18n/SessionStringsContext';
import type { WhiteboardCommand } from '@core/knowledge/types';
import type { OpenAIVoice } from '@/app/tutor/hooks/useOpenAIRealtime';

type InputMode = 'text' | 'voice';
type InternalEngine = 'claude-brain';

interface EmbedConfig {
  partner_id: string;
  student_id: string;
  student_name?: string;
  subject: string;
  topic?: string;
  /** In-flow fields (partner spec v1.1) — validated by parseLessonContext/parseEntry, not by this type. */
  title?: string;
  entry?: 'in-flow';
  level: string;
  session_goal?: SessionGoal;
  engine?: 'standard' | 'premium';
  locale?: string;
  /** Extra tutor languages for this tenant's sessions, e.g. ["en","ja"]
   *  (normalised by parseTutorLanguages; unsupported codes dropped). Absent ⇒
   *  English-only, unchanged. NEXT_PUBLIC_TUTOR_EXTRA_LANGUAGES=off ignores it. */
  tutor_languages?: string[] | string;
  /** Tutor speaking rate, Cartesia generation_config.speed (0.6–1.5; 1 = normal).
   *  Absent ⇒ unchanged. See lib/tutor/voice/speech-rate.ts. */
  speech_rate?: number | string;
  /** Thinking cue (chime + soft pulse + large "Thinking…" on the stage) while
   *  the tutor prepares a reply. Absent ⇒ off. See lib/tutor/voice/thinking-cue.ts. */
  thinking_cue?: boolean | string | number;
  input_mode?: InputMode;
  /** A voice code (see the voices docs page) or, legacy, a realtime voice name. */
  voice?: string;
  curriculum_module?: string;
  max_duration_minutes?: number;
  /** Demo time-box (P3): the graceful-wrap threshold in minutes. The portal
   *  sets it (alongside an explicit max_duration_minutes) ONLY for the
   *  anonymous timed homepage demo. Clamped to [1, max_duration_minutes - 1],
   *  default max_duration_minutes - 2. Absent for every non-demo session ⇒ no
   *  wrap phase. */
  wrap_at_minutes?: number;
  /** Stable session id minted by the portal (= Session.engineSessionId,
   *  "portal-<uuid>"). When present the engine keys its TutorSession on THIS
   *  instead of minting "embed-<Date.now()>" — unifies the two ids (E4). */
  session_id?: string;
  /** Continue an existing session rather than start fresh (E3). When true AND
   *  the session has a checkpoint within RESUME_MAX_AGE_MS, the engine
   *  rehydrates position + transcript + whiteboard and continues without
   *  auto-opening the mic. Otherwise starts fresh on the same lesson. */
  resume?: boolean;
  /** Task D1b — TRANSIENT session-scoped context from the portal's
   *  StudentContext. Read for THIS session only, never persisted engine-side.
   *  The academy resolves parental opt-out / trial to an absent/empty
   *  social_memory before minting the token. */
  social_memory?: SocialThread[];
  progress_digest?: ProgressDigest;
  /** Opener-recency (part A) — the PREVIOUS session's opener record (kind +
   *  a short content digest, ≤200 chars rendered). Same transient carrier
   *  semantics as social_memory: read for THIS session only, never
   *  persisted engine-side. The portal derives it from the prior session's
   *  captured opener record (outbound loop = part B, not built yet). */
  last_opener?: { kind: string; digest: string };
  /** Task E1 (pedagogy) — the academy's trial-flow marker. When true the
   *  engine resolves the demo-trial journey (opening behavior) and the
   *  brain receives the milestone-mode `<demo_stop>` directive (win boxed
   *  to completing the first concept) instead of the time-budget one.
   *  The academy's trial embed must set is_trial=true when minting the
   *  token; absent/false = not a trial. Only consumed when
   *  NEXT_PUBLIC_TUTOR_PEDAGOGY_OPENER is on. */
  is_trial?: boolean;
  /** A reviewer's link (a partner testing a session): the v2 voice client shows "Pause and leave a note", and
   *  the spoken note is saved in the session record as v2_review_note events (V2FlagBar). */
  review_notes?: boolean;
  /** Asks for the v2 turn engine; honoured only where TUTOR_BRAIN_V2_CLAIM is on. */
  brain_version?: string;
  /** Open-scope session (2026-09-10). When true the student may change the
   *  subject/topic at any point: the brain's propose_plan_swap is honored
   *  (it was silently dropped in the embed before — no handler was wired),
   *  the swap may cross subjects, and the prompt's Rule 7(b) off-domain
   *  deflection is overridden. The marketing demo widget sets it; enrolled
   *  academy sessions do not, and stay scoped to their lesson node. */
  open_scope?: boolean;
  /** Round 4 (E5): the host wants the tutor to open text sessions itself
   *  (any goal). Absent/false ⇒ unchanged (only homework-help auto-opens). */
  tutor_opens?: boolean;
  /** Explicit session-target kind for the opening behavior. 'diagnostic'
   *  makes the opener/calibration no-op AND keeps the completion-gate/
   *  demo-stop machinery off the session — the academy's diagnostic
   *  (assessment) embeds should send it when minting the token. Absent =
   *  derived from curriculum_module presence (lessonNode vs freestyle),
   *  exactly as before. Only consumed when
   *  NEXT_PUBLIC_TUTOR_PEDAGOGY_OPENER is on. */
  target_kind?: 'lessonNode' | 'freestyle' | 'diagnostic';
  /** Teacher persona — the academy sends it for enrolled sessions so the
   *  engine teaches AS that specific teacher (name/intro/style/voice +
   *  identity bounds). Wire shape shared verbatim with the academy — see
   *  src/lib/tutor/ai/teacher-persona.ts. Passed through to the runtime;
   *  only consumed when NEXT_PUBLIC_TUTOR_PEDAGOGY_OPENER is on.
   *  Partners may also send a catalogue persona id (string) or a voice code
   *  as the persona's `voice` — read through resolveEmbedPersona, never raw. */
  teacher?: TeacherPersonaWire | string;
  /** Prerequisite-readiness summary from the course-start diagnostic (prose),
   *  e.g. "the student scored 62% … Shakier foundations: … Already solid: …".
   *  TRANSIENT session-scoped context, same carrier semantics as
   *  progress_digest/last_opener: read for THIS session only, never
   *  persisted engine-side. Absent for every session minted before this
   *  field existed. Only consumed when NEXT_PUBLIC_TUTOR_PEDAGOGY_OPENER is
   *  on. */
  readiness_note?: string;
  /** Spec §C.7 — where tutor-assigned practice lands in the academy UI
   *  ("Unit 2 · Practice"). Presence = the academy renders the homework card. */
  practice_locator?: string;
  /** Spec §C.7 — the student's stated goal, composed by the academy. */
  goal_note?: string;
  /** Task WS3 — the completed mock attempt to review. When session_goal is
   *  'mock-review' the engine fetches the missed-item review context for this
   *  attempt and threads it to the brain. Absent ⇒ plain mock-review greeting
   *  session (degrade, never block). */
  mock_attempt_id?: string;
  /** Review agenda — item ids the student pinned for review (from the mock
   *  report screen). Passed to the context fetch as the `items` param so the
   *  pinned questions lead the focus list. Absent ⇒ pure miss-priority order. */
  mock_item_ids?: string[];
  branding?: {
    primary_color?: string;
    logo_url?: string;
    product_name?: string;
  };
  features?: {
    homework_upload?: boolean;
    text_mode?: boolean;
    voice_mode?: boolean;
    /** Show the "Humor" section of the in-frame ⋯ menu. Absent ⇒ the
     *  partner default, else true (lib/tutor/portal/embed-ui-options.ts). */
    humor_control?: boolean;
    /** Small screens: a labelled "Finish" control in the frame header that
     *  ends the session with `end_intent: 'finish'`. Absent ⇒ the partner
     *  default, else false. */
    mobile_finish?: boolean;
  };
  metadata?: Record<string, unknown>;
}

interface ConversationMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  operation: string;
  timestamp: Date;
  inputAudioTokens?: number;
  outputAudioTokens?: number;
  inputTextTokens?: number;
  outputTextTokens?: number;
}

// Non-authoritative UI config parsing only — see parse-embed-config.ts for
// why this never verifies a signature (that's the API routes' job, via
// verifyEmbedToken/checkEmbedAuth) and for the signed-JWT / legacy-base64 /
// plain-JSON fallback chain this wraps.
function parseToken(tokenParam: string | null): EmbedConfig | null {
  return parseEmbedConfig<EmbedConfig>(tokenParam);
}

/** Origin of the page embedding this iframe. ancestorOrigins is the
 *  reliable signal in Chromium/Safari; referrer is the Firefox fallback.
 *  Returns undefined outside an iframe or when both are unavailable. */
function getEmbeddingHost(): string | undefined {
  try {
    const ancestors = window.location.ancestorOrigins;
    if (ancestors && ancestors.length > 0) return ancestors[0];
    if (document.referrer) return new URL(document.referrer).origin;
  } catch { /* cross-origin quirks — omit */ }
  return undefined;
}

function mapEngine(_engine?: string): InternalEngine {
  // All embeds run on claude-brain. The token's `engine` field is
  // ignored for routing — only kept on the type for backwards
  // compatibility with existing partner JWTs.
  return 'claude-brain';
}

/** How long a token-less embed inside a host frame waits for the host to
 *  reload it (evelyn:embed_needs_token) before showing the token error. */
const EMBED_NEEDS_TOKEN_WAIT_MS = 4000;
/** End screen: show the summary panel even if the final save never settles. */
const FINAL_SAVE_SETTLE_MS = 15_000;

function EmbedSession() {
  const searchParams = useSearchParams();
  const tokenParam = searchParams.get('token');
  const config = useMemo(() => parseToken(tokenParam), [tokenParam]);

  // GAC acceptance 2026-10-21 (round 5): after a top-level reload of the
  // host's page the frame came up as /tutor-portal/embed? — no token — and
  // the student saw the error below. Inside a host frame, ask the host for a
  // fresh frame (it reloads us on its current embed URL) and show a neutral
  // line for a bounded wait; a standalone page with no token still gets the
  // error at once.
  const [askingHost, setAskingHost] = useState(false);
  useEffect(() => {
    if (config || typeof window === 'undefined' || window.parent === window) return;
    setAskingHost(true);
    try { window.parent.postMessage({ type: 'evelyn:embed_needs_token' }, '*'); } catch { /* no host */ }
    const t = setTimeout(() => setAskingHost(false), EMBED_NEEDS_TOKEN_WAIT_MS);
    return () => clearTimeout(t);
  }, [config]);

  // If no valid config, show error
  if (!config) {
    if (askingHost) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-gray-50 p-8">
          <p className="text-sm text-gray-500" role="status">Reconnecting to your session…</p>
        </div>
      );
    }
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 p-8">
        <div className="max-w-md text-center">
          <h1 className="mb-2 text-xl font-bold text-gray-900">Invalid Session Token</h1>
          <p className="text-sm text-gray-600">
            A valid session token is required to start a tutoring session.
            Please check your integration and try again.
          </p>
        </div>
      </div>
    );
  }

  return <EmbedSessionInner config={config} embedToken={tokenParam ?? undefined} />;
}

function EmbedSessionInner({ config, embedToken }: { config: EmbedConfig; embedToken?: string }) {
  // Demo topic choice (2026-10-28): a trial/demo session is open-scope too.
  const openScope = resolveOpenScope({ openScopeClaim: config.open_scope === true, isTrial: config.is_trial === true });
  const tutorOpens = config.tutor_opens === true;
  // In-flow fields (partner spec v1.1): clamped by the parser, never rejected.
  const rawPayload = config as unknown;
  const lessonContext = useMemo(() => parseLessonContext(rawPayload), [rawPayload]);
  const inFlow = useMemo(() => parseEntry(rawPayload) === 'in-flow', [rawPayload]);
  // Host pre-load (spec v1.1 §3): hidden frame, mic held until evelyn:start.
  const searchParams = useSearchParams();
  const prewarm = TUTOR_HOST_START && isPrewarmParam(searchParams.get('prewarm'));
  const tokenExp = useMemo(() => tokenExpSec(rawPayload), [rawPayload]);
  // Persona by catalogue id, voice codes, and a token voice that wins over
  // the persona's: the persona and the voice are the partner's separate picks.
  const persona = useMemo(() => resolveEmbedPersona({ teacher: config.teacher, voice: config.voice }), [config.teacher, config.voice]);
  const teacher = persona.teacher;
  // Open-scope (2026-09-10): subject + lessonPlanId become STATE so a
  // mid-session plan swap can move both. For every non-open-scope token
  // neither setter is ever called and the values equal the old consts.
  const [subject, setSubject] = useState(config.subject);
  // The language the tutor changed the lesson to, mid-lesson (null: the token's own).
  const [switchedLanguage, setSwitchedLanguage] = useState<string | null>(null);
  const [lessonPlanId, setLessonPlanId] = useState<string | undefined>(config.curriculum_module || undefined);
  const level = config.level;
  const topic = config.topic || '';
  const studentName = config.student_name || '';
  // Default to 'concept-review' when the token omits the field: X2 made
  // 'practice' inject a strong no-new-teaching mandate every turn, so an
  // accidental missing field must NOT silently flip lessons into practice
  // mode (the portal always sends the field; sandbox/QA mints may not).
  const sessionGoal: SessionGoal = config.session_goal || 'concept-review';
  // Text-only tutor (2026-09-19): partner-level, from the signed claim only.
  const sessionMode = resolveSessionMode(config.input_mode, process.env.NEXT_PUBLIC_TUTOR_TEXT_MODE);
  // Persisted/reported inputMode must be the RESOLVED mode, not the raw
  // claim: with the kill switch off, a text-claim token runs as voice, and
  // billing/reporting must reflect what actually ran, not what was asked for.
  const inputMode: InputMode = sessionMode;
  const voiceEngine: InternalEngine = mapEngine(config.engine);
  // R38: an openai-provider teacher voice was silently discarded (only the
  // cartesia branch below read teacher.voice) — honor its voiceId ahead of
  // the token-level `voice` field and the 'coral' default.
  const openAIVoice: OpenAIVoice =
    (teacher?.voice?.provider === 'openai' && teacher.voice.voiceId
      ? (teacher.voice.voiceId as OpenAIVoice)
      : isVoiceCode(config.voice) ? undefined : (config.voice as OpenAIVoice | undefined)) || 'coral';
  // Honor the teacher persona's declared voice. A cartesia teacher voice drives
  // Cartesia TTS with that EXACT voiceId (the marketplace teacher's cloned
  // voice); the embed otherwise never wired a TTS provider and fell back to the
  // OpenAI Realtime voice (`openAIVoice`). Absent/openai teacher voice keeps
  // that prior behavior exactly — backward-compatible for existing partners.
  const teacherVoice = teacher?.voice;
  const voiceOverrideId = persona.voiceOverrideId;
  const useCartesiaVoice = !!voiceOverrideId || (teacherVoice?.provider === 'cartesia' && !!teacherVoice.voiceId);
  // 2026-09-15 (Kanzoo sandbox): a token with NO teacher voice at all now
  // defaults to Cartesia with the registry's default voice, so a partner that
  // omits `teacher` hears the same natural voice as every first-party surface
  // instead of the OpenAI Realtime fallback. An explicit openai persona voice
  // is still honored. Flag TUTOR_EMBED_CARTESIA_DEFAULT ('off' = old behavior).
  // The lesson's languages: the token's, until the tutor changes the lesson's language at the student's request
  // (v2/language-switch.ts). From then the changed-to language is the session's: the voice, the recogniser, the
  // labels and what each turn sends all follow from this one value. 'en' is the plain English session (no list).
  const tutorLanguages = useMemo(
    () => (!TUTOR_EXTRA_LANGUAGES ? undefined : switchedLanguage === null ? parseTutorLanguages(config.tutor_languages) ?? undefined : switchedLanguage === 'en' ? undefined : parseTutorLanguages([switchedLanguage]) ?? undefined),
    [config.tutor_languages, switchedLanguage],
  );
  // The wording of this page's own screens (start fallback, expired link, session complete) in the lesson's language.
  const S = sessionStrings(tutorLanguages);
  const useCartesiaDefault = TUTOR_EMBED_CARTESIA_DEFAULT && !teacherVoice && !voiceOverrideId;
  if (useCartesiaDefault && typeof window !== 'undefined') {
    // Served-artifact marker for this behavior (Rule 4) + a breadcrumb when a
    // partner token arrives without a persona.
    console.info('[embed] tts-default-cartesia: no teacher persona in token');
  }
  const ttsProvider = resolveTtsProvider(null, useCartesiaVoice || useCartesiaDefault ? 'cartesia' : undefined, sessionMode);
  const sessionVoiceId = useCartesiaVoice
    ? (voiceOverrideId ?? teacherVoice?.voiceId)
    : useCartesiaDefault
      ? CARTESIA_DEFAULT_VOICE_ID
      : undefined;
  // A lesson taught in another language speaks with a voice native to it (voice/lesson-language.ts): the session's
  // own when it is one of that language's, else the language's voice of the same gender. English lessons: unchanged.
  const cartesiaVoiceId = ttsProvider === 'cartesia' ? lessonVoiceId(tutorLanguages, sessionVoiceId, !sessionVoiceId ? null : cartesiaRegistryVoiceGender(sessionVoiceId) ?? 'partner') : sessionVoiceId;
  // R38 Task 6 fix round: the embed supplies a raw voiceId (not a
  // teacherId), so resolveCartesiaVoice()'s teacher-keyed lookup never runs
  // here — cartesiaSpeedForVoiceId scans by id instead. Elena/Katie is the
  // marketing-demo persona, so this is the surface where the "too fast" bug
  // is most visible; unknown/marketplace voice ids resolve undefined (no
  // speed sent — unchanged behavior for every other partner voice).
  const cartesiaVoiceSpeed = cartesiaSpeedForVoiceId(cartesiaVoiceId);
  // Per-partner behaviour (2026-10-27 merge decisions): opener prefetch on
  // for bilingual sessions only, post-close auto-end on unless a partner row
  // says otherwise. See lib/tutor/portal/partner-session-options.ts.
  const sessionOptions = resolvePartnerSessionOptions({ partnerId: config.partner_id, tutorLanguages });
  const speechRate = parseSpeechRate(config.speech_rate);
  // 2026-10-29: on for every tenant unless the partner row (GameClass off,
  // 2026-11-02) or the token says otherwise; the token wins.
  const thinkingCue = TUTOR_THINKING_CUE && resolveThinkingCueClaim(config.thinking_cue, sessionOptions.thinkingCue);
  // Clamp partner-supplied session length to [1, 120] min. The hard
  // ceiling matches the bound in lib/tutor/lesson-plan/session-budget
  // (MAX_SESSION_MINUTES) and exists to prevent runaway voice-API
  // costs and bad pedagogy from arbitrary partner-supplied values.
  // "Explicit" = the token actually carried max_duration_minutes (vs the
  // defaulted 30). Only an explicit value marks a real time-boxed demo — it
  // gates trial time-mode demo-stop AND the engine's hard wall-clock cap
  // (see VoiceTutorRealtime). A defaulted 30 keeps every non-demo session's
  // behavior exactly as before.
  const maxDurationExplicit =
    typeof config.max_duration_minutes === 'number' && Number.isFinite(config.max_duration_minutes);
  const maxDuration = Math.max(
    1,
    Math.min(120, maxDurationExplicit ? Math.floor(config.max_duration_minutes as number) : 30),
  );
  // Graceful-wrap threshold — meaningful only for a real time-boxed demo, so
  // it's computed only when max_duration_minutes was explicit. Clamp to
  // [1, maxDuration - 1], default maxDuration - 2. Undefined otherwise ⇒ the
  // runtime runs no wrap phase (untimed-demo behavior unchanged).
  const wrapAtMinutes = maxDurationExplicit
    ? Math.max(
        1,
        Math.min(
          maxDuration - 1,
          typeof config.wrap_at_minutes === 'number' && Number.isFinite(config.wrap_at_minutes)
            ? Math.floor(config.wrap_at_minutes)
            : maxDuration - 2,
        ),
      )
    : undefined;
  const branding = config.branding;
  // Per-host chrome choices (Humor section, small-screen Finish control).
  const uiOptions = useMemo(() => resolveEmbedUiOptions(config), [config]);
  // The session runs on the v2 brain (read here once: the pool's wall-clock cap gives a v2 session the overrun margin, Task 7f F).
  // The tutor beside an activity of the host's own app (v2/activity.ts): the token's `activity` claim. It runs on the
  // v2 brain only, whatever the partner's lessons run on; where v2 cannot run the session the claim is ignored.
  const activityOn = useMemo(() => {
    const claim = TUTOR_V2_ACTIVITY ? parseActivityClaim(rawPayload) : { on: false, activity: null };
    const on = claim.on && v2CanRunSession({ sessionGoal, targetKind: config.target_kind, tutorLanguages, standby: !!uiOptions.videoControl, homeworkOnV2: sessionOptions.homeworkOnV2 });
    // Before the session mounts: its first render reads the store (the microphone starts off).
    if (on) enterActivityMode(claim.activity);
    return on;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawPayload]);
  const brainVersion: 'v1' | 'v2' = activityOn ? 'v2' : (sessionOptions.brainVersion === 'v2' || (TUTOR_BRAIN_V2_CLAIM && config.brain_version === 'v2')) && v2CanRunSession({ sessionGoal, targetKind: config.target_kind, tutorLanguages, standby: !!uiOptions.videoControl, homeworkOnV2: sessionOptions.homeworkOnV2 }) ? 'v2' : 'v1';
  const brainVersionRef = useRef(brainVersion);
  brainVersionRef.current = brainVersion;
  // Document title (white-label): the layout serves the neutral "Lesson";
  // once the token is read, add the partner's own product name. Never this
  // site's name.
  useEffect(() => {
    document.title = partnerFrameTitle(EMBED_DOCUMENT_TITLE, branding);
  }, [branding]);

  // Apply branding color as CSS variable
  const brandStyle = branding?.primary_color
    ? { '--brand-color': branding.primary_color } as React.CSSProperties
    : {};

  // Session state. Transcript + whiteboard are mirrored from TutorSession via
  // its callbacks so saveSession + the session_ended postMessage have counts.
  // E4 — id unification: key the engine session on the portal-minted id when
  // the token carries one, so the portal's Session.engineSessionId and the
  // engine's TutorSession.sessionId are the same. Else legacy mint.
  const [sessionId] = useState(() => config.session_id || `embed-${Date.now()}`);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  // Each mirrored command carries its CAPTURE time. Stamping happens once, at
  // mirror-append, and the same stamp rides every subsequent save — stamping
  // at save time (pre-2026-07-15) collapsed the whole board onto the latest
  // periodic flush's `now`, which left replays with zero real WB timing and
  // forced ReplayPlayer's transcript-derived fallback.
  const [whiteboardCommands, setWhiteboardCommands] = useState<{ cmd: WhiteboardCommand; capturedAt: string; sourceMessageIndex?: number }[]>([]);
  // Guards the mirror above against a replayed resume seed (TutorSession/VTR
  // remount while this page persists) — see resume-seed.ts. Same lifetime as
  // the mirror: both live for this embed page instance.
  const resumeSeedGuardRef = useRef(createSeedGuard());
  const [error, setError] = useState<string | null>(null);
  const [sessionEnded, setSessionEnded] = useState(false);
  // The completed (final) save's request has settled (resolved or failed):
  // the summary panel mounts only then, so its POST never races the save.
  const [finalSaveSettled, setFinalSaveSettled] = useState(false);
  // Task 10 (tutor-e2e, text-only mode): mirrors TutorSession's internal
  // brain-busy signal (onBrainBusyChange) so the dev-only __tutorTestState
  // hook below can expose it — the e2e harness's waitForTurn() polls this to
  // know when a brain turn has started/settled.
  const [brainBusy, setBrainBusy] = useState(false);
  const sessionStartRef = useRef(new Date());
  // Active seconds of this session's EARLIER attempts (page mounts), as
  // computed by the server from the recorded attemptSpans. This mount only
  // knows its own clock (sessionStartRef above restarts on every mount), so
  // `evelyn:session_ended` used to report the last sitting alone for a
  // resumed session (515 s for a 37-minute one). Learned from the resume
  // boot's GET (`activeSeconds`) and refreshed by every session-usage POST
  // response (`priorActiveSeconds` — authoritative: it excludes this mount's
  // own span). 0 until either answers, i.e. a first sitting, or a failed
  // request ⇒ this mount's duration alone, exactly the old behaviour.
  const priorActiveSecRef = useRef(0);
  // Partner minute pool: the same response carries `pool` (remaining /
  // exhausted); the handler is assigned further down, once the session handle
  // and end path exist (latest-closure ref, like syncInactiveRef).
  const poolResponseRef = useRef<(j: unknown) => void>(() => {});
  const notePriorActive = useCallback((res: Response) => {
    if (!res.ok) return;
    res.json().then((j: { priorActiveSeconds?: unknown } | null) => {
      const prior = readActiveSecondsField(j?.priorActiveSeconds);
      if (prior != null) priorActiveSecRef.current = prior;
      poolResponseRef.current(j);
    }).catch(() => {});
  }, []);
  // Phase-0 instrumentation (humanlike-latency plan): the embed surface never
  // wired onDebugEvent, so portal sessions persisted ZERO debug events and
  // live latency baselines were uncapturable (found 2026-07-22). Persist a
  // small ALLOWLISTED subset — measurement events only, one short line per
  // turn — not the full /tutor-page firehose (real-student volume).
  const debugEventsRef = useRef<Array<{ type: string; message: string; timestamp: string; data?: Record<string, unknown> }>>([]);
  const lastSavedDebugCountRef = useRef(0);
  // Task 12/13 (portal-00fa1bb7 / -5bc0fc1e / -c3007206): latches the moment
  // this session became real, from WHICHEVER of THREE signals fires first
  // (fix-round-3 renamed this from a name that named only one of them).
  // Three rounds each closed one named entry point and uncovered another —
  // enumerating entry points was the wrong shape of fix, so the third
  // source latches on the INVARIANT instead: a session is one where the
  // tutor actually did something, and every path that costs money ends in a
  // brain turn, which produces transcript. That closes every present and
  // future entry point without naming any of them.
  //  - start_tap (VTR fires it on every orb/mic tap, see resolveStartTap):
  //    covers a tap that FAILS to start — the dead-start class this whole
  //    telemetry effort exists to diagnose. session-started never fires for
  //    that case, so latching on it alone would silently drop dead starts.
  //  - evelyn:session-started (window event, listened for below): covers
  //    gesture/typed-first-message starts, which never emit start_tap.
  //  - transcript GROWTH past the resume baseline (effect further below,
  //    fix-round-3 backstop, baselined in fix-round-4): the "Continue
  //    lesson" overlay resume, the resume-await toolbar (Draw / Text note /
  //    Camera — interactive and gated on nothing during that window) and a
  //    restored try-yourself card all end in a real, costed brain turn
  //    while bypassing both signals above. This is the ONE latch source
  //    that is not an enumeration — it closes the class, not an instance.
  //    It is `> resumeState.transcript.length`, not `> 0`, because a resume
  //    DOES restore transcript at mount with no gesture (VTR's resume-seed
  //    effect calls onTranscriptUpdate straight into this page's
  //    setTranscript); `> 0` made merely PREVIEWING a resumable session
  //    latch, and the resulting abandoned save overwrote the real prior
  //    session's duration/endedAt/status.
  // Keep all three: start_tap and session-started fire EARLIER than the
  // first transcript entry, so the early-flush window opens sooner and a
  // session that dies between tap and first turn still gets its row. The
  // transcript latch is the backstop, not a replacement. `=== null` on each
  // setter means the first signal wins and the rest are no-ops.
  const sessionEngagedAtRef = useRef<number | null>(null);
  // Partner minute pool (spec 2026-10-21 §4.3–4.5). The snapshot is read at
  // mount (and every 60 s until the session engages), re-read at a host
  // start, and kept current from every session-usage response. The cap is
  // latched the moment the session engages: min(token max, the partner's
  // per-session max, what is left in the pool) — WALL clock from
  // sessionEngagedAtRef, standby included (the engine's own time_limit stop
  // counts active time only). poolEndReasonRef carries the reason into
  // evelyn:session_ended the same way hostEndReasonRef does.
  const poolSnapshotRef = useRef<PoolSnapshot | null>(null);
  const poolCapSecRef = useRef<number | null>(null);
  // Task 7f F: the pool's remaining balance when the cap latched: a v2 sitting may run its overrun margin past the cap, never
  // past this.
  const poolRemainingAtLatchSecRef = useRef<number | null>(null);
  // …and the balance as last read, the ceiling on the v2 runtime's own hard stop (sessionStopCeilingMinutes).
  const [poolCeilingMinutes, setPoolCeilingMinutes] = useState<number | undefined>(undefined);
  // W16-E: the pool cap as the sitting's time box (wrap line at cap − 2, hard stop at the cap) when the token has none.
  // W17-C: ...or when the token's box is looser than the pool cap (the GDI links say 30; the pool says 20) — the tighter wins.
  const [poolTimeBoxState, setPoolTimeBoxState] = useState<PoolTimeBox | null>(null);
  const poolEndReasonRef = useRef<'time_limit' | 'minutes_exhausted' | null>(null);
  const poolIdleEndSecRef = useRef<number | null>(null);
  const latchPoolCap = () => {
    if (!TUTOR_PARTNER_POOL || poolCapSecRef.current !== null) return;
    const snap = poolSnapshotRef.current;
    if (!snap || !snap.pooled) return;
    poolCapSecRef.current = effectiveCapSec({
      tokenMaxSec: maxDurationExplicit ? maxDuration * 60 : undefined,
      sessionMaxSec: snap.sessionMaxSec,
      remainingSec: snap.remainingSec,
    });
    poolRemainingAtLatchSecRef.current = snap.remainingSec;
    poolIdleEndSecRef.current = snap.idleEndSec;
  };
  const latchPoolCapRef = useRef(latchPoolCap);
  latchPoolCapRef.current = latchPoolCap;
  // Single definition of the gate (fix-round-1: the reviewer flagged the
  // duplicated three-line check at the two write sites below). A page load
  // is not a session (portal-00fa1bb7 / -5bc0fc1e / -c3007206): hold every
  // tutorsessions write until sessionEngagedAtRef latches, so a load that
  // neither taps, starts, resumes, nor produces transcript writes nothing.
  const sessionNotYetEngaged = () => TUTOR_DEFER_SESSION_DOC && sessionEngagedAtRef.current === null;
  // One continuous lesson (partner spec v1.2). The host reports its video and
  // whether the panel is hidden; standby is derived from that (isStandingBy).
  // The ref is the truth for handlers; the state mirrors it for rendering.
  const lessonHostRef = useRef<LessonHostState>(INITIAL_LESSON_HOST_STATE);
  const [lessonHost, setLessonHost] = useState<LessonHostState>(INITIAL_LESSON_HOST_STATE);
  // Time that is not session time (spec §5): standing by, and a prewarmed
  // frame's wait before its start. Subtracted from every reported duration.
  const inactiveClockRef = useRef<InactiveClock>(
    prewarm && TUTOR_HOST_LESSON ? { totalMs: 0, sinceMs: sessionStartRef.current.getTime() } : INITIAL_INACTIVE_CLOCK,
  );
  const syncInactive = () => {
    if (!TUTOR_HOST_LESSON) return; // flag off ⇒ durations exactly as before
    const waitingPrewarm = prewarm && sessionEngagedAtRef.current === null;
    inactiveClockRef.current = markInactive(
      inactiveClockRef.current,
      waitingPrewarm || isStandingBy(lessonHostRef.current),
      Date.now(),
    );
  };
  const syncInactiveRef = useRef(syncInactive);
  syncInactiveRef.current = syncInactive;
  // 2026-08-07: signature matches VTR's onDebugEvent — the third `data` arg
  // used to be silently dropped here (every embed event persisted without its
  // structured payload). Message truncation mirrors /tutor's collector.
  // 2026-11-09: has the tutor closed the lesson? Read by the unload save, so a
  // tab closed after the goodbye is stored as completed (unloadSaveStatus).
  const lessonClosedRef = useRef(false);
  const addDebugEvent = useCallback((type: string, message: string, data?: Record<string, unknown>) => {
    if (type === 'lesson_closed') lessonClosedRef.current = true;
    else if (type === 'lesson_reopened') lessonClosedRef.current = false;
    if (type === 'start_tap' && sessionEngagedAtRef.current === null) {
      sessionEngagedAtRef.current = Date.now();
      syncInactiveRef.current(); // a prewarmed frame's wait ends here
      latchPoolCapRef.current(); // partner pool: the sitting's wall-clock cap starts now
    }
    if (!EMBED_DEBUG_EVENT_PREFIXES.some((p) => type.startsWith(p))) return;
    debugEventsRef.current.push({
      type,
      message: message.slice(0, 500),
      timestamp: new Date().toISOString(),
      ...(data ? { data } : {}),
    });
  }, []);

  // E3 — resume boot. When the token asks to continue an existing session,
  // read the engine's persisted checkpoint and, if it's within
  // RESUME_MAX_AGE_MS (the engine is the decider — §1.4), rehydrate position +
  // transcript + whiteboard. The first render is gated on this read so the
  // runtime seeds cleanly instead of mounting empty then re-seeding. Any
  // failure / stale / missing checkpoint → fresh start on the same lesson.
  const wantsResume = !!(config.resume && config.session_id);
  const [resumeReady, setResumeReady] = useState(!wantsResume);
  const [resumeState, setResumeState] = useState<TutorResumeState | null>(null);
  // Stale-checkpoint marker (resume-stale opening journey): the checkpoint
  // EXISTED but fell outside RESUME_MAX_AGE_MS, so `resumeState` stays null
  // (cold start) and the runtime gets a light re-orient directive instead.
  // Mutually exclusive with a non-null resumeState (resolveResumeOutcome
  // never returns both). Only consumed when the pedagogy flag is on.
  const [checkpointStale, setCheckpointStale] = useState(false);
  // Boot telemetry (live check 2026-09-06): which of the Plan 2 claims the
  // host actually minted. Presence only — never the values.
  useEffect(() => {
    if (!config) return;
    addDebugEvent('embed_config', `practice_locator=${config.practice_locator ? 'yes' : 'no'} goal_note=${config.goal_note ? 'yes' : 'no'} readiness_note=${config.readiness_note ? 'yes' : 'no'} is_trial=${config.is_trial === true ? 'yes' : 'no'} open_scope=${openScope ? 'yes' : 'no'}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config?.practice_locator, config?.goal_note]);
  useEffect(() => {
    if (persona.notes.length) addDebugEvent('persona_resolved', persona.notes.join(' '));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [persona]);
  useEffect(() => {
    if (!wantsResume) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/tutor/session-usage?sessionId=${encodeURIComponent(sessionId)}`,
          embedToken ? { headers: { 'x-embed-token': embedToken } } : undefined,
        );
        if (res.ok) {
          const prior = await res.json();
          // Time already spent in earlier sittings — counted whether or not
          // the conversation itself is restorable (a stale checkpoint still
          // writes into the same session document).
          const priorActive = readActiveSecondsField(prior?.activeSeconds);
          if (!cancelled && priorActive != null) priorActiveSecRef.current = priorActive;
          if (!cancelled) priorUsageRef.current = readPriorUsageTotals(prior);
          const { state: rs, hadStaleCheckpoint } = resolveResumeOutcome(prior);
          if (!cancelled) {
            if (rs) setResumeState(rs);
            if (hadStaleCheckpoint) setCheckpointStale(true);
          }
        }
      } catch {
        /* fresh start on any read error */
      }
      if (!cancelled) setResumeReady(true);
    })();
    return () => { cancelled = true; };
  }, [wantsResume, sessionId, embedToken]);

  // Task WS3 — mock-review context boot. When the session is a mock-review and
  // the token carries the completed attempt, fetch the missed-item review
  // context and thread it to the brain. Degrade, never block: any non-200 /
  // network failure logs and leaves mockReview undefined, so the session still
  // starts as a plain mock-review greeting session.
  const [mockReview, setMockReview] = useState<MockReviewContext | undefined>(undefined);
  // Fetch (and re-fetch) the mock-review context. `pinItemIds` pins extra
  // items so they lead the focus list — the Agenda drawer's "switch to this
  // question" path. Always setMockReview's the fresh context AND returns it so
  // the caller (VoiceTutorRealtime.pickAgendaItem) can set its ref directly and
  // beat the prop-render race. Degrade, never block: a failure logs and returns
  // undefined, leaving the session running on whatever context it already had.
  const refetchMockReview = useCallback(
    async (pinItemIds?: string[]): Promise<MockReviewContext | undefined> => {
      if (!config.mock_attempt_id) return undefined;
      const ids = pinItemIds?.length ? pinItemIds : config.mock_item_ids;
      const pinned = ids?.length ? `&items=${encodeURIComponent(ids.join(','))}` : '';
      try {
        // M1c Task 5 (fix round 2, CRITICAL B) — same header every other
        // embed fetch in this component attaches: without it the engine
        // route has no verified partner_id claim to resolve identity
        // under, and falls back to 'evelyn'.
        const r = await fetch(
          `/api/tutor/mock-review-context?attemptId=${encodeURIComponent(config.mock_attempt_id)}&studentId=${encodeURIComponent(config.student_id)}${pinned}`,
          embedToken ? { headers: { 'x-embed-token': embedToken } } : undefined,
        );
        if (!r.ok) throw new Error(`context ${r.status}`);
        const ctx = (await r.json()) as MockReviewContext;
        setMockReview(ctx);
        return ctx;
      } catch (e) {
        console.error('[mock-review] context fetch failed — session continues without it:', e);
        return undefined;
      }
    },
    // M1c Task 5 (fix round 3) — embedToken added: the fetch above reads it
    // (line ~471) but the dep array omitted it. Harmless today (embedToken
    // is mount-stable — parsed once from the URL query param, see
    // `EmbedSessionInner`'s props), fixed for correctness anyway.
    [config.mock_attempt_id, config.student_id, config.mock_item_ids, embedToken],
  );
  useEffect(() => {
    if (sessionGoal !== 'mock-review' || !config.mock_attempt_id) return;
    void refetchMockReview();
  }, [sessionGoal, config.mock_attempt_id, refetchMockReview]);

  // Header title: the host's short `title` when present, else the taxonomy
  // label clamped to 80 chars (a stuffed `topic` used to show whole).
  const topicDisplayName = useMemo(
    () => lessonContext?.title
      ? lessonContext.title
      : topic ? clampTitle(buildDisplayName(subject, level, topic)) : `${subject} — ${level}`,
    [lessonContext?.title, subject, level, topic]
  );

  // Text-mode chat, the auto-greeting, voice callbacks, and homework upload
  // all moved into the shared <TutorSession> (per the decision to route typed
  // input through the brain). The embed only mirrors transcript/whiteboard via
  // TutorSession's callbacks for saveSession + the session_ended counts.

  // Save session to DB. 'active' = periodic flush (no endedAt/status);
  // 'completed'/'abandoned' add the end-of-session summary fields.
  //
  // Transcript + whiteboard ride EVERY save, periodic flushes included.
  // They were previously persisted only by the final save, and that save is
  // fragile: beforeunload doesn't fire on tab-kill/laptop-sleep, sendBeacon
  // silently refuses payloads over the UA's ~64KB quota, and a plain fetch
  // is aborted when the parent navigates the iframe away. Observed
  // 2026-07-13: a 47-minute Crimsora session recorded $2.43 of brain cost
  // (cost rides the small progress checkpoints) but ZERO transcript.
  // Mirrors the /tutor page's periodic-flush fix from 2026-04-29.
  // 'backgrounded' (2026-10-19, GAC live test): the tab was hidden. The data
  // goes by beacon, as on unload, but the session is still live — a student
  // switching tabs, or staff opening the admin view beside it, is not an end.
  // Returns a promise only for the `completed` save (settles when its fetches
  // settle — the end-of-lesson summary panel waits on it); otherwise undefined.
  // `endedAs`: the status WRITTEN for an unload save. The save still travels
  // as 'abandoned' does (by beacon); only the stored status differs.
  const saveSession = useCallback((status: 'active' | 'completed' | 'abandoned' | 'backgrounded', endedAs?: 'completed' | 'abandoned'): Promise<unknown> | undefined => {
    const now = new Date();
    // Active time only (spec v1.2 §5): standing by and a prewarmed frame's
    // wait are not session time.
    const duration = Math.round(activeSeconds((now.getTime() - sessionStartRef.current.getTime()) / 1000, inactiveClockRef.current, now.getTime()));
    // A page load is not a session (portal-00fa1bb7 / -5bc0fc1e / -c3007206).
    // The session-usage upsert runs on mount, so browsing the partner's lesson
    // menu minted one abandoned row per click — indistinguishable from a real
    // failed start. sessionNotYetEngaged() latches on WHICHEVER of start_tap,
    // evelyn:session-started, or transcript growth past the resume baseline
    // fires first (see
    // sessionEngagedAtRef above) — a tap that never became a session must
    // still get its row and its telemetry, and so must a session resumed or
    // engaged through a path that never taps or dispatches at all.
    if (sessionNotYetEngaged()) {
      return;
    }
    // Slim base: everything except transcript/whiteboard — always fits the
    // sendBeacon/keepalive body quota, so the end-of-session facts
    // (endedAt, duration, counts, cost) survive even when the full payload
    // can't be delivered.
    const basePayload = {
      sessionId,
      subject,
      topic,
      level,
      sessionGoal,
      inputMode,
      voiceEngine,
      source: 'embed',
      sourcePartnerId: config?.partner_id || undefined,
      sourceHost: getEmbeddingHost(),
      studentName: studentName || undefined,
      studentId: config?.student_id || undefined,
      // Learner summary: [1] is the support language of the summary lines.
      ...(tutorLanguages?.length ? { tutorLanguages } : {}),
      startedAt: sessionStartRef.current.toISOString(),
      // Partner minute pool: the moment the tutor engaged in THIS sitting
      // (start tap / evelyn:start). The server charges wall clock from here.
      attemptEngagedAt: sessionEngagedAtRef.current ? new Date(sessionEngagedAtRef.current).toISOString() : undefined,
      // Task 8h (ruling 3): the margin this sitting has (0 for all but a v2 part-flow lesson): the pool's charge clamp follows it.
      ...(v2StopMarginSecRef.current() > 0 ? { overrunSec: v2StopMarginSecRef.current() } : {}),
      // A session beside an activity is charged its seconds of conversation (partner-pool.ts activityChargedSec).
      ...(activityModeOn() ? { activeSec: activityActiveSec() } : {}),
      duration,
      messageCount: transcript.length,
      whiteboardItemCount: whiteboardCommands.length,
      // Task 4: sendBeacon can't set headers, so the raw embed token rides in
      // the JSON body instead — the session-usage route accepts either.
      ...(embedToken ? { embedToken } : {}),
      ...(status === 'active' || status === 'backgrounded' ? { status: 'active' as const } : { endedAt: now.toISOString(), status: status === 'abandoned' && endedAs ? endedAs : status }),
      // A1: token/cost telemetry + covered topics (were always 0/empty for
      // embed sessions — this is what makes Sonnet-5 cost tracking visible).
      ...brainUsageTotals(),
      ...(() => {
        if (status === 'active' || status === 'backgrounded') return {};
        const summary = sessionHandleRef.current?.getSessionSummary?.();
        return {
          ...(summary?.topicsCovered?.length ? { topicsCovered: summary.topicsCovered } : {}),
          ...(summary?.conceptsCovered?.length ? { conceptsCovered: summary.conceptsCovered } : {}),
          ...(summary?.weakTopics?.length ? { weakTopics: summary.weakTopics } : {}),
        };
      })(),
    };
    // Snapshot the debug-event delta BEFORE building the payload, but do not
    // advance the high-water mark until the events are actually handed off.
    const newDebugEvents = debugEventsRef.current.slice(lastSavedDebugCountRef.current);
    const debugEventsHighWater = lastSavedDebugCountRef.current + newDebugEvents.length;
    const payload = {
      ...basePayload,
      ...(transcript.length > 0 ? {
        transcript: transcript.map(t => ({
          role: t.role,
          text: t.text,
          timestamp: t.timestamp.toISOString(),
          ...(t.whiteboardCommands?.length ? { whiteboardCommands: t.whiteboardCommands } : {}),
          ...(t.pedagogicalIntent ? { pedagogicalIntent: t.pedagogicalIntent } : {}),
        })),
      } : {}),
      ...(whiteboardCommands.length > 0 ? {
        // Stored shape {action, data, timestamp: capture time, sourceMessageIndex?}
        // — one mapping shared with the end-of-lesson PDF (stored-whiteboard.ts).
        whiteboardCommands: toStoredWhiteboardCommands(whiteboardCommands),
      } : {}),
      // Delta-append allowlisted debug events. The high-water mark is NOT
      // advanced here — see commitDebugEvents() below.
      ...(newDebugEvents.length > 0 ? { debugEvents: newDebugEvents } : {}),
    };
    const body = JSON.stringify(payload);

    /** Advance the delta high-water mark. Called ONLY once the events have
     *  actually been handed off — sendBeacon returned true, or a fetch was
     *  issued with `body` (which carries them). Never on a basePayload
     *  fallback: basePayload has no debugEvents, so advancing there loses the
     *  delta forever. That used to be survivable because the fallback could
     *  fire at most once per session; visibilitychange → hidden now calls
     *  saveSession('abandoned') on EVERY tab-hide, so a long session could
     *  drop several deltas — in the round whose whole point is telemetry
     *  survival. Best-effort remains at-most-once by design: a fetch that is
     *  issued and then fails still counts as handed off. */
    const commitDebugEvents = () => { lastSavedDebugCountRef.current = debugEventsHighWater; };

    if (status === 'active') {
      fetch('/api/tutor/session-usage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(embedToken ? { 'x-embed-token': embedToken } : {}) },
        body,
      }).then(notePriorActive).catch(() => {});
      commitDebugEvents();   // issued WITH the events
      return;
    }

    if (status === 'abandoned' || status === 'backgrounded') {
      // sendBeacon returns false (and sends NOTHING) when the payload
      // exceeds the UA's in-flight quota (~64KB) — exactly how the
      // 47-minute transcript vanished on 2026-07-13. Fall back to the slim
      // summary, which always fits; the transcript itself is already in the
      // DB courtesy of the periodic flush above.
      if (navigator.sendBeacon('/api/tutor/session-usage', body)) {
        commitDebugEvents();   // accepted WITH the events
      } else {
        // Slim fallback carries NO debugEvents — leave the high-water mark
        // where it is so the delta rides the next save instead of vanishing.
        navigator.sendBeacon('/api/tutor/session-usage', JSON.stringify(basePayload));
      }
      return;
    }

    // completed: keepalive lets the save outlive the parent navigating the
    // iframe away mid-request (two such nginx 499 aborts observed
    // 2026-07-13) — but keepalive bodies share sendBeacon's ~64KB quota, so
    // an oversized payload goes as slim-keepalive + full best-effort fetch.
    if (new Blob([body]).size <= 60_000) {
      const full = fetch('/api/tutor/session-usage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(embedToken ? { 'x-embed-token': embedToken } : {}) },
        body,
        keepalive: true,
      }).catch(() => {});
      commitDebugEvents();   // issued WITH the events
      return Promise.allSettled([full]);
    } else {
      const slim = fetch('/api/tutor/session-usage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(embedToken ? { 'x-embed-token': embedToken } : {}) },
        body: JSON.stringify(basePayload),
        keepalive: true,
      }).catch(() => {});
      const full = fetch('/api/tutor/session-usage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(embedToken ? { 'x-embed-token': embedToken } : {}) },
        body,
      }).catch(() => {});
      commitDebugEvents();   // the second fetch carries the events
      return Promise.allSettled([slim, full]);
    }
  }, [sessionId, subject, topic, level, sessionGoal, inputMode, voiceEngine, studentName, transcript, whiteboardCommands, embedToken, notePriorActive, tutorLanguages]);

  // Session-quality A1 (2026-07-08): accumulate per-attempt claude-brain
  // token usage so the TutorSession record stops reading 0 tokens / $0 for
  // embed sessions (Vanshika's 25-min session recorded nothing — the usage
  // was on the brain stream's done event all along, never surfaced). Cost
  // is model-aware (registry era, 2026-08-30): the done event stamps the
  // serving model id, priced via the shared rate card; sessions predating
  // the stamp fall back to Sonnet-4.6-era rates (the old hardcoded values).
  // inputTokens excludes cache reads/creations (Anthropic semantics), so
  // totalInputTokens below reports the full billed input volume.
  const FALLBACK_PRICING = { input: 3.0, output: 15.0, cacheRead: 0.3, cacheWrite: 3.75 }; // $/1M tok
  // Earlier sittings' stored totals (resume): this page's saves are raised
  // with $max, so they must carry the earlier sittings too.
  const priorUsageRef = useRef({ totalInputTokens: 0, totalOutputTokens: 0, estimatedCost: 0 });
  const brainUsageRef = useRef({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, cost: 0, model: undefined as string | undefined });
  const handleBrainUsage = useCallback((u: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheCreationTokens: number; model?: string }) => {
    const acc = brainUsageRef.current;
    acc.inputTokens += u.inputTokens;
    acc.outputTokens += u.outputTokens;
    acc.cacheReadTokens += u.cacheReadTokens;
    acc.cacheCreationTokens += u.cacheCreationTokens;
    if (u.model) acc.model = u.model;
    // Priced per turn: a model's rate card can depend on the turn's prompt size.
    const r = rateForPrompt(lookupModelRate(u.model ?? acc.model), u.inputTokens + u.cacheReadTokens + u.cacheCreationTokens);
    acc.cost +=
      (u.inputTokens / 1_000_000) * (r?.input ?? FALLBACK_PRICING.input) +
      (u.outputTokens / 1_000_000) * (r?.output ?? FALLBACK_PRICING.output) +
      (u.cacheReadTokens / 1_000_000) * (r ? (r.cacheRead ?? r.input * 0.1) : FALLBACK_PRICING.cacheRead) +
      (u.cacheCreationTokens / 1_000_000) * (r ? (r.cacheWrite1h ?? 0) : FALLBACK_PRICING.cacheWrite);
  }, []);
  const brainUsageTotals = useCallback(() => {
    const acc = brainUsageRef.current;
    const cost = acc.cost;
    const prior = priorUsageRef.current;
    return {
      totalInputTokens: prior.totalInputTokens + acc.inputTokens + acc.cacheReadTokens + acc.cacheCreationTokens,
      totalOutputTokens: prior.totalOutputTokens + acc.outputTokens,
      estimatedCost: Math.round((prior.estimatedCost + cost) * 10000) / 10000,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A1: local handle so saveSession can read the runtime's session summary
  // (topicsCovered / weakTopics) — previously never consumed on the embed.
  const sessionHandleRef = useRef<RealtimeHandle | null>(null);

  // Furthest pedagogical milestone reached this session (from the runtime).
  // Defaults to 'none'; reported to the portal in session_ended.
  const milestoneRef = useRef<SessionMilestone>('none');
  const handleMilestone = useCallback((m: TutorMilestone) => {
    if (MILESTONE_RANK[m] > MILESTONE_RANK[milestoneRef.current]) milestoneRef.current = m;
  }, []);

  // Opener-recency loop (part B): the runtime reports which opener it used
  // this session (kind + digest, captured once on the opener turn — only
  // fires when NEXT_PUBLIC_TUTOR_PEDAGOGY_OPENER is on). Reported to the
  // portal in session_ended as `opener_record`; the academy stores it and
  // round-trips it back as the next session's EmbedConfig.last_opener so
  // the tutor never opens the same way twice in a row.
  const openerRecordRef = useRef<{ kind: string; digest: string } | null>(null);
  const handleOpenerRecord = useCallback((rec: { kind: string; digest: string }) => {
    openerRecordRef.current = rec;
  }, []);

  // Lesson-phase progress (contract v1.2.0). The two source callbacks fire
  // independently — onLessonProgressChange carries {plan, currentSegmentId}
  // (on plan load + each advance), onCompletedSegmentsChange carries the
  // completed ids — so we hold each in a ref and rebuild from the latest of
  // both. lessonProgressRef holds the last built value for session_ended.
  const planRef = useRef<LessonPlan | null>(null);
  // Task 8h (rulings 2 and 3): the seconds this sitting may run past its pool cap: the margin of a v2 part-flow lesson
  // (time-box.ts v2MarginMin), never past the partner's own max_duration_minutes; 0 for every other sitting (v1, homework, a
  // discussion, a maths lesson, no pool cap). Read by the pooled sitting's end below and sent with each usage report, where it
  // raises the pool's charge clamp for this sitting alone (partner-pool-store.ts).
  const v2StopMarginSec = () => {
    const cap = poolCapSecRef.current;
    if (brainVersionRef.current !== 'v2' || cap === null) return 0;
    return Math.round(v2ClientMarginMin({ mode: sessionMode === 'text' ? 'text' : 'voice', plan: planRef.current, boxMin: cap / 60, ceilingMin: maxDurationExplicit ? maxDuration : undefined }) * 60);
  };
  const v2StopMarginSecRef = useRef(v2StopMarginSec);
  v2StopMarginSecRef.current = v2StopMarginSec;
  const currentSegmentIdRef = useRef<string>('');
  const completedSegmentIdsRef = useRef<string[]>([]);
  const lessonProgressRef = useRef<LessonProgress | null>(null);
  const lastEmittedProgressRef = useRef<string>('');
  // Practice meter (2026-07-17): latest problem-work stats from the
  // runtime; rides the evelyn:progress message as an ADDITIVE field.
  const practiceStatsRef = useRef<{ active: boolean; presented: number; solved: number; streak: number } | null>(null);

  // Build LessonProgress from the latest position and surface it to the
  // portal: a live `evelyn:progress` postMessage (highlights the current pill,
  // updates the portal cache) PLUS a durable checkpoint POST (survives an
  // abrupt close; the authoritative source for the session-progress read +
  // resume). Fires once on plan load (manifest) and on every segment change.
  const emitProgress = useCallback(() => {
    const progress = buildLessonProgress(
      planRef.current,
      currentSegmentIdRef.current,
      completedSegmentIdsRef.current,
    );
    if (!progress) return;
    lessonProgressRef.current = progress;
    // Practice stats fold into the dedup signature so a solve/streak
    // change re-emits even when the segment position didn't move.
    const sig = JSON.stringify({ progress, practice: practiceStatsRef.current });
    if (sig === lastEmittedProgressRef.current) return;
    lastEmittedProgressRef.current = sig;

    window.parent.postMessage({
      type: 'evelyn:progress',
      data: {
        session_id: sessionId,
        lesson_progress: progress,
        // Additive (2026-07-17): live practice meter for the portal strip.
        // Older portals ignore unknown fields — contract-safe.
        ...(practiceStatsRef.current ? { practice: practiceStatsRef.current } : {}),
      },
    }, '*');

    // A page load is not a session (portal-00fa1bb7 / -5bc0fc1e / -c3007206).
    // lessonPlanId (config.curriculum_module) can be set at mount, so a plan
    // load — and this checkpoint — used to fire before any engagement signal,
    // independently of saveSession's gate. Same latch (sessionNotYetEngaged,
    // see sessionEngagedAtRef above), same reasoning: hold the write until
    // the session actually engages (tap, start, resume, or transcript); the
    // postMessage above still tells the parent frame the plan loaded, which
    // is not a DB write.
    if (sessionNotYetEngaged()) {
      return;
    }

    // Identity fields included so this upsert inserts validly if it lands
    // before the first full save (required-field validation on insert).
    fetch('/api/tutor/session-usage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(embedToken ? { 'x-embed-token': embedToken } : {}) },
      body: JSON.stringify({
        sessionId,
        subject, topic, level, sessionGoal, inputMode,
        voiceEngine, source: 'embed',
        sourcePartnerId: config?.partner_id || undefined,
        sourceHost: getEmbeddingHost(),
        studentName: studentName || undefined,
        studentId: config?.student_id || undefined,
        startedAt: sessionStartRef.current.toISOString(),
        lessonProgress: {
          lessonPlanId: progress.lessonPlanId,
          currentSegmentId: progress.currentSegmentId,
          completedSegmentIds: progress.completedSegmentIds,
        },
        // A1: flush running token totals with each checkpoint so telemetry
        // survives an abrupt close (beforeunload doesn't always fire).
        ...brainUsageTotals(),
      }),
    }).then(notePriorActive).catch(() => {});
  }, [sessionId, subject, topic, level, sessionGoal, inputMode, voiceEngine, studentName, embedToken, notePriorActive]);

  // Host-end channel (GreenApple spec 2026-10-02 §1): the host's reason for
  // an `evelyn:host_end`. Set BEFORE VTR's endSession() teardown runs — that
  // handle calls onEndSession with no args, so the reason rides this ref to
  // handleEndSession (same pattern as TutorSession's endIntentRef). Non-null
  // also means "already ending from the host" (a second host_end is ignored).
  const hostEndReasonRef = useRef<HostEndReason | null>(null);
  // Post-once guard: evelyn:session_ended (and the completed save) happen at
  // most once per session, whatever mix of End / host_end / time limit calls
  // handleEndSession (host-end fix round 1).
  const sessionEndedPostedRef = useRef(false);

  // End session — save to DB + notify parent window
  const handleEndSession = useCallback((reason?: 'time_limit', endIntent?: 'finish' | 'discard') => {
    if (sessionEndedPostedRef.current) return;
    sessionEndedPostedRef.current = true;
    const endedReason = reason ?? poolEndReasonRef.current ?? hostEndReasonRef.current ?? undefined;
    // A deliberate discard (round-4 item 5) is an abandonment, not a
    // completion — keep the engine's own record consistent with the
    // portal's abort.
    Promise.resolve(saveSession(endIntent === 'discard' ? 'abandoned' : 'completed'))
      .finally(() => setFinalSaveSettled(true));
    // A stalled keepalive save must not hold the end screen on its spinner:
    // the summary panel copes with a not-yet-saved row (it retries its POST).
    setTimeout(() => setFinalSaveSettled(true), FINAL_SAVE_SETTLE_MS);
    setSessionEnded(true);
    // `duration` = total ACTIVE seconds across the session: this mount's own
    // clock plus the earlier sittings of a resumed session (server-computed,
    // see priorActiveSecRef). Posted synchronously — never waits on the save
    // above; the prior total is whatever the server last told us.
    const duration = endedDurationSeconds(
      activeSeconds((Date.now() - sessionStartRef.current.getTime()) / 1000, inactiveClockRef.current, Date.now()),
      priorActiveSecRef.current,
    );
    const homeworkProblem = homeworkProblemOf(planRef.current);
    // Post message to parent window for partner integration
    window.parent.postMessage({
      type: 'evelyn:session_ended',
      data: {
        session_id: sessionId,
        duration,
        message_count: transcript.length,
        whiteboard_items: whiteboardCommands.length,
        // Demo time-box (P3): additive — present ONLY when the engine's hard
        // wall-clock cap ended the session (not the student's End button), so
        // the portal can distinguish a timed-out demo from a normal finish.
        // Host-end (2026-10-02): the host's `evelyn:host_end` reason rides
        // the same additive field ('finished' | 'minutes_exhausted' |
        // 'no_input' | 'idle' | 'paused' — a per-problem homework pause, with
        // a short saved line instead of the goodbye); absent on a plain End/Pause as before.
        ...(endedReason ? { ended_reason: endedReason } : {}),
        // Round-4 item 5 (additive): the Adaptive-menu Finish/Discard choice.
        // The portal branches on it (finish → finalize, discard → abort);
        // absent on a plain End/Pause, so older portals see no change.
        ...(endIntent ? { end_intent: endIntent } : {}),
        // Real engine milestone (value-boxed). 'none' if the student bailed
        // before completing a concept — the portal consumes this directly.
        milestone: milestoneRef.current,
        // Final lesson position (contract v1.2.0). Omitted for free-conversation
        // sessions with no plan (lessonProgressRef stays null).
        ...(lessonProgressRef.current ? { lesson_progress: lessonProgressRef.current } : {}),
        // One-problem homework (2026-10-20, additive, informational): which
        // problem of which sheet this session was. The academy keeps its own
        // Session row; absent for every other plan.
        ...(homeworkProblem ? { homework_problem: { parent_plan_id: homeworkProblem.parentPlanId, n: homeworkProblem.n } } : {}),
        // Opener-recency loop (part B): which opener the tutor used this
        // session — the academy stores it and round-trips it as the next
        // session's last_opener. Only present when the pedagogy flag is on
        // (capture is flag-gated in the runtime).
        ...(openerRecordRef.current ? { opener_record: openerRecordRef.current } : {}),
        // Social-extraction carrier (Task D3 loop): a role/text transcript
        // (capped to the last 200 entries) the academy forwards on its
        // session-result emit so server-side thread extraction can run.
        // The academy applies the consent guards (non-trial, memory level,
        // parental opt-out) before forwarding; sending here is inert until
        // it does. Gated on the same pedagogy flag as the capture.
        ...(TUTOR_PEDAGOGY_OPENER_EMBED
          ? {
              transcript: transcript.slice(-200).map((t) => ({
                role: t.role === 'tutor' ? ('tutor' as const) : ('student' as const),
                text: t.text,
              })),
            }
          : {}),
      },
    }, '*');
  }, [saveSession, sessionId, transcript, whiteboardCommands.length]);
  // Latest-closure mirrors for the host-end listener below (its effect
  // subscribes once).
  const handleEndSessionRef = useRef(handleEndSession);
  handleEndSessionRef.current = handleEndSession;
  const sessionEndedRef = useRef(sessionEnded);
  sessionEndedRef.current = sessionEnded;

  // Task E8: mobile "expand" mode. The portal (task P6) owns the visual
  // growth — this iframe just relays the tap. SessionStage (deep inside
  // TutorSession's slot tree) owns the rail button and its own
  // expanded/collapsed state, and reaches this postMessage sender the same
  // way its transcript button already reaches SessionStage from up here
  // ('evelyn:open-transcript'), just running the other direction: a window
  // event SessionStage dispatches, relayed here to window.parent. Fixed
  // cross-repo contract with portal task P6 — do not rename either message.
  useEffect(() => {
    const relay = (type: 'evelyn:expand' | 'evelyn:collapse') => () => {
      window.parent.postMessage({ type }, '*');
    };
    const onExpand = relay('evelyn:expand');
    const onCollapse = relay('evelyn:collapse');
    window.addEventListener('evelyn:expand', onExpand);
    window.addEventListener('evelyn:collapse', onCollapse);
    return () => {
      window.removeEventListener('evelyn:expand', onExpand);
      window.removeEventListener('evelyn:collapse', onCollapse);
    };
  }, []);

  // Host-end channel (GreenApple spec 2026-10-02 §1): the host asks the
  // engine to end the session itself instead of dropping the iframe, so the
  // final flush (gaps, evidence, learner deltas) still runs. Accepted only
  // from window.parent, origin-checked against the embedding host when it is
  // known. Runs VTR's FULL endSession teardown with a fixed goodbye line (no
  // model call); onEndSession → handleEndSession then posts session_ended
  // with ended_reason = the host's reason. Once per session.
  useEffect(() => {
    const expectedOrigin = getEmbeddingHost();
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent || window.parent === window) return;
      if (!isAllowedHostOrigin(event.origin, expectedOrigin)) return;
      const parsed = parseHostEnd(event.data);
      if (!parsed) return;
      const h = sessionHandleRef.current;
      if (!shouldAcceptHostEnd({
        hostEndStarted: hostEndReasonRef.current !== null,
        teardownStarted: h?.isEnding?.() === true,
        sessionEndedPosted: sessionEndedPostedRef.current || sessionEndedRef.current,
      })) return;
      hostEndReasonRef.current = parsed.reason;
      if (h?.endSession) h.endSession({ farewell: goodbyeFor(parsed.reason) });
      else handleEndSessionRef.current();
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // Host start (spec v1.1 §3, Drop 2): the host's "Ask Tutor" click posts
  // `evelyn:start`, which runs the SAME path as the Start tap
  // (handle.startSession → mic, audio unlock, bridge line, kickoff). Accepted
  // once, only from window.parent on the embedding origin. A start that lands
  // before the session component mounts waits for its handle; one that lands
  // before the relay connects takes VTR's queued-start path. Audio started
  // without a gesture inside the frame can be refused (some Safari): then the
  // frame shows one "Tap to hear your tutor" button and the start runs on
  // that tap instead.
  const hostStartAcceptedRef = useRef(false);
  const [startBlocked, setStartBlocked] = useState<null | 'autoplay' | 'token_expired' | 'minutes_exhausted'>(null);
  const blockStart = useCallback((reason: 'autoplay' | 'token_expired' | 'minutes_exhausted') => {
    setStartBlocked(reason);
    addDebugEvent('start_blocked', `reason=${reason}`);
    window.parent.postMessage({ type: 'evelyn:start_blocked', reason }, '*');
  }, [addDebugEvent]);
  // Partner minute pool read (GET /api/tutor/partner-pool). Resolves null on
  // any failure and keeps the last good snapshot: an unreadable pool never
  // blocks a student (fail open), it just stops being enforced for this sitting.
  const fetchPoolSnapshot = useCallback(async (timeoutMs?: number): Promise<PoolSnapshot | null> => {
    if (!TUTOR_PARTNER_POOL || !embedToken) return null;
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = timeoutMs && ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetch('/api/tutor/partner-pool', { headers: { 'x-embed-token': embedToken }, cache: 'no-store', signal: ctrl?.signal });
      if (!res.ok) throw new Error(`http ${res.status}`);
      const j = (await res.json()) as { error?: string } | null;
      const snap = poolSnapshotFromWire(j);
      poolSnapshotRef.current = snap;
      if (snap.pooled) {
        poolIdleEndSecRef.current = snap.idleEndSec;
        setPoolTimeBoxState(poolTimeBox({ tokenMaxMinutes: maxDurationExplicit ? maxDuration : null, pooled: true, capSec: effectiveCapSec({ sessionMaxSec: snap.sessionMaxSec, remainingSec: snap.remainingSec }) }));
        setPoolCeilingMinutes(snap.remainingSec / 60);
        addDebugEvent('partner_pool_snapshot', `remaining=${snap.remainingSec} cap=${snap.capSec} session_max=${snap.sessionMaxSec} exhausted=${snap.exhausted}`);
      } else if (j?.error === 'unavailable') {
        addDebugEvent('partner_pool_unavailable', 'read=unavailable');
      }
      return snap;
    } catch (err) {
      if (poolSnapshotRef.current === null) poolSnapshotRef.current = { pooled: false };
      addDebugEvent('partner_pool_unavailable', `err=${(err as Error)?.message ?? 'unknown'}`);
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }, [embedToken, addDebugEvent, maxDurationExplicit, maxDuration]);
  // Mount read, repeated every 60 s until the session engages, so a pool that
  // empties while the frame sits prewarmed shows the "used up" overlay before
  // the student's tap (the tap itself never passes runHostStart).
  useEffect(() => {
    if (!TUTOR_PARTNER_POOL || !embedToken) return;
    let cancelled = false;
    let blocked = false;
    const read = () => void fetchPoolSnapshot().then((snap) => {
      if (cancelled || blocked || !snap || !snap.pooled || !snap.exhausted) return;
      if (sessionEngagedAtRef.current !== null || hostStartAcceptedRef.current) return;
      blocked = true;
      blockStart('minutes_exhausted');
    });
    read();
    const t = setInterval(() => {
      if (sessionEngagedAtRef.current !== null || blocked) { clearInterval(t); return; }
      read();
    }, 60_000);
    return () => { cancelled = true; clearInterval(t); };
  }, [embedToken, fetchPoolSnapshot, blockStart]);
  // Autoplay probe: a throwaway AudioContext shares the frame's autoplay
  // permission with the real one; only 'running' means audio is heard.
  const probeAutoplay = useCallback(async (): Promise<AudioContextState | 'unavailable'> => {
    let state: AudioContextState | 'unavailable' = 'unavailable';
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctx) {
        const probe = new Ctx();
        await Promise.race([probe.resume().catch(() => {}), new Promise((r) => setTimeout(r, 300))]);
        state = probe.state;
        void probe.close().catch(() => {});
      }
    } catch { state = 'unavailable'; }
    return state;
  }, []);
  const runHostStart = useCallback(() => {
    const startedAt = Date.now();
    const deadline = startedAt + 60_000;
    let awaitedVideo = false;
    const tryStart = () => {
      // A host video's first report may land just after the start: wait for
      // it briefly so the opening turn knows where the video is.
      const videoWait = {
        hostVideo: TUTOR_HOST_LESSON && uiOptions.videoControl,
        videoKnown: lessonHostRef.current.video !== null,
        waitedMs: Date.now() - startedAt,
      };
      if (shouldAwaitVideoState(videoWait)) { awaitedVideo = true; setTimeout(tryStart, 25); return; }
      if (awaitedVideo) {
        addDebugEvent('host_start_video_wait', videoWait.videoKnown ? `ms=${videoWait.waitedMs} video=known` : `ms=${HOST_START_VIDEO_WAIT_MS} video=unknown`);
        awaitedVideo = false;
      }
      const h = sessionHandleRef.current;
      if (h?.startSession) { h.startSession(); return; }
      if (Date.now() < deadline) setTimeout(tryStart, 100);
      else addDebugEvent('host_start_ignored', 'why=no_session_handle');
    };
    // Partner minute pool (spec 2026-10-21 §4.3): a fresh read (≤ 1.5 s, else
    // the last snapshot) gates the start; no pool or an unreadable one starts
    // the session exactly as before.
    void (async () => {
      if (TUTOR_PARTNER_POOL && embedToken) {
        const fresh = await fetchPoolSnapshot(1_500);
        const decision = startDecision(fresh ?? poolSnapshotRef.current ?? { pooled: false });
        if (!decision.start) { blockStart(decision.reason); return; }
        latchPoolCapRef.current();
      }
      tryStart();
    })();
  }, [addDebugEvent, uiOptions.videoControl, embedToken, fetchPoolSnapshot, blockStart]);
  useEffect(() => {
    if (!TUTOR_HOST_START) return;
    const expectedOrigin = getEmbeddingHost();
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent || window.parent === window) return;
      if (!isAllowedHostOrigin(event.origin, expectedOrigin)) return;
      if (!parseHostStart(event.data)) return;
      const decision = decideHostStart({
        hostStartAccepted: hostStartAcceptedRef.current,
        sessionStarted: sessionEngagedAtRef.current !== null,
        ending: sessionHandleRef.current?.isEnding?.() === true || sessionEndedPostedRef.current,
        tokenExpSec: tokenExp,
        nowMs: Date.now(),
      });
      if (!decision.accept) {
        addDebugEvent('host_start_ignored', `why=${decision.why}`);
        if (decision.why === 'token_expired') blockStart('token_expired');
        return;
      }
      hostStartAcceptedRef.current = true;
      addDebugEvent('host_start', `prewarm=${prewarm}`);
      void (async () => {
        if (isAutoplayBlocked(await probeAutoplay())) blockStart('autoplay');
        else runHostStart();
      })();
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [addDebugEvent, blockStart, runHostStart, probeAutoplay, prewarm, tokenExp]);

  // evelyn:ready — posted once when the relay first connects (warm). Additive;
  // hosts that never prewarm ignore it.
  const handleRelayReady = useCallback(() => {
    if (!TUTOR_HOST_START) return;
    if (prewarm) addDebugEvent('prewarm_ready', 'relay connected');
    window.parent.postMessage({ type: 'evelyn:ready' }, '*');
  }, [prewarm, addDebugEvent]);

  // A warm frame left unstarted for PREWARM_IDLE_MS reloads itself (fresh
  // relay and provider tokens) unless the token has expired by then.
  useEffect(() => {
    if (!prewarm) return;
    const t = setTimeout(() => {
      if (hostStartAcceptedRef.current || sessionEngagedAtRef.current !== null) return;
      const action = prewarmIdleAction(tokenExp, Date.now());
      addDebugEvent('prewarm_expired', `action=${action}`);
      if (action === 'reload') window.location.reload();
    }, PREWARM_IDLE_MS);
    return () => clearTimeout(t);
  }, [prewarm, tokenExp, addDebugEvent]);

  // ── One continuous lesson (partner spec v1.2) ──────────────────────────
  // Standby while the host's video plays or the panel is hidden; wake on a
  // student question or a host moment; the whole-lesson timeline feeds the
  // per-turn <lesson_video> window; the tutor can resume the video.
  const timelineRef = useRef<TimelineEntry[] | null>(null);
  const lastStandbyPostedRef = useRef(false);
  /** Set by an exit-ticket moment; cleared when the tutor stands by again. */
  const recapRef = useRef(false);
  const resumeConfirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dispatchLessonHost = useCallback((e: LessonHostEvent) => {
    const next = reduceLessonHost(lessonHostRef.current, e, Date.now());
    if (next === lessonHostRef.current) return;
    const prev = lessonHostRef.current;
    lessonHostRef.current = next;
    // The position is read from the ref; re-render only for what is drawn.
    if (next.video !== prev.video || next.hostPaused !== prev.hostPaused || next.wokeAtMs !== prev.wokeAtMs || next.questionOpen !== prev.questionOpen) setLessonHost(next);
    syncInactiveRef.current();
    // Posted on a CHANGE only: a host may report its video state very often.
    const standingBy = isStandingBy(next);
    if (standingBy) recapRef.current = false;
    if (standingBy === lastStandbyPostedRef.current) return;
    lastStandbyPostedRef.current = standingBy;
    window.parent.postMessage({ type: 'evelyn:standby', standing_by: standingBy }, '*');
  }, []);

  const postVideoCommand = useCallback((command: 'play' | 'pause', source: 'student' | 'tutor') => {
    addDebugEvent('video_command', `command=${command} source=${source}`);
    window.parent.postMessage({ type: 'evelyn:video_command', command, source }, '*');
  }, [addDebugEvent]);

  // ── Question read-aloud (partner spec v1.6) ─────────────────────────────
  // The frame speaks a host question when it appears and one short line
  // after a correct answer. No model call; the tutor stands by throughout,
  // so none of it is session time. A wrong answer arrives as the host's
  // moment and wakes the tutor as before.
  const questionRead = TUTOR_HOST_LESSON && TUTOR_HOST_QUESTION_READ && sessionOptions.questionRead;
  /** Bumped by every question, answer, moment and wake: an older line that
   *  was still waiting (autoplay probe) is not spoken after it. */
  const hostLineSeqRef = useRef(0);
  const hostAudioOkRef = useRef(false);
  const lastEncouragementRef = useRef<string | null>(null);
  /** The question the frame last read aloud (for the wrong-answer moment). */
  const readQuestionRef = useRef<{ questionId?: string; text: string; atMs: number } | null>(null);
  const speakHostLine = useCallback(async (kind: 'question' | 'encouragement', text: string, questionId?: string): Promise<boolean> => {
    const seq = ++hostLineSeqRef.current;
    const id = questionId ? ` id=${questionId}` : '';
    const skip = (why: string) => { addDebugEvent('host_line_skipped', `kind=${kind}${id} why=${why}`); return false; };
    // Before the session has started nothing in the frame has played yet:
    // audio the browser will not play would sit queued and come out later.
    if (!hostAudioOkRef.current && sessionEngagedAtRef.current === null) {
      if (isAutoplayBlocked(await probeAutoplay())) return skip('autoplay');
      if (seq !== hostLineSeqRef.current) return skip('superseded');
    }
    hostAudioOkRef.current = true;
    const h = sessionHandleRef.current;
    if (!h?.speakHostLine) return skip('no_session_handle');
    const result = h.speakHostLine(text);
    if (result !== 'spoken') return skip(result);
    addDebugEvent('host_line_spoken', `kind=${kind}${id} started=${sessionEngagedAtRef.current !== null} chars=${text.length} "${text.slice(0, 80)}"`);
    return true;
  }, [addDebugEvent, probeAutoplay]);
  const stopHostLine = useCallback(async (why: string) => {
    hostLineSeqRef.current += 1;
    const r = await sessionHandleRef.current?.stopHostLine?.();
    if (r?.cut) addDebugEvent('host_line_cut', `why=${why}`);
  }, [addDebugEvent]);

  // The host's reports of its activity (v2/activity.ts): what is open, the screen after each thing the student does,
  // each answer entered. They go to the page's record; the session's turns read it (useV2Turns).
  useEffect(() => {
    if (!activityOn) return;
    const expectedOrigin = getEmbeddingHost();
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent || window.parent === window) return;
      if (!isAllowedHostOrigin(event.origin, expectedOrigin)) return;
      const opened = parseActivityOpen(event.data);
      if (opened) { hostActivityOpened(opened.activity, opened.board); addDebugEvent('activity_open', `id=${opened.activity.id ?? ''} title=${opened.activity.title ?? ''} answer=${opened.activity.answer ? 'given' : 'none'} how_to=${opened.activity.howTo ? 'given' : 'none'} board=${opened.board ? opened.board.length : 0}`); return; }
      const question = parseActivityQuestion(event.data);
      if (question) { hostActivityQuestion(question); addDebugEvent('activity_question', `answer=${question.answer ? 'given' : 'none'}`); return; }
      const state = parseActivityState(event.data);
      // No log line for each move: a host may report every drop.
      if (state) { hostActivityState(state.board, state.action); return; }
      const answer = parseActivityAnswer(event.data);
      if (answer) { hostActivityAnswer(answer.check, answer.board); addDebugEvent('activity_answer', `${answer.check.correct ? 'correct' : 'wrong'} attempt=${answer.check.attempt ?? ''} given=${(answer.check.given ?? '').slice(0, 40)}`); return; }
      // A message of this family that could not be read is worth a line: a host's first integration is by trial.
      const type = (event.data as { type?: unknown } | null)?.type;
      if (typeof type === 'string' && type.startsWith('evelyn:activity_')) addDebugEvent('activity_message_unread', `type=${type.slice(0, 60)} keys=${Object.keys(event.data as object).slice(0, 12).join(',')}`);
    };
    window.addEventListener('message', onMessage);
    // The panel can now be told: a host that sent its activity before this point sends it again on this message.
    if (window.parent !== window) window.parent.postMessage({ type: 'evelyn:activity_ready' }, '*');
    return () => window.removeEventListener('message', onMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activityOn]);

  useEffect(() => {
    if (!TUTOR_HOST_LESSON) return;
    const expectedOrigin = getEmbeddingHost();
    const cacheKey = lessonCacheKey(embedToken);
    const applyLesson = (lesson: NonNullable<ReturnType<typeof parseLessonTimeline>>, source: 'host' | 'cache') => {
      timelineRef.current = lesson.entries;
      const st = timelineStats(lesson.entries);
      addDebugEvent(source === 'cache' ? 'lesson_timeline_restored' : 'lesson_timeline', `received=${lesson.received} kept=${lesson.entries.length} cut=${lesson.cut} speech=${st.speech} visual=${st.visual} slide=${st.slide} quiz=${st.quiz} question=${st.question} chars=${st.chars} kinds=${Object.entries(lesson.rawKinds).map(([k, n]) => `${k}:${n}`).join(',')}`);
      // How the host shapes each kind of entry (keys only, no content) and the
      // question types it sent: enough to read a new host payload from prod.
      addDebugEvent('lesson_timeline_shapes', `${Object.entries(lesson.shapes).map(([k, keys]) => `${k}=[${keys}]`).join(' ')} question_types=${Object.entries(lesson.questionTypes).map(([k, n]) => `${k}:${n}`).join(',') || '-'}`);
    };
    // The host posts the lesson once, on the first ready; a frame that
    // reloaded itself (30 idle minutes) takes it back from sessionStorage.
    if (cacheKey && timelineRef.current === null) {
      try {
        const raw = sessionStorage.getItem(cacheKey);
        const cached = raw ? parseLessonTimeline(JSON.parse(raw)) : null;
        if (cached) applyLesson(cached, 'cache');
      } catch { /* no storage, or a stale/odd value: the host's next lesson message wins */ }
    }
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent || window.parent === window) return;
      if (!isAllowedHostOrigin(event.origin, expectedOrigin)) return;
      const video = parseVideoState(event.data);
      if (video) {
        const before = lessonHostRef.current.video;
        dispatchLessonHost({ type: 'video_state', state: video.state, positionSeconds: video.positionSeconds, durationSeconds: video.durationSeconds });
        // Persist changes of state only — a host may report its position often.
        if (video.state !== before) addDebugEvent('video_state', `state=${video.state} pos=${video.positionSeconds ?? ''}${video.durationSeconds !== null ? ` dur=${video.durationSeconds}` : ''}`);
        if (video.state === 'playing' && resumeConfirmTimerRef.current) {
          clearTimeout(resumeConfirmTimerRef.current);
          resumeConfirmTimerRef.current = null;
        }
        return;
      }
      const moment = parseMoment(event.data);
      if (moment) {
        // A position sent in milliseconds is corrected against the video's own report.
        const sentPos = moment.positionSeconds;
        moment.positionSeconds = reconcileMomentPosition(sentPos, currentPositionSeconds(lessonHostRef.current, Date.now()));
        // An untagged visual at the very end of the lesson is its exit ticket.
        const inferred = inferExitTicket(moment, { timeline: timelineRef.current, durationSeconds: lessonHostRef.current.durationSeconds });
        if (inferred) moment.kind = 'exit_ticket';
        // Spec v1.6: this moment follows a question the frame read aloud (the
        // wrong answer). Stop the read if it is still going; tell the tutor.
        const readAloud = questionRead && momentFollowsRead(readQuestionRef.current, moment, Date.now());
        if (questionRead) void stopHostLine('moment');
        addDebugEvent('moment_received', `kind=${moment.kind}${inferred ? ` (inferred: ${inferred})` : ''} pos=${moment.positionSeconds ?? ''}${moment.positionSeconds !== sentPos ? ` (sent ${sentPos}, read as ms)` : ''}${moment.options ? ` options=${moment.options.length}` : ''}${readAloud ? ' read_aloud=1' : ''}`);
        dispatchLessonHost({ type: 'moment', positionSeconds: moment.positionSeconds });
        // An exit ticket: the lesson window carries the whole lesson until the
        // tutor hands back to the video (standby), so the recap can draw on it.
        if (moment.kind === 'exit_ticket') recapRef.current = true;
        sessionHandleRef.current?.deliverMoment?.(renderMomentDirective(moment, { readAloud }), momentBanner(moment));
        return;
      }
      const hostQuestion = parseHostQuestion(event.data);
      if (hostQuestion) {
        const id = hostQuestion.questionId ? ` id=${hostQuestion.questionId}` : '';
        if (!questionRead) { addDebugEvent('host_question_skipped', `why=off${id}`); return; }
        // A tutor in conversation with the student is not interrupted to read
        // a question out, and it does not go back to standing by.
        if (!questionTakesOver(lessonHostRef.current, { started: sessionEngagedAtRef.current !== null, nowMs: Date.now() })) {
          addDebugEvent('host_question_skipped', `why=tutor_awake${id}`);
          return;
        }
        const pos = reconcileMomentPosition(hostQuestion.positionSeconds, currentPositionSeconds(lessonHostRef.current, Date.now()));
        dispatchLessonHost({ type: 'question', positionSeconds: pos });
        addDebugEvent('host_question', `pos=${pos ?? ''}${id} type=${hostQuestion.questionType ?? '-'} chars=${hostQuestion.text.length}`);
        void speakHostLine('question', questionReadLine(hostQuestion), hostQuestion.questionId).then((spoken) => {
          readQuestionRef.current = spoken ? { questionId: hostQuestion.questionId, text: hostQuestion.text, atMs: Date.now() } : null;
        });
        return;
      }
      const hostAnswer = parseHostAnswer(event.data);
      if (hostAnswer) {
        const id = hostAnswer.questionId ? ` id=${hostAnswer.questionId}` : '';
        if (!questionRead) { addDebugEvent('host_answer', `correct=${hostAnswer.correct}${id} ignored=off`); return; }
        addDebugEvent('host_answer', `correct=${hostAnswer.correct}${id} standing_by=${isStandingBy(lessonHostRef.current)}`);
        void (async () => {
          // The student answered: the read stops at once, mid-sentence if need be.
          await stopHostLine('answer');
          // A wrong answer is the host's moment to send; nothing is said here.
          if (!hostAnswer.correct) return;
          const done = (spoken: boolean) => {
            addDebugEvent('question_done', `spoken=${spoken}${id}`);
            window.parent.postMessage(questionDoneMessage({ questionId: hostAnswer.questionId, spoken }), '*');
          };
          // Awake = the student is talking with the tutor: no canned line over that.
          if (!isStandingBy(lessonHostRef.current)) { done(false); return; }
          const line = pickEncouragement(lastEncouragementRef.current);
          const seqBefore = hostLineSeqRef.current;
          if (!(await speakHostLine('encouragement', line, hostAnswer.questionId))) { done(false); return; }
          lastEncouragementRef.current = line;
          // The host resumes its video on question_done: wait for the line to
          // be heard (bounded), unless something newer took its place.
          const until = Date.now() + HOST_LINE_DONE_MAX_MS;
          const wait = setInterval(() => {
            const superseded = hostLineSeqRef.current !== seqBefore + 1;
            if (!superseded && Date.now() < until && sessionHandleRef.current?.isHostLineSpeaking?.()) return;
            clearInterval(wait);
            if (!superseded) done(true);
          }, 100);
        })();
        return;
      }
      const lesson = parseLessonTimeline(event.data);
      if (lesson) {
        applyLesson(lesson, 'host');
        if (cacheKey) {
          try {
            const raw = JSON.stringify(event.data);
            if (raw.length <= LESSON_CACHE_MAX_CHARS) sessionStorage.setItem(cacheKey, JSON.stringify(event.data));
          } catch { /* quota or no storage: the lesson still applies for this load */ }
        }
        return;
      }
      const hostPause = parseHostPause(event.data);
      if (hostPause) {
        addDebugEvent('host_pause', `reason=${hostPause.reason}`);
        dispatchLessonHost({ type: 'host_pause' });
        return;
      }
      if (parseHostResume(event.data)) {
        addDebugEvent('host_resume', '');
        dispatchLessonHost({ type: 'host_resume' });
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [addDebugEvent, dispatchLessonHost, embedToken, questionRead, speakHostLine, stopHostLine]);

  const standby = TUTOR_HOST_LESSON && isStandingBy(lessonHost);

  // The student started to ask (typing or the mic) while standing by: ask the
  // host to pause, and wake now — the answer must not wait on the host.
  const handleStudentWake = useCallback((via: 'typing' | 'mic') => {
    const s = lessonHostRef.current;
    if (s.hostPaused) return;
    // Spec v1.6: asking the tutor while a host question is on screen wakes
    // it. The video is already paused; a read still going stops.
    if (s.questionOpen) {
      addDebugEvent('student_wake', `via=${via} question_open=1`);
      void stopHostLine('student_wake');
      dispatchLessonHost({ type: 'student_wake' });
      return;
    }
    if (s.video !== 'playing' || s.wokeAtMs !== null) return;
    addDebugEvent('student_wake', `via=${via}`);
    postVideoCommand('pause', 'student');
    dispatchLessonHost({ type: 'student_wake' });
  }, [addDebugEvent, postVideoCommand, dispatchLessonHost, stopHostLine]);

  // The tutor asked to resume (resume_lesson, after its hand-back line was
  // spoken). No `playing` report within RESUME_CONFIRM_MS ⇒ stay available.
  const handleResumeLesson = useCallback(() => {
    const s = lessonHostRef.current;
    if (s.video === null || s.video === 'ended' || (s.video === 'playing' && s.wokeAtMs === null)) return;
    postVideoCommand('play', 'tutor');
    dispatchLessonHost({ type: 'play_command' });
    if (resumeConfirmTimerRef.current) clearTimeout(resumeConfirmTimerRef.current);
    resumeConfirmTimerRef.current = setTimeout(() => {
      resumeConfirmTimerRef.current = null;
      if (lessonHostRef.current.video !== 'playing') addDebugEvent('video_resume_unconfirmed', `waitedMs=${RESUME_CONFIRM_MS}`);
    }, RESUME_CONFIRM_MS);
  }, [addDebugEvent, postVideoCommand, dispatchLessonHost]);

  const handleVideoToggle = useCallback(() => {
    const command = panelToggleCommand(lessonHostRef.current.video);
    if (!command) return;
    postVideoCommand(command, 'student');
    if (command === 'play') dispatchLessonHost({ type: 'play_command' });
  }, [postVideoCommand, dispatchLessonHost]);

  const getLessonNow = useCallback(() => renderLessonNow({
    timeline: timelineRef.current,
    video: videoForPrompt(lessonHostRef.current),
    positionSeconds: currentPositionSeconds(lessonHostRef.current, Date.now()),
    resumeTool: uiOptions.videoControl,
    durationSeconds: lessonHostRef.current.durationSeconds,
    recap: recapRef.current,
  }), [uiOptions.videoControl]);

  // Opening turn of a session that starts at the very beginning of the
  // host's video: a short hook for the lesson instead of the usual opener.
  const getOpeningNote = useCallback(() => {
    if (!TUTOR_HOST_LESSON || !uiOptions.videoControl) return undefined;
    const hook = lessonStartHook(lessonHostRef.current, Date.now(), uiOptions.videoControl);
    if (!hook) return undefined;
    addDebugEvent('lesson_start_hook', `pos=${currentPositionSeconds(lessonHostRef.current, Date.now()) ?? ''}`);
    return hook;
  }, [uiOptions.videoControl, addDebugEvent]);

  // Spec §5: 30 minutes of continuous standby ends the session as idle —
  // silently (no goodbye line: the student is watching, or the panel is hidden).
  useEffect(() => {
    if (!standby) return;
    const standbyFrom = Date.now();
    // Checked once a minute rather than one timeout: a session that only
    // becomes engaged later in the same standby is still ended, 30 minutes
    // after it engaged.
    const t = setInterval(() => {
      const engagedAt = sessionEngagedAtRef.current;
      if (engagedAt === null || sessionEndedPostedRef.current) return;
      // Partner minute pool: a pooled partner's own parked-idle limit
      // (idle_end_sec, e.g. 10 min) replaces the 30-minute default.
      const idleEndMs = (poolIdleEndSecRef.current ?? STANDBY_IDLE_END_MS / 1000) * 1000;
      if (Date.now() - Math.max(standbyFrom, engagedAt) < idleEndMs) return;
      const h = sessionHandleRef.current;
      if (h?.isEnding?.() === true) return;
      clearInterval(t);
      addDebugEvent('standby_idle_end', `afterMs=${idleEndMs}`);
      hostEndReasonRef.current = 'idle';
      if (h?.endSession) h.endSession();
      else handleEndSessionRef.current();
    }, 60_000);
    return () => clearInterval(t);
  }, [standby, addDebugEvent]);

  // Partner minute pool — the sitting's WALL-clock cap (spec 2026-10-21 §4.3).
  // Counted from the moment the session engaged, standby included; ends the
  // session through the same goodbye-and-save path as a host_end, with
  // ended_reason 'time_limit'. The engine's own time_limit stop (active time)
  // stays as a backstop; whichever fires first wins, the post-once guard
  // keeps session_ended single.
  useEffect(() => {
    if (!TUTOR_PARTNER_POOL) return;
    const t = setInterval(() => {
      const cap = poolCapSecRef.current;
      const engagedAt = sessionEngagedAtRef.current;
      if (cap === null || engagedAt === null || poolEndReasonRef.current || sessionEndedPostedRef.current) return;
      // Task 7f F (TUTOR_V2_TIME_OVERRUN): a v2 sitting that has the margin runs to the cap plus it (its own runtime says the
      // goodbye there), never past the pool's remaining balance; every other sitting ends at the cap, as before. No database
      // write: the margin is the engine's constant, and the pool is charged wall-clock (partner-pool-store.ts).
      // Task 8h (ruling 2): the margin is a part-flow lesson's only, and never past the partner's own max_duration_minutes.
      const stopSec = poolStopSec({ capSec: cap, remainingSec: poolRemainingAtLatchSecRef.current, overrunSec: v2StopMarginSecRef.current() });
      if (Date.now() - engagedAt < stopSec * 1000) return;
      const h = sessionHandleRef.current;
      if (h?.isEnding?.() === true) return;
      clearInterval(t);
      poolEndReasonRef.current = 'time_limit';
      addDebugEvent('partner_pool_cap_end', `capSec=${cap} stopSec=${stopSec} wallMs=${Date.now() - engagedAt}`);
      if (h?.endSession) h.endSession({ farewell: goodbyeFor('finished') });
      else handleEndSessionRef.current('time_limit');
    }, 5_000);
    return () => clearInterval(t);
  }, [addDebugEvent]);
  // Partner minute pool — every session-usage response says what is left
  // (§4.4). Exhausted while open ⇒ one pool-specific goodbye, then the normal
  // end; ended_reason 'minutes_exhausted'.
  poolResponseRef.current = (j: unknown) => {
    if (!TUTOR_PARTNER_POOL) return;
    const pool = (j as { pool?: { remaining_sec?: unknown; exhausted?: unknown } } | null)?.pool;
    if (!pool || typeof pool.remaining_sec !== 'number') return;
    const prev = poolSnapshotRef.current;
    if (prev && prev.pooled) {
      poolSnapshotRef.current = {
        ...prev,
        remainingSec: pool.remaining_sec,
        usedSec: Math.max(0, prev.capSec - pool.remaining_sec),
        exhausted: pool.exhausted === true,
      };
    }
    if (pool.exhausted !== true || poolEndReasonRef.current || sessionEndedPostedRef.current) return;
    const h = sessionHandleRef.current;
    if (h?.isEnding?.() === true) return;
    poolEndReasonRef.current = 'minutes_exhausted';
    addDebugEvent('partner_pool_exhausted', `remaining=${pool.remaining_sec}`);
    if (h?.endSession) h.endSession({ farewell: POOL_GOODBYE_LINE });
    else handleEndSessionRef.current();
  };

  // evelyn:clock — the session clock for a host that draws it in its own
  // header (and hides ours with `features.session_timer: false`). Posted when
  // the session starts, whenever it starts or stops advancing (standby,
  // end), and every CLOCK_POST_MS while it runs. Additive; other hosts ignore it.
  // Task 7n (FLAG_CLOCK_PAUSE): time the tester's debug flag panel held the lesson clock (TutorVoiceV2's window event,
  // development only). Left out of this message only: every recorded / billed duration below reads the inactive clock alone.
  const flagPauseRef = useRef<{ totalMs: number; sinceMs: number | null }>({ totalMs: 0, sinceMs: null });
  const postClock = useCallback((ended?: boolean) => {
    if (!TUTOR_HOST_LESSON || sessionEngagedAtRef.current === null) return;
    const now = Date.now();
    const fp = flagPauseRef.current; const pausedSec = (fp.totalMs + (fp.sinceMs !== null ? now - fp.sinceMs : 0)) / 1000;
    window.parent.postMessage(clockMessage({
      activeSeconds: Math.max(0, activeSeconds((now - sessionStartRef.current.getTime()) / 1000, inactiveClockRef.current, now) - pausedSec),
      running: !ended && !isStandingBy(lessonHostRef.current) && fp.sinceMs === null,
      // Partner minute pool: the effective cap for THIS sitting, so a host's
      // countdown matches what will actually end it; plus the pool gauge.
      maxSeconds: poolCapSecRef.current ?? (maxDurationExplicit ? maxDuration * 60 : undefined),
      poolRemainingSeconds: clockPoolSeconds(poolSnapshotRef.current),
    }), '*');
  }, [maxDurationExplicit, maxDuration]);
  useEffect(() => {
    if (!TUTOR_HOST_LESSON) return;
    if (sessionEnded) { postClock(true); return; }
    postClock();
    const onStarted = () => postClock();
    window.addEventListener('evelyn:session-started', onStarted);
    const onFlagPause = (e: Event) => {
      if (!TUTOR_V2_FLAG_CLOCK_PAUSE || process.env.NODE_ENV === 'production') return;
      const fp = flagPauseRef.current; const paused = !!(e as CustomEvent<{ paused?: boolean }>).detail?.paused; const now = Date.now();
      if (paused && fp.sinceMs === null) fp.sinceMs = now;
      else if (!paused && fp.sinceMs !== null) { fp.totalMs += now - fp.sinceMs; fp.sinceMs = null; }
      postClock();
    };
    window.addEventListener('evelyn:lesson-clock-paused', onFlagPause);
    const t = setInterval(() => postClock(), CLOCK_POST_MS);
    return () => { clearInterval(t); window.removeEventListener('evelyn:session-started', onStarted); window.removeEventListener('evelyn:lesson-clock-paused', onFlagPause); };
  }, [standby, sessionEnded, postClock]);

  // evelyn:activity (GreenApple spec 2026-10-02 §1): additive message on a
  // real (non-synthetic) student turn, text or voice, relayed from VTR's
  // 'evelyn:student-activity' window event (fired where it records student
  // engagement). Throttled to one per 5 s. The host uses it for its
  // no-input timeout; older hosts ignore unknown types.
  const lastActivityPostRef = useRef<number | null>(null);
  useEffect(() => {
    const onActivity = () => {
      const now = Date.now();
      if (!shouldPostActivity(lastActivityPostRef.current, now)) return;
      lastActivityPostRef.current = now;
      window.parent.postMessage({ type: 'evelyn:activity', last_student_input_at_ms: now }, '*');
    };
    window.addEventListener('evelyn:student-activity', onActivity);
    return () => window.removeEventListener('evelyn:student-activity', onActivity);
  }, []);

  // P2 (demo feedback R2): relay the real session start (mic tap / first
  // gesture — the same moment the engine's own hard-stop clock anchors) to
  // the parent, so the portal's demo countdown can anchor there instead of
  // at iframe mount. Additive protocol message; older portals ignore it.
  useEffect(() => {
    const onStarted = (e: Event) => {
      // Fix-round-1 (portal-00fa1bb7 etc.): a second signal that can latch
      // sessionEngagedAtRef — first-writer-wins, matching the addDebugEvent
      // setter above. Covers gesture/typed-first-message starts (typed
      // message, agenda pick), which never emit start_tap. NOT the resume
      // path: TutorSession seeds sessionStartedDispatchedRef to true
      // whenever resumeState is set, so this event is deliberately
      // suppressed on every resumed mount — resumeContinue() now emits
      // start_tap directly instead (fix-round-2), and a resume-await
      // toolbar action or restored try-yourself card that bypasses BOTH of
      // those still latches on the transcript backstop (fix-round-3, effect
      // further below — measured against the resume baseline, not zero,
      // since a resumed mount seeds the restored transcript with no
      // gesture).
      if (sessionEngagedAtRef.current === null) {
        sessionEngagedAtRef.current = Date.now();
        syncInactiveRef.current(); // a prewarmed frame's wait ends here
        latchPoolCapRef.current();
      }
      const startedAtMs = (e as CustomEvent<{ startedAtMs?: number }>).detail?.startedAtMs;
      window.parent.postMessage(
        {
          type: 'evelyn:session_started',
          data: {
            session_id: sessionId,
            ...(typeof startedAtMs === 'number' && Number.isFinite(startedAtMs)
              ? { started_at_ms: startedAtMs }
              : {}),
          },
        },
        '*',
      );
    };
    window.addEventListener('evelyn:session-started', onStarted);
    return () => window.removeEventListener('evelyn:session-started', onStarted);
  }, [sessionId]);

  // Third latch, and the only one that is not an enumeration (fix-round-3,
  // portal-00fa1bb7 / -5bc0fc1e / -c3007206). A session is one where the
  // tutor actually did something, and every path that costs money — mic
  // tap, typed first message, agenda pick, "Continue lesson", the student
  // tools cluster during a resume-await window, a restored try-yourself
  // card — ends in a brain turn, which produces transcript. Latching on
  // that closes every present and future entry point without naming any of
  // them. Three earlier rounds each closed one named path and found
  // another.
  //
  // Fix-round-4 — measured against a BASELINE, not against zero. A resume
  // DOES restore transcript, contrary to what this comment claimed through
  // round 3: VoiceTutorRealtime's resume-seed effect (the one-time
  // `resumeContentSeededRef` effect) runs at MOUNT, with no user gesture,
  // and does `onTranscriptUpdate([...resumeState.transcript])` — wired
  // through TutorSession's pass-through handleVoiceTranscriptUpdate to this
  // page's setTranscript. So latching on `> 0` made merely OPENING a
  // resumable session engage the gate. The row isn't newly minted (a resume
  // reuses config.session_id), but the preview-and-close then overwrote the
  // real prior session's duration/endedAt/status with an 'abandoned' save
  // timed from this mount — reopening the same hole from the other side: a
  // false POSITIVE, where rounds 1-3 were fighting false negatives.
  //
  // The baseline is exactly what the seed will write, and it is race-free:
  // the first render of <TutorSession> is gated on `resumeReady` (see the
  // early return below), and the checkpoint effect calls setResumeState
  // before setResumeReady(true) in the same continuation, so resumeState is
  // final before VTR — and therefore its seed — can mount. setResumeState
  // has exactly one call site, so it never moves afterwards.
  //   pure load of a resumable session → length === baseline  → no latch
  //   any live turn (fresh or resumed) → length  >  baseline  → latch
  //   fresh session                    → baseline 0, first turn latches
  const resumedTranscriptBaseline = resumeState?.transcript.length ?? 0;
  useEffect(() => {
    if (transcript.length > resumedTranscriptBaseline && sessionEngagedAtRef.current === null) {
      sessionEngagedAtRef.current = Date.now();
      syncInactiveRef.current(); // a prewarmed frame's wait ends here
      latchPoolCapRef.current();
    }
  }, [transcript.length, resumedTranscriptBaseline]);

  // Save as abandoned on page unload.
  // beforeunload alone is not enough: this page runs in an IFRAME on the
  // partner's site, where it is the least reliably delivered unload event.
  // pagehide fires on bfcache navigation and iframe teardown; a
  // visibilitychange to 'hidden' is the only signal on mobile tab-kill.
  // All three funnel into the same idempotent saveSession('abandoned'):
  // lastSavedDebugCountRef advances synchronously once the events are handed
  // off (so a second call's debug-event delta is empty; it deliberately does
  // NOT advance when the oversized-body fallback drops them, which is why a
  // per-tab-hide 'abandoned' save can no longer lose a delta) and
  // transcript/whiteboardCommands are $set to the client's current full array
  // on the server, not $push — replaying the same array twice is a no-op, not
  // a duplicate.
  useEffect(() => {
    if (sessionEnded) return;
    const handleUnload = () => saveSession('abandoned', unloadSaveStatus(lessonClosedRef.current, TUTOR_CLOSED_LESSON_COMPLETES));
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') saveSession('backgrounded');
    };
    window.addEventListener('beforeunload', handleUnload);
    if (TUTOR_TELEMETRY_SURVIVAL) {
      window.addEventListener('pagehide', handleUnload);
      document.addEventListener('visibilitychange', handleVisibility);
    }
    return () => {
      window.removeEventListener('beforeunload', handleUnload);
      window.removeEventListener('pagehide', handleUnload);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [sessionEnded, saveSession]);

  // Periodic active flush every 30s while the session runs, so an abnormal
  // end (tab kill, sleep, dropped final save) loses at most 30s of trailing
  // turns instead of the whole transcript.
  //
  // CRITICAL: the interval reads saveSession through a ref with a stable
  // effect dep list. saveSession's deps include `transcript`, so every turn
  // re-creates it — depending on it directly would tear down and recreate
  // the interval, restarting its 30s clock, and during an active
  // conversation the timer would never fire (same trap the /tutor page
  // documents).
  const saveSessionRef = useRef(saveSession);
  useEffect(() => {
    saveSessionRef.current = saveSession;
  }, [saveSession]);
  useEffect(() => {
    if (sessionEnded) return;
    const interval = setInterval(() => saveSessionRef.current('active'), 30_000);
    return () => clearInterval(interval);
  }, [sessionEnded]);

  // Early-window flush (portal-00fa1bb7): the first debug events arrive
  // within ~2s of the student's first start tap, and a dead-start page is
  // gone well before the 30s tick, so without this every dead start
  // persists nothing at all. Measured from sessionEngagedAtRef — latched on
  // WHICHEVER of start_tap (in addDebugEvent), evelyn:session-started (in
  // the onStarted listener), or transcript growth past the resume baseline
  // (the effect above) fires first — NOT from mount: a load with none of
  // the three is
  // plain navigation and should mint no save; a tap that never became a
  // session is exactly the dead-start case this exists to capture, so it
  // must flush. The first two fire earlier than the transcript backstop, so
  // most sessions still open this window at the true engagement moment.
  useEffect(() => {
    if (!TUTOR_TELEMETRY_SURVIVAL || sessionEnded) return;
    const t = setInterval(() => {
      const tapAt = sessionEngagedAtRef.current;
      if (tapAt === null) return; // no tap yet — nothing to flush early
      if (shouldFlushEarly({
        eventCount: debugEventsRef.current.length,
        lastFlushedCount: lastSavedDebugCountRef.current,
        msSinceMount: Date.now() - tapAt,
      })) {
        saveSessionRef.current('active');
      }
    }, 2_000);
    return () => clearInterval(t);
  }, [sessionEnded]);

  // Mid-session plan swap (2026-09-10). Mirrors /tutor's
  // handleProposePlanSwap: the brain emits propose_plan_swap, the server
  // resolves a plan (curated match → generated), and we route the new id
  // into the lessonPlanId prop so VoiceTutorRealtime's existing effect
  // loads it. Before this the embed passed no handler and every swap was
  // dropped on the floor (embed-1788926441238 and every demo before it).
  // In open-scope sessions the swap may cross subjects, so `subject` state
  // follows the resolved plan — the progress strip, tool filter and any
  // later mint see the subject the student is actually studying.
  //
  // HOOK ORDER (live 2026-09-18, Crimsora resume → "This page couldn't
  // load"): this useCallback used to sit BELOW the `sessionEnded` /
  // `!resumeReady` early returns. On a resume, resumeReady starts false,
  // the first render exited before this hook, and the render after it
  // flipped true called one more hook than before — React #310 — and the
  // whole embed died on Next's error page. Every resume since 9a70301a hit
  // it. All hooks must precede the early returns; keep this one here.
  const handleProposePlanSwap = useCallback(
    async ({ targetSubTopic, targetSubject, reason }: { targetSubTopic: string; targetSubject?: string; reason?: string }): Promise<void> => {
      try {
        const res = await fetch('/api/tutor/swap-plan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetSubTopic,
            subject,
            grade: level,
            // Scoped sessions keep their topic boundary; open-scope drops it.
            topic: openScope ? undefined : (topic || undefined),
            openScope,
            targetSubject: openScope ? targetSubject : undefined,
            reason,
          }),
        });
        if (!res.ok) {
          addDebugEvent('plan_swap_failed', `status=${res.status} target="${targetSubTopic}"`);
          return;
        }
        const data = await res.json();
        const newPlanId = data?.plan?.id;
        if (typeof newPlanId !== 'string' || !newPlanId) {
          addDebugEvent('plan_swap_failed', `missing plan id target="${targetSubTopic}"`);
          return;
        }
        const newPlanSubject = typeof data?.plan?.subject === 'string' ? data.plan.subject : '';
        const newPlanTitle = typeof data?.plan?.title === 'string' ? data.plan.title : '';
        addDebugEvent(
          'plan_swap_applied',
          `plan=${newPlanId} source=${data?.source ?? '?'} title="${newPlanTitle}" subject=${newPlanSubject || subject}`,
        );
        if (openScope && newPlanSubject && newPlanSubject !== subject) setSubject(newPlanSubject);
        setLessonPlanId(newPlanId);
      } catch (err) {
        addDebugEvent('plan_swap_failed', `threw: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [subject, level, topic, openScope, addDebugEvent],
  );

  // ── Dev-only e2e test hooks (Playwright harness) ──────────────────────────
  // Task 10 (text-only tutor mode): mirrors the NODE_ENV-guarded window hooks
  // /tutor defines at page.tsx:1575-1601, so scripts/tutor-e2e/run.ts can
  // drive an embed session the same way — window.__tutorSendText(text) to
  // dispatch a typed student turn, window.__tutorTestState() to poll
  // observable state. Embed sessions have no picker/start step (the config
  // comes straight from the token), so there is no __tutorTestStart
  // counterpart here: TutorSession is already mounted and connecting by the
  // time this effect runs. HOOK ORDER: must sit above the sessionEnded /
  // !resumeReady early returns (see the HOOK ORDER comment on
  // handleProposePlanSwap above) — kept directly below it for that reason.
  useEffect(() => {
    if (process.env.NODE_ENV === 'production') return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any;
    w.__tutorSendText = (text: string) => {
      if (!sessionHandleRef.current) { console.warn('[tutor-e2e] __tutorSendText: handle not ready'); return; }
      console.warn('[tutor-e2e] __tutorSendText', JSON.stringify(text).slice(0, 120));
      sessionHandleRef.current.sendTextMessage(text);
    };
    w.__tutorTestState = () => ({
      brainBusy,
      connected: !!sessionHandleRef.current,
      error,
      // e2e telemetry: full debug-event stream, same shape /tutor exposes —
      // the assertion block in run.ts (active only when
      // TUTOR_E2E_EMBED_TOKEN is set) scans this for mic/getUserMedia/
      // warmup_overlay events, which text mode must never emit.
      debugEvents: debugEventsRef.current,
      // e2e: full per-turn transcript (untruncated), same shape /tutor
      // exposes via transcriptStateRef.
      transcript: transcript.map((e) => ({ role: e.role, text: e.text, streaming: e.streaming === true, revising: e.revising === true })),
      // e2e: board-render count for the text-mode assertion (fail if 0).
      // Not part of /tutor's __tutorTestState shape — embed already tracks
      // this mirror locally (onWhiteboardCommand above), so exposing it here
      // needs no new plumbing.
      whiteboardCommandCount: whiteboardCommands.length,
    });
    return () => { delete w.__tutorSendText; delete w.__tutorTestState; };
  }, [brainBusy, error, transcript, whiteboardCommands]);

  // Session ended view
  if (sessionEnded) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50" style={brandStyle}>
        {config.partner_id && config.subject === 'languages' ? (finalSaveSettled ? (
          <LessonSummaryPanel
            sessionId={sessionId}
            token={embedToken}
            transcript={transcript}
            whiteboardCommands={toStoredWhiteboardCommands(whiteboardCommands)}
            studentName={studentName || undefined}
            subject={subject}
            topic={topic}
            level={level}
            sessionGoal={sessionGoal}
            productName={config.branding?.product_name}
            showHomeLink={searchParams.get('return') === 'home'}
          />
        ) : (
          <Loader2 className="h-8 w-8 animate-spin text-gray-400" aria-label={S.savingLesson} />
        )) : (
        <div className="max-w-md text-center p-8">
          <div className="mb-4 text-4xl">&#10003;</div>
          <h1 className="mb-2 text-xl font-bold text-gray-900">{S.sessionComplete}</h1>
          <p className="text-sm text-gray-600">
            {S.sessionStats(transcript.length, whiteboardCommands.length)}
          </p>
        </div>
        )}
      </div>
    );
  }

  // Resume boot in flight — hold the first render until the checkpoint read
  // resolves so the runtime seeds once, cleanly. Only reached when the token
  // asked to resume; a normal start has resumeReady=true from the outset.
  if (!resumeReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50" style={brandStyle}>
        <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
      </div>
    );
  }

  // Partner brand lockup shown in the new UI's top bar (keeps branding while
  // matching the /tutor look). primary_color rides the --brand-color var below.
  const headerBrand = (branding?.logo_url || branding?.product_name) ? (
    <div className="flex items-center gap-2">
      {branding?.logo_url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={branding.logo_url} alt="" className="h-5" />
      )}
      {branding?.product_name && (
        <span className="text-sm font-semibold text-slate-800 truncate max-w-[38vw]">{branding.product_name}</span>
      )}
    </div>
  ) : undefined;


  return (
    <SessionStringsProvider languages={tutorLanguages}>
    <div style={brandStyle}>
      <TutorSession
        subject={subject}
        topic={topic || ''}
        level={level}
        studentName={studentName || undefined}
        studentId={config.student_id}
        embedToken={embedToken}
        sessionId={sessionId}
        // Round 29 (replay-desync audit): the embed never passed the
        // recorder's canonical T0, so portal tracks fell into the
        // "first audio chunk wins" fallback and drifted from the replay
        // timeline by the setup latency. Page-mount time ≈ the server's
        // TutorSession.startedAt for fresh sessions. (Resumed sessions
        // appending to an existing pcm file remain unsolved — needs the
        // per-chunk sidecar redesign.)
        sessionStartedAtMs={sessionStartRef.current.getTime()}
        sessionGoal={sessionGoal}
        mockReview={mockReview}
        refetchMockReview={refetchMockReview}
        lessonPlanId={lessonPlanId}
        onProposePlanSwap={handleProposePlanSwap}
        openScope={openScope}
        lessonContext={lessonContext}
        inFlow={inFlow}
        prewarm={prewarm}
        onRelayReady={handleRelayReady}
        standby={standby}
        videoHost={uiOptions.videoControl}
        getLessonNow={getLessonNow}
        getOpeningNote={getOpeningNote}
        onStudentWake={handleStudentWake}
        onResumeLesson={handleResumeLesson}
        videoControl={TUTOR_HOST_LESSON && uiOptions.videoControl && lessonHost.video ? { state: lessonHost.video, onToggle: handleVideoToggle } : null}
        voice={openAIVoice}
        voiceEngine="claude-brain"
        ttsProvider={ttsProvider}
        sessionMode={sessionMode}
        cartesiaVoiceId={cartesiaVoiceId}
        cartesiaVoiceSpeed={cartesiaVoiceSpeed}
        tutorLanguages={tutorLanguages}
        switchLanguages={(config as { switch_languages?: unknown }).switch_languages}
        onLanguageSwitch={setSwitchedLanguage}
        openerPrefetch={sessionOptions.openerPrefetch}
        brainVersion={brainVersion}
        lessonCloseAutoEnd={sessionOptions.lessonCloseAutoEnd}
        levelCheck={sessionOptions.levelCheck}
        pronunciation={sessionOptions.pronunciation}
        speechRate={speechRate}
        thinkingCue={thinkingCue}
        sessionMaxMinutes={poolTimeBoxState?.maxMinutes ?? maxDuration}
        sessionWrapMinutes={poolTimeBoxState?.wrapMinutes ?? wrapAtMinutes}
        // Task 8h (ruling 2): the partner's own max_duration_minutes is a ceiling too: the margin never carries a session past it.
        sessionStopCeilingMinutes={maxDurationExplicit ? Math.min(maxDuration, poolCeilingMinutes ?? Infinity) : poolCeilingMinutes}
        maxDurationExplicit={maxDurationExplicit || poolTimeBoxState !== null}
        socialMemory={config.social_memory}
        progressDigest={config.progress_digest}
        lastOpener={config.last_opener}
        readinessNote={config.readiness_note}
        practiceLocator={config.practice_locator}
        tutorOpens={tutorOpens}
        goalNote={config.goal_note}
        onOpenerRecord={handleOpenerRecord}
        onBrainUsage={handleBrainUsage}
        // Dev/test only: the __tutorTestState hook above (already
        // NODE_ENV-guarded) is the only reader of `brainBusy`, and the e2e
        // harness's waitForTurn() polls it for BOTH voice and text bundles
        // (scripts/tutor-e2e/run.ts, hero-capture.ts) — so this cannot be
        // gated on sessionMode without breaking voice e2e runs. Gating on
        // NODE_ENV instead keeps production (voice AND text) byte-identical
        // to before this task: no extra state update wired in prod either way.
        onBrainBusyChange={process.env.NODE_ENV !== 'production' ? setBrainBusy : undefined}
        onDebugEvent={addDebugEvent}
        handleRef={sessionHandleRef}
        isTrial={config.is_trial === true}
        targetKind={config.target_kind}
        checkpointStale={checkpointStale}
        teacherPersona={teacher}
        resumeState={resumeState}
        topicDisplayName={topicDisplayName}
        headerBrand={headerBrand}
        onEndSession={handleEndSession}
        embedded
        humorControl={uiOptions.humorControl}
        voiceMuteControl={uiOptions.voiceMute}
        paceChip={uiOptions.paceChip}
        mobileFinish={uiOptions.mobileFinish}
        sessionTimer={uiOptions.sessionTimer}
        endControlVisible={uiOptions.endControl}
        toolsLow={uiOptions.toolsLow}
        toolCluster={uiOptions.toolCluster}
        toolsCollapsed={uiOptions.toolsCollapsed}
        onMilestone={handleMilestone}
        onTranscriptUpdate={setTranscript}
        onWhiteboardCommand={(cmds, meta) => {
          if (!acceptWhiteboardBatch(resumeSeedGuardRef.current, meta)) return;
          // Capture time stamped at append (live batch-mates share one stamp —
          // they arrived in the same turn). A resume-seed batch instead keeps
          // each restored command's ORIGINAL draw stamp (meta.seedStamps) so
          // the replay timeline stays anchored to when the figure was actually
          // drawn, not the resume moment — a board drawn in attempt 1 and
          // resumed much later otherwise lands off the end of the replay
          // (session-1784507935152, 2026-07-19). Missing/empty stamp → now.
          const now = new Date().toISOString();
          // 2026-08-07 parity fix: stamp the nearest tutor transcript index at
          // emission time, same convention as /tutor — embed sessions saved
          // whiteboardCommands with NO sourceMessageIndex, so replays/PDFs
          // lost the command↔message anchor (embed-1786076855391: 12/12
          // commands unanchored). Resume-seed batches keep their ORIGINAL
          // stamp+index (meta.seedStamps), mirroring /tutor's reader.
          const lastTutorIdx = (() => {
            for (let i = transcript.length - 1; i >= 0; i--) {
              if (transcript[i].role === 'tutor') return i;
            }
            return -1;
          })();
          setWhiteboardCommands((prev) => [...prev, ...cmds.map((cmd, i) => {
            const seed = meta?.seedStamps?.[i];
            return {
              cmd,
              capturedAt: seed?.timestamp || now,
              sourceMessageIndex: typeof seed?.sourceMessageIndex === 'number' ? seed.sourceMessageIndex : lastTutorIdx,
            };
          })]);
        }}
        onLessonProgressChange={(p) => {
          planRef.current = p.plan;
          currentSegmentIdRef.current = p.currentSegmentId;
          emitProgress();
        }}
        onCompletedSegmentsChange={(ids) => {
          completedSegmentIdsRef.current = ids;
          emitProgress();
        }}
        onPracticeStatsChange={(s) => {
          // Practice meter (2026-07-17): additive field on the progress
          // message — older portals ignore it (contract-safe).
          practiceStatsRef.current = s;
          emitProgress();
        }}
      />

      {/* Host start fallback (spec v1.1 §3): audio refused without a tap in the frame. */}
      {startBlocked === 'autoplay' && (
        <button
          type="button"
          onClick={() => { setStartBlocked(null); runHostStart(); }}
          className="fixed inset-0 z-[80] flex items-center justify-center bg-white/90 text-lg font-semibold text-slate-800"
        >
          <span className="rounded-full bg-[var(--brand-color,#2563eb)] px-6 py-3 text-white shadow-lg">{S.tapToHearTutor}</span>
        </button>
      )}
      {startBlocked === 'token_expired' && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-white/95 p-8 text-center text-sm text-slate-700">
          {S.linkExpired}
        </div>
      )}
      {/* Partner minute pool (spec 2026-10-21): the partner's shared minutes are gone. */}
      {startBlocked === 'minutes_exhausted' && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-white/95 p-8 text-center text-sm text-slate-700">
          {POOL_BLOCKED_LINE}
        </div>
      )}

      {/* Error toast */}
      {error && (
        <div className="fixed bottom-20 right-4 z-[70] flex items-center gap-2 rounded-lg border border-red-300 bg-red-100 px-4 py-3 text-red-700 shadow-lg">
          <span>{error}</span>
          <button onClick={() => setError(null)} className="text-red-500 hover:text-red-700">x</button>
        </div>
      )}
    </div>
    </SessionStringsProvider>
  );
}

export default function EmbedPage() {
  return (
    <Suspense fallback={
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
      </div>
    }>
      <EmbedSession />
    </Suspense>
  );
}
