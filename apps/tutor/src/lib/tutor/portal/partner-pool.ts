/**
 * Partner minute pool — pure helpers (no imports, no I/O).
 *
 * A pooled partner has a fixed bank of wall-clock tutoring seconds; every
 * sitting (one page mount) is charged from the moment the tutor engaged to
 * the end of each usage report, so an abandoned tab stops costing when its
 * last report says it ended. Every reader of these helpers fails OPEN: a
 * missing or unreadable pool means "not pooled", never a blocked student.
 * Spec: docs/superpowers/specs/2026-10-21-partner-minute-pool-design.md
 */

export const POOL_MIN_START_SEC = 60;
export const POOL_CHARGE_SLACK_SEC = 120;
export const DEFAULT_SESSION_MAX_SEC = 900;
export const DEFAULT_IDLE_END_SEC = 1800;
/** Token-less default for the effective sitting cap (today's embed default, 30 min). */
export const DEFAULT_TOKEN_MAX_SEC = 1800;
/** Engaged-at may precede the session row's createdAt by this much (clock skew, insert after engage). */
export const ENGAGED_AT_FLOOR_SLACK_MS = 60_000;

export const POOL_BLOCKED_LINE = 'Tutoring minutes for this program are used up.';
export const POOL_GOODBYE_LINE = 'The tutoring minutes for this program are used up for now.';

export type PoolThreshold = 'pct80' | 'pct100';

export interface PoolDoc {
  _id: string;
  capSec: number;
  usedSec: number;
  sessionMaxSec?: number;
  idleEndSec?: number;
  alerts?: { pct80At?: string; pct100At?: string };
}

export interface PoolView {
  pooled: true;
  capSec: number;
  usedSec: number;
  remainingSec: number;
  sessionMaxSec: number;
  idleEndSec: number;
  exhausted: boolean;
}

export type PoolSnapshot = PoolView | { pooled: false };

function finiteOr(n: unknown, fallback: number): number {
  return typeof n === 'number' && Number.isFinite(n) ? n : fallback;
}

/** What a minute of a typed session takes from the pool: 0.8 of a minute. Typed tutoring is priced at $0.16 a
 *  minute against $0.20 for voice (the published rates), and the pool is one balance of minutes, so the lower
 *  price is a lower draw (Praveen 2026-11-24: packs must not be voice-only). */
export const TEXT_MINUTE_RATE = 0.8;

/** The pool seconds a sitting's wall-clock seconds come to at a rate. Rounded on the running total, never on each
 *  report, so many small reports cannot drift from one large one. */
export function pooledSeconds(wallSec: number, rate: number): number {
  return Math.round(Math.max(0, wallSec) * (rate > 0 && rate <= 1 ? rate : 1));
}

export function poolView(doc: PoolDoc | null | undefined): PoolSnapshot {
  if (!doc) return { pooled: false };
  const capSec = Math.max(0, finiteOr(doc.capSec, 0));
  const usedSec = Math.max(0, finiteOr(doc.usedSec, 0));
  const remainingSec = Math.max(0, capSec - usedSec);
  return {
    pooled: true,
    capSec,
    usedSec,
    remainingSec,
    sessionMaxSec: finiteOr(doc.sessionMaxSec, DEFAULT_SESSION_MAX_SEC),
    idleEndSec: finiteOr(doc.idleEndSec, DEFAULT_IDLE_END_SEC),
    exhausted: remainingSec < POOL_MIN_START_SEC,
  };
}

/** Keep a client-reported engaged-at inside [createdAt − slack, now]; a previous sitting raises the floor. */
export function clampEngagedAt(
  reportedMs: number,
  bounds: { createdAtMs: number; prevEngagedAtMs?: number; nowMs: number },
): number {
  let floor = bounds.createdAtMs - ENGAGED_AT_FLOOR_SLACK_MS;
  if (typeof bounds.prevEngagedAtMs === 'number') floor = Math.max(floor, bounds.prevEngagedAtMs);
  const ceiling = bounds.nowMs;
  return Math.min(ceiling, Math.max(floor, reportedMs));
}

/** The end of the sitting this save describes: an active save means "still going", so its end is now. */
export function sittingEndMs(
  save: { status: 'active' | 'completed' | 'abandoned'; endedAtMs?: number | null },
  nowMs: number,
): number {
  if (save.status === 'active') return nowMs;
  return typeof save.endedAtMs === 'number' && Number.isFinite(save.endedAtMs) ? save.endedAtMs : nowMs;
}

