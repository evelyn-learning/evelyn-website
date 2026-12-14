/**
 * The usage records of the owner's view (2026-12-14): the pure parts. What each partner's integration looks
 * like from our side over the last 14 days — how long sign-up to first use took, which link options their
 * sessions used, how many distinct students a day, which API errors and rejected links they hit, and where
 * their server calls from.
 *
 * Everything here is counts and labels. No student id, token or request body passes through this file: the
 * database groups them away before the rows reach it (partner-dashboard/admin.ts).
 *
 * Pure. No env, no I/O, client-safe.
 */
import { lessonLanguageOf } from '@/lib/tutor/voice/lesson-language';

export const USAGE_WINDOW_DAYS = 14;
const DAY_MS = 86_400_000;

export interface LabelCount { label: string; count: number }

function tally(rows: ReadonlyArray<{ label: string; count: number }>): LabelCount[] {
  const by = new Map<string, number>();
  for (const r of rows) if (r.count > 0) by.set(r.label, (by.get(r.label) ?? 0) + r.count);
  return [...by].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

// ── 1. Time to first use ───────────────────────────────────────────────────────────────────────────────────

/** The three set-once dates on the owner's PartnerAccount row. */
export type FirstUseField = 'firstApiCallAt' | 'firstSessionStartedAt' | 'firstSessionCompletedAt';
export const FIRST_USE_FIELDS: readonly FirstUseField[] = ['firstApiCallAt', 'firstSessionStartedAt', 'firstSessionCompletedAt'];

/** `after 2 h`, `after 1 d`, `after 12 min`; `not yet` when it has not happened. Whole units, rounded down. */
export function gapText(fromIso: string | null | undefined, toIso: string | null | undefined): string {
  if (!toIso) return 'not yet';
  const from = fromIso ? Date.parse(fromIso) : NaN;
  const to = Date.parse(toIso);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 'date not known';
  const ms = to - from;
  if (ms < 0) return 'before sign-up';
  if (ms < 60_000) return 'after under a minute';
  if (ms < 3_600_000) return `after ${Math.floor(ms / 60_000)} min`;
  if (ms < DAY_MS) return `after ${Math.floor(ms / 3_600_000)} h`;
  return `after ${Math.floor(ms / DAY_MS)} d`;
}

export interface FirstUse { signedUpAt: string | null; firstApiCallAt: string | null; firstSessionStartedAt: string | null; firstSessionCompletedAt: string | null }

/** The three lines of the owner's view, each measured from sign-up. */
export function firstUseLines(f: FirstUse): string[] {
  return [
    `first API call ${gapText(f.signedUpAt, f.firstApiCallAt)}`,
    `first session ${gapText(f.signedUpAt, f.firstSessionStartedAt)}`,
    `first completed session ${gapText(f.signedUpAt, f.firstSessionCompletedAt)}`,
  ];
}

/**
 * Whether to try the set-once write now. `tried` maps `<partner>:<field>` to the time before which no write is
 * tried again: forever once a write went through (stamped now, stamped earlier, or no account row to stamp),
 * a minute after one failed. So the steady state is no write at all. Pure but for the map.
 */
export function admitFirstUseWrite(tried: Map<string, number>, key: string, nowMs: number): boolean {
  if (nowMs < (tried.get(key) ?? 0)) return false;
  if (tried.size > 20_000) tried.clear();
  tried.set(key, Number.POSITIVE_INFINITY);
  return true;
}
export const FIRST_USE_RETRY_MS = 60_000;

// ── 2. Link options ────────────────────────────────────────────────────────────────────────────────────────

/** Whether a token's `switch_languages` claim lets the student change the lesson's language: `true`, `"all"`
 *  or a list with at least one code. Undefined when there are no claims to read (no token). */
export function linkAllowsLanguageSwitch(claims: Record<string, unknown> | null | undefined): boolean | undefined {
  if (!claims || typeof claims !== 'object') return undefined;
  const v = claims.switch_languages;
  return v === true || v === 'all' || (Array.isArray(v) && v.some((c) => typeof c === 'string' && c.trim() !== ''));
}

export interface LinkOptionGroup { inputMode?: string | null; language?: string | null; languageSwitch?: boolean | null; sessionGoal?: string | null; count: number }
export interface LinkOptions { mode: LabelCount[]; language: LabelCount[]; switching: LabelCount[]; kind: LabelCount[] }

export const modeLabel = (inputMode: unknown): string => (inputMode === 'text' ? 'typed' : 'voice');
/** The lesson's language by its English name; a session with none recorded was taught in English. */
export function languageLabel(code: unknown): string {
  if (typeof code !== 'string' || !code.trim()) return 'English';
  return lessonLanguageOf(code)?.label ?? (/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/.test(code) ? code : 'other');
}
export const switchingLabel = (v: unknown): string => (v === true ? 'allowed' : v === false ? 'not allowed' : 'not recorded');
export const kindLabel = (sessionGoal: unknown): string => (sessionGoal === 'homework-help' ? 'worksheet help' : 'lesson');

export function linkOptionsSummary(groups: ReadonlyArray<LinkOptionGroup>): LinkOptions {
  return {
    mode: tally(groups.map((g) => ({ label: modeLabel(g.inputMode), count: g.count }))),
    language: tally(groups.map((g) => ({ label: languageLabel(g.language), count: g.count }))),
    switching: tally(groups.map((g) => ({ label: switchingLabel(g.languageSwitch), count: g.count }))),
    kind: tally(groups.map((g) => ({ label: kindLabel(g.sessionGoal), count: g.count }))),
  };
}

// ── 4. Distinct students per day ───────────────────────────────────────────────────────────────────────────

const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The window's UTC days, oldest first, ending today. */
export function windowDays(nowMs: number, days: number = USAGE_WINDOW_DAYS): string[] {
  return Array.from({ length: days }, (_, i) => utcDay(nowMs - (days - 1 - i) * DAY_MS));
}

/** One number per UTC day of the window, oldest first; a day with no session is 0. */
export function studentsPerDay(rows: ReadonlyArray<{ day: string; count: number }>, nowMs: number, days: number = USAGE_WINDOW_DAYS): number[] {
  const by = new Map(rows.map((r) => [r.day, r.count]));
  return windowDays(nowMs, days).map((d) => Math.max(0, by.get(d) ?? 0));
}

// ── 5a. API errors ─────────────────────────────────────────────────────────────────────────────────────────

/** `bad_signature (401)`; a refused call with no code is `no code (500)`. Most frequent first, at most `top`. */
export function apiErrorSummary(groups: ReadonlyArray<{ status: number; error?: string | null; count: number }>, top = 6): LabelCount[] {
  const code = (e: unknown) => (typeof e === 'string' && /^[A-Za-z0-9_.:-]{1,80}$/.test(e) ? e : 'no code');
  return tally(groups.filter((g) => g.status >= 400).map((g) => ({ label: `${code(g.error)} (${g.status})`, count: g.count }))).slice(0, top);
}

// ── 5b. Rejected session links ─────────────────────────────────────────────────────────────────────────────

export type LinkRejectReason = 'expired' | 'bad_signature' | 'unknown_partner' | 'student_mismatch' | 'pool_exhausted' | 'malformed';

/** The stored reason code for a verifier's reason string (portal/embed-token.ts) or a pool refusal; null for
 *  anything that is not a rejected link (no token at all is retail traffic, not a rejection). */
export function linkRejectReason(reason: unknown): LinkRejectReason | null {
  switch (reason) {
    case 'expired': return 'expired';
    case 'bad signature': return 'bad_signature';
    case 'unknown partner': return 'unknown_partner';
    case 'student_mismatch': return 'student_mismatch';
    case 'pool_exhausted': return 'pool_exhausted';
    case 'not a JWT': case 'malformed token': case 'unsupported alg': case 'missing claims': return 'malformed';
    default: return null;
  }
}

/** Whether the signature had checked when the link was rejected: only then is the partner id more than a claim. */
export function linkRejectVerified(reason: LinkRejectReason): boolean {
  return reason === 'expired' || reason === 'student_mismatch' || reason === 'pool_exhausted';
}

const REJECT_LABELS: Record<LinkRejectReason, string> = {
  expired: 'expired',
  bad_signature: 'signature did not match',
  unknown_partner: 'partner not known or suspended',
  student_mismatch: 'used for another student',
  pool_exhausted: 'no minutes left',
  malformed: 'not a valid link',
};
export const linkRejectLabel = (reason: unknown): string => REJECT_LABELS[reason as LinkRejectReason] ?? 'other';

export function linkRejectSummary(groups: ReadonlyArray<{ reason?: string | null; count: number }>): LabelCount[] {
  return tally(groups.map((g) => ({ label: linkRejectLabel(g.reason), count: g.count })));
}

/** At most this many rejected-link rows are stored for one claimed partner id in one clock hour, per process. */
export const LINK_REJECTS_PER_PARTNER_HOUR = 30;
export const LINK_REJECT_PARTNER_ID = /^[a-z0-9][a-z0-9-]{1,40}$/;

export interface LinkRejectGate { seen: Map<string, number>; perHour: Map<string, { hour: number; n: number }> }
export const newLinkRejectGate = (): LinkRejectGate => ({ seen: new Map(), perHour: new Map() });

/**
 * Whether one rejection is stored. Refuses a partner id of the wrong shape, a repeat of the same link and
 * reason within the hour (`linkKey` is a short digest of the token, never the token: one broken link is retried
 * by its page every few seconds and is one rejection, not hundreds), and anything past the hourly cap for the
 * claimed partner (anyone can send a token that names any partner). Pure but for the gate's maps.
 */
export function admitLinkReject(gate: LinkRejectGate, input: { partnerId: unknown; reason: LinkRejectReason; linkKey: string }, nowMs: number): boolean {
  if (typeof input.partnerId !== 'string' || !LINK_REJECT_PARTNER_ID.test(input.partnerId)) return false;
  const hour = Math.floor(nowMs / 3_600_000);
  const seenKey = `${input.partnerId}:${input.reason}:${input.linkKey}`;
  if (gate.seen.get(seenKey) === hour) return false;
  const used = gate.perHour.get(input.partnerId);
  const n = used && used.hour === hour ? used.n : 0;
  if (n >= LINK_REJECTS_PER_PARTNER_HOUR) return false;
  if (gate.seen.size > 20_000) gate.seen.clear();
  if (gate.perHour.size > 5_000) gate.perHour.clear();
  gate.seen.set(seenKey, hour);
  gate.perHour.set(input.partnerId, { hour, n: n + 1 });
  return true;
}

/** The embedding page's origin (`https://app.example.com`) when it has that form, else undefined. */
export function cleanEmbedHost(value: unknown): string | undefined {
  return typeof value === 'string' && /^https?:\/\/[A-Za-z0-9.-]{1,180}(:\d{1,5})?$/.test(value) ? value : undefined;
}

// ── 6. Where API calls come from ───────────────────────────────────────────────────────────────────────────

/** An IPv4 or IPv6 address in its plain written form (no port, no brackets), else undefined. */
export function cleanIp(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const v = value.trim().replace(/^::ffff:/i, '');
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(v)) return v.split('.').every((p) => Number(p) <= 255) ? v : undefined;
  // IPv6 has at least two colons, which also keeps `1.2.3.4:8080` (an address with a port) out.
  return v.length <= 45 && v.split(':').length >= 3 && /^[0-9a-fA-F:.]+$/.test(v) ? v.toLowerCase() : undefined;
}

