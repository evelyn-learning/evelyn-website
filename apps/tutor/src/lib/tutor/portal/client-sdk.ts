/**
 * Which developer package made a partner's session link or API call (2026-12-14).
 *
 * The packages (sdk/js, sdk/python, from 0.1.2) name themselves: session tokens carry an `sdk` claim and
 * signed API calls an `x-evelyn-client` header, both of the form `<name>/<version>`:
 *
 *   js/0.1.2       the npm package          js-cli/0.1.2   its command line
 *   py/0.1.2       the PyPI package         js-mcp/0.1.2   its MCP server (a coding assistant's tool)
 *
 * The value is stored for the owner's pages only (TutorSession.clientSdk, PartnerApiLog.client) so we can
 * tell a package integration from a hand-built link or a direct call. It is a label a caller chooses: it is
 * never an identity, grants nothing, and must never change what a lesson does. Anything that does not match
 * the strict form is dropped, so nothing a caller types can reach an admin page.
 *
 * Client-safe: no imports, no env reads.
 */

/** The token claim that carries the stamp. */
export const CLIENT_SDK_CLAIM = 'sdk';
/** The request header that carries the same stamp on signed API calls. */
export const CLIENT_SDK_HEADER = 'x-evelyn-client';

/** Name: lowercase letters and hyphens, up to 12. Version: up to 20 of `0-9 A-Z a-z . + -`. */
export const CLIENT_SDK_PATTERN = /^[a-z][a-z-]{0,11}\/[0-9A-Za-z.+-]{1,20}$/;

/** The stamp when it has the strict form, else undefined (absent, not a string, or malformed). Never throws. */
export function readClientSdk(value: unknown): string | undefined {
  return typeof value === 'string' && CLIENT_SDK_PATTERN.test(value) ? value : undefined;
}

/** A request's User-Agent for the API log: control characters removed, trimmed, at most 200 characters. */
export function cleanUserAgent(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  // eslint-disable-next-line no-control-regex
  const text = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 200).trim();
  return text || undefined;
}

const PACKAGE_NAMES: Record<string, string> = {
  js: 'npm package',
  'js-cli': 'npm package (command line)',
  'js-mcp': 'npm package (assistant tool)',
  py: 'PyPI package',
};

/** `npm package 0.1.2`, `PyPI package 0.1.2`, …; undefined when there is no valid stamp. */
function packageLabel(stamp: unknown): string | undefined {
  const valid = readClientSdk(stamp);
  if (!valid) return undefined;
  const cut = valid.indexOf('/');
  const name = valid.slice(0, cut);
  const version = valid.slice(cut + 1);
  return `${PACKAGE_NAMES[name] ?? `package "${name}"`} ${version}`;
}

/** The hover text beside a session's Via value on the admin pages. */
export const SESSION_VIA_TITLE = 'What made the session link. "Direct link" means the link carried no package stamp: it was built by hand, or by a package older than 0.1.2.';

/** What made a partner session's link: the package and its version, or `Direct link` when the link has no stamp. */
export function sessionViaLabel(stamp: unknown): string {
  return packageLabel(stamp) ?? 'Direct link';
}

/** What made an API call: the package and its version, or `direct` when the call has no stamp. */
export function apiClientLabel(stamp: unknown): string {
  return packageLabel(stamp) ?? 'direct';
}

export interface IntegrationCount { label: string; count: number }

/** What the owner's view shows for one partner over the window (14 days). */
export interface IntegrationSummary {
  /** Sessions by what made their link, most first. */
  sessions: IntegrationCount[];
  /** API calls by what made them, most first. */
  calls: IntegrationCount[];
  /** The most common User-Agent among the calls with no stamp, when there is one. */
  directAgent: string | null;
}

function tally(rows: ReadonlyArray<{ stamp?: string | null; count: number }>, label: (stamp: unknown) => string): IntegrationCount[] {
  const byLabel = new Map<string, number>();
  for (const row of rows) {
    if (!(row.count > 0)) continue;
    const key = label(row.stamp);
    byLabel.set(key, (byLabel.get(key) ?? 0) + row.count);
  }
  return [...byLabel].map(([l, count]) => ({ label: l, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** Folds the grouped counts of one partner into the summary. Pure. */
export function integrationSummary(input: {
  sessions: ReadonlyArray<{ stamp?: string | null; count: number }>;
  calls: ReadonlyArray<{ stamp?: string | null; count: number }>;
  directAgents: ReadonlyArray<{ userAgent?: string | null; count: number }>;
}): IntegrationSummary {
  const agents = input.directAgents
    .map((a) => ({ userAgent: cleanUserAgent(a.userAgent), count: a.count }))
    .filter((a): a is { userAgent: string; count: number } => !!a.userAgent && a.count > 0)
    .sort((a, b) => b.count - a.count || a.userAgent.localeCompare(b.userAgent));
  return { sessions: tally(input.sessions, sessionViaLabel), calls: tally(input.calls, apiClientLabel), directAgent: agents[0]?.userAgent ?? null };
}

/** `npm package 0.1.2 × 12 · Direct link × 3`, or an empty string when there is nothing to list. */
export function integrationCountsText(counts: ReadonlyArray<IntegrationCount>): string {
  return counts.map((c) => `${c.label} × ${c.count.toLocaleString('en-US')}`).join(' · ');
}