/** A session beside an activity of the host's own app (v2/activity.ts): the student works on the host's screen for most
 *  of it and the tutor is silent, so the sitting is charged the seconds of conversation the page reports (the tutor
 *  answering or speaking, the microphone on), not its wall clock. Never more than the wall clock, never less than what
 *  the sitting has already been charged. */
export function activityChargedSec(wallSec: number, activeSec: number, chargedSec: number): number {
  const active = Number.isFinite(activeSec) && activeSec > 0 ? Math.floor(activeSec) : 0;
  return Math.max(Math.max(0, chargedSec), Math.min(Math.max(0, wallSec), active));
}

/** `overrunSec` (Task 7f F, TUTOR_V2_TIME_OVERRUN): a sitting that has the overrun margin may run this far past the per-session
 *  cap, and the pool is charged wall-clock for it; the caller passes it (0: as before; partner-pool-store.ts sittingOverrunSec). */
export function sittingCharge(input: {
  engagedAtMs: number;
  endMs: number;
  chargedSec: number;
  sessionMaxSec: number;
  overrunSec?: number;
}): { wallSec: number; deltaSec: number } {
  const raw = Math.floor((input.endMs - input.engagedAtMs) / 1000);
  const overrun = typeof input.overrunSec === 'number' && Number.isFinite(input.overrunSec) && input.overrunSec > 0 ? input.overrunSec : 0;
  const wallSec = Math.max(0, Math.min(raw, input.sessionMaxSec + overrun + POOL_CHARGE_SLACK_SEC));
  const deltaSec = Math.max(0, wallSec - Math.max(0, input.chargedSec));
  return { wallSec, deltaSec };
}

export function effectiveCapSec(input: { tokenMaxSec?: number; sessionMaxSec: number; remainingSec: number }): number {
  const tokenMax = finiteOr(input.tokenMaxSec, DEFAULT_TOKEN_MAX_SEC);
  return Math.max(0, Math.min(tokenMax, input.sessionMaxSec, input.remainingSec));
}

/** W16-E (GDI, Josh 11-05 "limit each demo to 20 min or so"): a pooled sitting takes its time box from the pool's effective
 *  cap — the wrap line two minutes before, the hard stop at the cap (what a timed demo does).
 *  W17-C (run 14, embed-1793992648820 "14:15 / 30:00"): the GDI links carry max_duration_minutes 30, so the token box stood
 *  and the wrap line sat at 28 while the pool ended the sitting at 20. The TIGHTER box wins: a token box at or under the
 *  pool cap stands (null here), a looser one yields to the pool's. tokenMaxMinutes null = the token has no time box. */
export type PoolTimeBox = { maxMinutes: number; wrapMinutes: number };
export function poolTimeBox(input: { tokenMaxMinutes: number | null; pooled: boolean; capSec: number }): PoolTimeBox | null {
  if (!input.pooled || !(input.capSec > 0)) return null;
  const maxMinutes = Math.max(1, Math.floor(input.capSec / 60));
  if (input.tokenMaxMinutes !== null && Number.isFinite(input.tokenMaxMinutes) && input.tokenMaxMinutes <= maxMinutes) return null;
  return { maxMinutes, wrapMinutes: Math.max(1, maxMinutes - 2) };
}

/** Task 7f F (TUTOR_V2_TIME_OVERRUN): when a pooled sitting's wall-clock cap ends it. A v2 sitting runs to the cap plus the
 *  overrun margin, never past the pool's remaining balance when the cap latched (a real ceiling); a v1 sitting (overrunSec 0)
 *  at the cap, as before. Never before the cap. */
export function poolStopSec(input: { capSec: number; remainingSec?: number | null; overrunSec: number }): number {
  const cap = Math.max(0, input.capSec);
  if (!(input.overrunSec > 0)) return cap;
  const ceiling = typeof input.remainingSec === 'number' && Number.isFinite(input.remainingSec) ? input.remainingSec : cap;
  return Math.max(cap, Math.min(cap + input.overrunSec, ceiling));
}

export function startDecision(
  snap: PoolSnapshot,
): { start: true; capSec?: number; idleEndSec?: number } | { start: false; reason: 'minutes_exhausted' } {
  if (!snap.pooled) return { start: true };
  if (snap.exhausted) return { start: false, reason: 'minutes_exhausted' };
  return { start: true, capSec: snap.remainingSec, idleEndSec: snap.idleEndSec };
}