/** A host name's ending → the provider's plain name. The first match wins, so longer endings come first. */
const PROVIDER_SUFFIXES: ReadonlyArray<readonly [string, string]> = [
  ['amazonaws.com', 'Amazon Web Services'], ['awsglobalaccelerator.com', 'Amazon Web Services'], ['cloudfront.net', 'Amazon Web Services'],
  ['googleusercontent.com', 'Google Cloud'], ['1e100.net', 'Google Cloud'], ['google.com', 'Google Cloud'],
  ['cloudapp.azure.com', 'Microsoft Azure'], ['azure.com', 'Microsoft Azure'], ['azurewebsites.net', 'Microsoft Azure'], ['cloudapp.net', 'Microsoft Azure'], ['windows.net', 'Microsoft Azure'],
  ['railway.app', 'Railway'], ['rlwy.net', 'Railway'],
  ['onrender.com', 'Render'], ['render.com', 'Render'],
  ['fly.dev', 'Fly.io'], ['fly.io', 'Fly.io'], ['flycast', 'Fly.io'],
  ['vercel.app', 'Vercel'], ['vercel.com', 'Vercel'], ['vercel-dns.com', 'Vercel'],
  ['digitalocean.com', 'DigitalOcean'], ['ondigitalocean.app', 'DigitalOcean'],
  ['your-server.de', 'Hetzner'], ['hetzner.com', 'Hetzner'], ['hetzner.de', 'Hetzner'],
  ['linodeusercontent.com', 'Linode (Akamai)'], ['linode.com', 'Linode (Akamai)'], ['akamaitechnologies.com', 'Linode (Akamai)'], ['akamai.com', 'Linode (Akamai)'],
  ['ovh.net', 'OVH'], ['ovh.com', 'OVH'], ['ovh.ca', 'OVH'], ['ovh.us', 'OVH'],
  ['cloudflare.com', 'Cloudflare'], ['cloudflare.net', 'Cloudflare'],
  ['herokuapp.com', 'Heroku'], ['heroku.com', 'Heroku'],
  ['contaboserver.net', 'Contabo'], ['vultrusercontent.com', 'Vultr'], ['vultr.com', 'Vultr'], ['oraclecloud.com', 'Oracle Cloud'], ['oraclevcn.com', 'Oracle Cloud'],
];
const TWO_PART_ENDINGS = new Set(['co', 'com', 'net', 'org', 'ac', 'gov', 'edu', 'ne', 'or']);

