/**
 * Per-host choices about the in-frame session chrome (embed only).
 *
 * Resolution, per option:
 *   1. the embed token's explicit `features.<field>` boolean, if present;
 *   2. the partner default below, keyed on the token's `partner_id`;
 *   3. the engine default — what every host got before the option existed.
 *
 * Cosmetic only: these decide which controls are DRAWN. They are read from
 * the token client-side, unverified, like the rest of the embed UI config
 * (see parse-embed-config.ts) — never gate access or billing on them.
 *
 * Pure. No env, no I/O, client-safe.
 */

export interface EmbedUiOptions {
  /** Show the "Humor" section of the ⋯ (Adjust the lesson) menu.
   *  Token field: `features.humor_control` (boolean). Default true. */
  humorControl: boolean;
  /** On small screens (below Tailwind `sm`, 640px) replace the icon-only
   *  End/Pause control in the header with a labelled "Finish" control that
   *  ends the session with the `finish` intent — the same as the ⋯ menu's
   *  "Finish lesson". Wider screens are unchanged.
   *  Token field: `features.mobile_finish` (boolean). Default false. */
  mobileFinish: boolean;
  /** Show a mute control for the TUTOR's voice in the dock (beside the
   *  speaking meter). Muted, turns run exactly as before — captions and
   *  transcript at speaking pace — with no sound.
   *  Token field: `features.voice_mute` (boolean). Default false. */
  voiceMute: boolean;
  /** Show the "Pace: …" pill beside the ⋯ button. Both open the same menu;
   *  with the pill hidden, pace stays reachable through ⋯.
   *  Token field: `features.pace_chip` (boolean). Default true. */
  paceChip: boolean;
  /** Show a play/pause button for the HOST's video beside the text box, and
   *  offer the tutor the "resume the lesson" action. The button appears once
   *  the host has sent its first `evelyn:video_state` (partner spec v1.2).
   *  Token field: `features.video_control` (boolean). Default false. */
  videoControl: boolean;
  /** Show the session clock in the frame's header. A host that draws the
   *  clock in its own chrome (from the `evelyn:clock` message) turns it off.
   *  Token field: `features.session_timer` (boolean). Default true. */
  sessionTimer: boolean;
  /** Show the End control in the frame's header. A host with its own end
   *  button (which posts `evelyn:host_end`) turns it off; "Finish lesson"
   *  stays reachable in the ⋯ menu either way.
   *  Token field: `features.end_control` (boolean). Default true. */
  endControl: boolean;
  /** Anchor the board's tool cluster (the wrench) above the dock instead of
   *  at the top of the board, where opening it ran into the lesson content
   *  in a narrow side panel.
   *  Token field: `features.tools_low` (boolean). Default false. */
  toolsLow: boolean;
  /** Show the board's tool cluster (Draw / board pen / Text note / Camera /
   *  wrench) at all. Demo-polish (2026-10-29): hidden by default — a
   *  labelled Full screen control in the header replaces the one thing
   *  students looked for in it. GAC (drawn homework answers) and GameClass
   *  (Skyler's tools-low review) keep it.
   *  Token field: `features.tool_cluster` (boolean). Default false. */
  toolCluster: boolean;
  /** Start the tool cluster folded to its wrench, and fold it again after a
   *  tool is chosen or the student taps elsewhere. For a host whose panel is
   *  narrow: the open row covered lesson text on phones and desktop alike
   *  (Skyler, 2026-12-04). The student's own wrench tap still opens it.
   *  Token field: `features.tools_collapsed` (boolean). Default false. */
  toolsCollapsed: boolean;
}

export const DEFAULT_EMBED_UI_OPTIONS: EmbedUiOptions = { humorControl: true, mobileFinish: false, voiceMute: false, paceChip: true, videoControl: false, sessionTimer: true, endControl: true, toolsLow: false, toolCluster: false, toolsCollapsed: false };

/** Partner defaults — applied when the token does not say. A partner absent
 *  from this table gets `DEFAULT_EMBED_UI_OPTIONS`. */
const PARTNER_UI_DEFAULTS: Readonly<Record<string, Partial<EmbedUiOptions>>> = {
  // Homework-help product: no humour selector; on a phone the host's own
  // finish strip is hidden, so the frame carries the labelled Finish control.
  greenapple: { humorControl: false, mobileFinish: true, toolCluster: true },
  // Side panel beside a lesson video (Skyler's review 2026-10-07): a clear
  // way to silence the tutor and read instead; one pace control, not two.
  // The panel stays open for the whole lesson (spec v1.2): video control on.
  // Tools low (Skyler's review 2026-10-09). The timer and End control stay
  // ON by default: they move to the host's header only once the host page
  // draws them, which it signals per token (session_timer / end_control).
  // Wrench folded by default (Skyler, 2026-12-04): the open row covered
  // lesson text.
  gameclass: { voiceMute: true, paceChip: false, videoControl: true, toolsLow: true, toolCluster: true, toolsCollapsed: true },
};

interface EmbedUiConfigLike {
  partner_id?: unknown;
  features?: unknown;
}

export function resolveEmbedUiOptions(config: EmbedUiConfigLike | null | undefined): EmbedUiOptions {
  const partnerId = typeof config?.partner_id === 'string' ? config.partner_id : '';
  const partner = Object.hasOwn(PARTNER_UI_DEFAULTS, partnerId) ? PARTNER_UI_DEFAULTS[partnerId] : undefined;
  const features = config?.features && typeof config.features === 'object'
    ? (config.features as Record<string, unknown>)
    : {};
  const pick = (explicit: unknown, key: keyof EmbedUiOptions): boolean =>
    typeof explicit === 'boolean' ? explicit : partner?.[key] ?? DEFAULT_EMBED_UI_OPTIONS[key];
  return {
    humorControl: pick(features.humor_control, 'humorControl'),
    mobileFinish: pick(features.mobile_finish, 'mobileFinish'),
    voiceMute: pick(features.voice_mute, 'voiceMute'),
    paceChip: pick(features.pace_chip, 'paceChip'),
    videoControl: pick(features.video_control, 'videoControl'),
    sessionTimer: pick(features.session_timer, 'sessionTimer'),
    endControl: pick(features.end_control, 'endControl'),
    toolsLow: pick(features.tools_low, 'toolsLow'),
    toolCluster: pick(features.tool_cluster, 'toolCluster'),
    toolsCollapsed: pick(features.tools_collapsed, 'toolsCollapsed'),
  };
}
