/**
 * "Tutor is thinking" cue — sound + stage state (GDI sessions 2026-10-15).
 *
 * The only sign that the tutor had taken a turn was the small caption
 * "Got that — one sec…", which a learner who isn't looking at the screen
 * never sees: they kept talking, or assumed the tutor had stalled. The
 * partner picked a sound cue plus a large on-stage state. This module is the
 * pure timing logic; the audio lives in thinking-cue-audio.ts and the visual
 * in SessionStage.
 *
 *   turn accepted ─▶ chime ─▶ (no tutor audio after CHIME_TO_PULSE_MS) ─▶
 *   soft pulse every PULSE_EVERY_MS ─▶ stops the moment the voice state
 *   leaves processing/thinking (tutor audio started, the student barged in,
 *   the turn was cancelled, the session ended).
 *
 * Off unless the embed token carries `thinking_cue: true`, so every other
 * partner's session is unchanged.
 */

export const CHIME_TO_PULSE_MS = 2000;
export const PULSE_EVERY_MS = 1200;
/** The accepted turn can land a beat before the coarse voice state flips to
 *  processing/thinking; don't read that beat as "the wait is over". */
export const ACCEPT_GRACE_MS = 600;

const WAITING_STATES = new Set(['processing', 'thinking']);

export type ThinkingCuePhase = 'idle' | 'waiting' | 'pulsing';
export interface ThinkingCueState {
  phase: ThinkingCuePhase;
  acceptedAt: number;
  lastPulseAt: number;
}
export type ThinkingCueSound = 'chime' | 'pulse' | null;

export function initialThinkingCue(): ThinkingCueState {
  return { phase: 'idle', acceptedAt: 0, lastPulseAt: 0 };
}

/** A real student turn was accepted for the brain: chime once, start waiting. */
export function cueTurnAccepted(_s: ThinkingCueState, now: number): { state: ThinkingCueState; play: ThinkingCueSound } {
  return { state: { phase: 'waiting', acceptedAt: now, lastPulseAt: 0 }, play: 'chime' };
}

/** Advance on a timer tick or a voice-state change. Returns the sound to play
 *  now, if any. Leaving processing/thinking (after the grace beat) ends the
 *  wait at once, so a pulse never plays over the tutor or the student. */
export function cueTick(s: ThinkingCueState, voiceState: string, now: number): { state: ThinkingCueState; play: ThinkingCueSound } {
  if (s.phase === 'idle') return { state: s, play: null };
  if (!WAITING_STATES.has(voiceState)) {
    if (now - s.acceptedAt < ACCEPT_GRACE_MS) return { state: s, play: null };
    return { state: initialThinkingCue(), play: null };
  }
  if (s.phase === 'waiting') {
    if (now - s.acceptedAt >= CHIME_TO_PULSE_MS) return { state: { ...s, phase: 'pulsing', lastPulseAt: now }, play: 'pulse' };
    return { state: s, play: null };
  }
  if (now - s.lastPulseAt >= PULSE_EVERY_MS) return { state: { ...s, lastPulseAt: now }, play: 'pulse' };
  return { state: s, play: null };
}

/** Stop now (session end, cancel, mute). */
export function cueStop(): ThinkingCueState {
  return initialThinkingCue();
}

/** Show the large "Thinking…" state on the stage. */
export function thinkingCueVisible(enabled: boolean, started: boolean, voiceState: string): boolean {
  return enabled && started && WAITING_STATES.has(voiceState);
}

/** On-stage label by teaching language (2026-10-29: the cue goes to every
 *  tenant). Unknown codes fall back to English. */
const THINKING_LABELS: Readonly<Record<string, string>> = {
  en: 'Thinking…',
  ja: '考えています…',
  es: 'Pensando…',
  pt: 'Pensando…',
  fr: 'Je réfléchis…',
  de: 'Ich überlege…',
  it: 'Sto pensando…',
  zh: '思考中…',
  ko: '생각 중…',
  hi: 'सोच रहा हूँ…',
  ru: 'Думаю…',
};
export function thinkingCueLabel(lang: string | undefined): string {
  return (lang && THINKING_LABELS[lang.toLowerCase()]) || THINKING_LABELS.en;
}

/** Task 27 §G: the on-stage notice while the microphone is re-acquired after
 *  a device change (same slot and language rule as the thinking cue). */
const MIC_CHANGED_LABELS: Readonly<Record<string, string>> = {
  en: 'Microphone changed — reconnecting…',
  ja: 'マイクが切り替わりました。再接続しています…',
};
export function micChangedLabel(lang: string | undefined): string {
  return (lang && MIC_CHANGED_LABELS[lang.toLowerCase()]) || MIC_CHANGED_LABELS.en;
}

const JAPANESE_SCRIPT_RE = /[\u3040-\u30ff\u4e00-\u9fff]/;

/** Which label language to show: a session taught in one non-English
 *  language uses it; a bilingual Japanese session follows the tutor's last
 *  line (English or Japanese, as GDI had it); otherwise English. */
export function thinkingCueLanguage(languages: readonly string[] | null | undefined, lastTutorText: string | undefined): string | undefined {
  if (!languages || languages.length === 0) return undefined;
  const codes = languages.map((l) => l.toLowerCase().split('-')[0]);
  if (codes.includes('ja') && lastTutorText && JAPANESE_SCRIPT_RE.test(lastTutorText)) return 'ja';
  const nonEnglish = codes.filter((c) => c !== 'en');
  if (!codes.includes('en') && nonEnglish.length === 1) return nonEnglish[0];
  return undefined;
}

/** The `thinking_cue` claim with the 2026-10-29 default: absent ⇒ the
 *  partner's default (ON unless its row in partner-session-options.ts says
 *  otherwise); an explicit claim wins either way — false / "off" / 0 ⇒ off. */
export function resolveThinkingCueClaim(raw: unknown, partnerDefault = true): boolean {
  if (raw === undefined || raw === null) return partnerDefault;
  return parseThinkingCue(raw);
}

/** `thinking_cue` embed claim: true / "true" / 1 / "1" / "on" ⇒ on; anything else off. */
export function parseThinkingCue(raw: unknown): boolean {
  if (raw === true || raw === 1) return true;
  if (typeof raw === 'string') return ['true', '1', 'on', 'yes'].includes(raw.trim().toLowerCase());
  return false;
}