/** `mail.example.co.uk` → `example.co.uk`; `a.b.example.com` → `example.com`. A small rule, not the full public-suffix list. */
export function registrableDomain(host: string): string | null {
  const labels = host.toLowerCase().replace(/\.$/, '').split('.').filter(Boolean);
  if (labels.length < 2 || labels.some((l) => !/^[a-z0-9-]{1,63}$/.test(l))) return null;
  const tld = labels[labels.length - 1];
  if (!/^[a-z]{2,24}$/.test(tld)) return null; // a bare address or a numeric ending is not a domain
  const take = labels.length >= 3 && tld.length === 2 && TWO_PART_ENDINGS.has(labels[labels.length - 2]) ? 3 : 2;
  return labels.slice(-take).join('.');
}

/** The hosting provider named by a reverse-DNS host name: a plain name from the table, else the name's own
 *  registrable domain, else `unknown` (no name, or not a host name). */
export function providerFromPtr(ptr: string | null | undefined): string {
  if (typeof ptr !== 'string') return 'unknown';
  const host = ptr.trim().toLowerCase().replace(/\.$/, '');
  if (!host || host.length > 253) return 'unknown';
  for (const [suffix, name] of PROVIDER_SUFFIXES) if (host === suffix || host.endsWith(`.${suffix}`)) return name;
  return registrableDomain(host) ?? 'unknown';
}