const THRESHOLDS: Array<[PoolThreshold, number]> = [['pct80', 0.8], ['pct100', 1.0]];

/** Thresholds the usage crossed going from prev to new (each once, in order). */
export function thresholdsCrossed(prevUsedSec: number, newUsedSec: number, capSec: number): PoolThreshold[] {
  if (!(capSec > 0)) return [];
  const out: PoolThreshold[] = [];
  for (const [name, frac] of THRESHOLDS) {
    const line = capSec * frac;
    if (prevUsedSec < line && newUsedSec >= line) out.push(name);
  }
  return out;
}

/** Alerts already sent that no longer apply (usage fell back under the line, e.g. after a top-up). */
export function thresholdsCleared(newUsedSec: number, capSec: number, alerts: PoolDoc['alerts']): PoolThreshold[] {
  if (!alerts) return [];
  const out: PoolThreshold[] = [];
  for (const [name, frac] of THRESHOLDS) {
    const sentAt = name === 'pct80' ? alerts.pct80At : alerts.pct100At;
    if (sentAt && newUsedSec < capSec * frac) out.push(name);
  }
  return out;
}

export function clockPoolSeconds(snap: PoolSnapshot | null | undefined): number | undefined {
  return snap && snap.pooled ? snap.remainingSec : undefined;
}

export function poolFlagOn(env: string | undefined): boolean {
  return env !== 'off';
}

/**
 * Which partner a usage save charges: the verified token's partner wins. The
 * body's `sourcePartnerId` is a fallback ONLY when `trustBody` (the route
 * passes `embedEnforceMode() !== 'on'`): session-usage is unauthenticated
 * without a studentId, so with enforcement on, an anonymous POST naming a
 * partner must charge nobody — otherwise ~300 junk requests empty a pool.
 */
export function chargePartnerFor(input: {
  tokenPartnerId?: string | null;
  bodyPartnerId?: string | null;
  trustBody?: boolean;
}): { partnerId: string | null; mismatch: boolean; untrustedBody: boolean } {
  const token = (input.tokenPartnerId ?? '').trim() || null;
  const body = (input.bodyPartnerId ?? '').trim() || null;
  const trustBody = input.trustBody !== false;
  if (token) return { partnerId: token, mismatch: body !== null && body !== token, untrustedBody: false };
  if (body && !trustBody) return { partnerId: null, mismatch: false, untrustedBody: true };
  return { partnerId: body, mismatch: false, untrustedBody: false };
}

const toMinutes = (sec: number) => Math.round(sec / 6) / 10;

/** The partner-facing shape of GET /api/portal/v1/usage (minutes to one decimal). */
export function usageResponse(
  snap: PoolSnapshot,
  partnerId: string,
): { partner_id: string; pooled: boolean; cap_minutes?: number; used_minutes?: number; remaining_minutes?: number; session_max_minutes?: number } {
  if (!snap.pooled) return { partner_id: partnerId, pooled: false };
  return {
    partner_id: partnerId,
    pooled: true,
    cap_minutes: toMinutes(snap.capSec),
    used_minutes: toMinutes(snap.usedSec),
    remaining_minutes: toMinutes(snap.remainingSec),
    session_max_minutes: toMinutes(snap.sessionMaxSec),
  };
}

/** The frame's view of GET /api/tutor/partner-pool: anything not a complete pooled answer is "not pooled". */
export function poolSnapshotFromWire(json: unknown): PoolSnapshot {
  if (!json || typeof json !== 'object') return { pooled: false };
  const j = json as Record<string, unknown>;
  if (j.pooled !== true) return { pooled: false };
  const n = (k: string) => (typeof j[k] === 'number' && Number.isFinite(j[k] as number) ? (j[k] as number) : null);
  const capSec = n('cap_sec');
  const usedSec = n('used_sec');
  const remainingSec = n('remaining_sec');
  const sessionMaxSec = n('session_max_sec');
  const idleEndSec = n('idle_end_sec');
  if (capSec === null || usedSec === null || remainingSec === null || sessionMaxSec === null || idleEndSec === null) return { pooled: false };
  return { pooled: true, capSec, usedSec, remainingSec, sessionMaxSec, idleEndSec, exhausted: j.exhausted === true };
}