/** Country is not derived: no address is sent to an outside service and no offline database is bundled. */
export const COUNTRY_NOT_KNOWN = 'country not known';

export interface CallOrigin { ip: string; provider: string; count: number }
/** `Amazon Web Services (country not known)`. */
export const originLabel = (provider: string): string => `${provider} (${COUNTRY_NOT_KNOWN})`;

/** The busiest origins of one partner, most calls first, at most `top`; addresses of the wrong form are dropped. */
export function topOrigins(groups: ReadonlyArray<{ ip?: string | null; count: number }>, top = 5): Array<{ ip: string; count: number }> {
  const by = new Map<string, number>();
  for (const g of groups) { const ip = cleanIp(g.ip); if (ip && g.count > 0) by.set(ip, (by.get(ip) ?? 0) + g.count); }
  return [...by].map(([ip, count]) => ({ ip, count })).sort((a, b) => b.count - a.count || a.ip.localeCompare(b.ip)).slice(0, top);
}

// ── The whole record of one partner, as the owner's view receives it ───────────────────────────────────────

export interface UsageRecords {
  /** Null for a partner with no dashboard account (provisioned by hand): there is no row to keep the dates on. */
  firstUse: FirstUse | null;
  linkOptions: LinkOptions;
  /** Distinct student ids per UTC day, oldest first, and over the whole window. Counts only. */
  students: { perDay: number[]; total: number; firstDay: string };
  apiErrors: LabelCount[];
  linkRejects: LabelCount[];
  origins: CallOrigin[];
}

export const countsText = (counts: ReadonlyArray<LabelCount>): string => counts.map((c) => `${c.label} × ${c.count.toLocaleString('en-US')}`).join(' · ');
