/**
 * The owner view's usage records (lib/tutor/partner-dashboard/usage-records.ts and the small writers beside
 * it): time to first use, link options, distinct students per day, API errors, rejected session links, and
 * where API calls come from. Pure parts and source pins: no database, no network (the reverse lookup is a fake).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  COUNTRY_NOT_KNOWN, FIRST_USE_FIELDS, FIRST_USE_RETRY_MS, LINK_REJECTS_PER_PARTNER_HOUR, admitFirstUseWrite, admitLinkReject, apiErrorSummary, cleanEmbedHost,
  cleanIp, countsText, firstUseLines, gapText, kindLabel, languageLabel, linkAllowsLanguageSwitch, linkOptionsSummary, linkRejectLabel, linkRejectReason,
  linkRejectSummary, linkRejectVerified, modeLabel, newLinkRejectGate, originLabel, providerFromPtr, registrableDomain, studentsPerDay, switchingLabel,
  topOrigins, windowDays,
} from '../src/lib/tutor/partner-dashboard/usage-records';
import { apiCallIp } from '../src/lib/tutor/partner-dashboard/api-log';
import { __clearOriginCacheForTests, providerOfIp, providersOfIps } from '../src/lib/tutor/partner-dashboard/origin-lookup';

let passed = 0; let failed = 0;
const pending: Promise<void>[] = [];
function test(name: string, fn: () => void | Promise<void>) {
  pending.push((async () => {
    try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (err) { failed++; console.log(`  ✗ ${name}\n      ${(err as Error).message}`); }
  })());
}
const APP = join(__dirname, '..');
const source = (rel: string) => readFileSync(join(APP, rel), 'utf8');

console.log('usage-records');

// ── 1. Time to first use ──
test('a gap reads in whole minutes, hours or days, and "not yet" when it has not happened', () => {
  const t0 = '2026-12-01T10:00:00.000Z';
  const plus = (ms: number) => new Date(Date.parse(t0) + ms).toISOString();
  assert.equal(gapText(t0, null), 'not yet');
  assert.equal(gapText(t0, undefined), 'not yet');
  assert.equal(gapText(t0, plus(20_000)), 'after under a minute');
  assert.equal(gapText(t0, plus(12 * 60_000 + 59_000)), 'after 12 min');
  assert.equal(gapText(t0, plus(2 * 3_600_000 + 50 * 60_000)), 'after 2 h');
  assert.equal(gapText(t0, plus(23 * 3_600_000 + 59 * 60_000)), 'after 23 h');
  assert.equal(gapText(t0, plus(86_400_000)), 'after 1 d');
  assert.equal(gapText(t0, plus(9.5 * 86_400_000)), 'after 9 d');
  assert.equal(gapText(t0, plus(-5000)), 'before sign-up', 'a partner provisioned before its account existed');
  assert.equal(gapText(null, t0), 'date not known');
  assert.equal(gapText('nonsense', t0), 'date not known');
});

test('the three first-use lines are measured from sign-up', () => {
  assert.deepEqual(firstUseLines({ signedUpAt: '2026-12-01T10:00:00Z', firstApiCallAt: '2026-12-01T12:10:00Z', firstSessionStartedAt: '2026-12-02T11:00:00Z', firstSessionCompletedAt: null }), [
    'first API call after 2 h', 'first session after 1 d', 'first completed session not yet',
  ]);
  assert.deepEqual([...FIRST_USE_FIELDS], ['firstApiCallAt', 'firstSessionStartedAt', 'firstSessionCompletedAt']);
});

test('the set-once write is tried once per partner and field, and again only after a failure has waited a minute', () => {
  const tried = new Map<string, number>();
  assert.equal(admitFirstUseWrite(tried, 'acme:firstApiCallAt', 1000), true);
  for (let i = 0; i < 1000; i++) assert.equal(admitFirstUseWrite(tried, 'acme:firstApiCallAt', 1000 + i * 60_000), false, 'steady state: no write');
  assert.equal(admitFirstUseWrite(tried, 'acme:firstSessionStartedAt', 1000), true, 'another field is its own key');
  assert.equal(admitFirstUseWrite(tried, 'other:firstApiCallAt', 1000), true, 'another partner is its own key');
  tried.set('acme:firstApiCallAt', 5000 + FIRST_USE_RETRY_MS); // what first-use.ts does when the write failed at 5000
  assert.equal(admitFirstUseWrite(tried, 'acme:firstApiCallAt', 5000 + FIRST_USE_RETRY_MS - 1), false);
  assert.equal(admitFirstUseWrite(tried, 'acme:firstApiCallAt', 5000 + FIRST_USE_RETRY_MS), true);
});

test('first-use dates: a conditional update, not awaited, wired to the API wrapper and the session save', () => {
  const writer = source('src/lib/tutor/partner-dashboard/first-use.ts');
  assert.match(writer, /PartnerAccount\.updateOne\(\{ partnerId, role: 'owner', \[field\]: \{ \$exists: false \} \}, \{ \$set: \{ \[field\]: new Date\(now\) \} \}/);
  assert.match(writer, /if \(!admitFirstUseWrite\(tried, key, now\)\) return;\s+void \(async \(\) => \{/);
  assert.match(source('src/lib/tutor/portal/auth.ts'), /if \(res\.status !== 401 && res\.status !== 403\) noteFirstUse\(req\.headers\.get\(PORTAL_PARTNER_HEADER\), 'firstApiCallAt'\);/);
  const route = source('src/app/api/tutor/session-usage/route.ts');
  assert.match(route, /if \(isNewSession\) noteFirstUse\(firstUsePartner, "firstSessionStartedAt"\);/);
  assert.match(route, /if \(body\.status === "completed"\) noteFirstUse\(firstUsePartner, "firstSessionCompletedAt"\);/);
  assert.doesNotMatch(route, /await noteFirstUse/);
  // The older stamp that sends the "first session" email keeps its own field and its own guard.
  assert.match(source('src/lib/tutor/partner-dashboard/mongo-store.ts'), /firstSessionAt: \{ \$exists: false \} \}, \{ \$set: \{ firstSessionAt: at \} \}/);
});

// ── 2. Link options ──
test('a link allows a language switch for true, "all" or a list of codes; anything else does not', () => {
  for (const yes of [true, 'all', ['hi'], ['hi', 'es']]) assert.equal(linkAllowsLanguageSwitch({ switch_languages: yes }), true, JSON.stringify(yes));
  for (const no of [undefined, false, null, [], [''], 'hi', 1, {}]) assert.equal(linkAllowsLanguageSwitch({ switch_languages: no }), false, JSON.stringify(no));
  assert.equal(linkAllowsLanguageSwitch({}), false);
  assert.equal(linkAllowsLanguageSwitch(null), undefined, 'no token: nothing to record');
  assert.equal(linkAllowsLanguageSwitch(undefined), undefined);
});

test('sessions are bucketed by mode, language, switching and kind, most first', () => {
  assert.equal(modeLabel('text'), 'typed'); assert.equal(modeLabel('voice'), 'voice'); assert.equal(modeLabel(undefined), 'voice');
  assert.equal(languageLabel(undefined), 'English'); assert.equal(languageLabel(''), 'English'); assert.equal(languageLabel('en'), languageLabel('en-US'));
  assert.notEqual(languageLabel('zh-TW'), languageLabel('zh-CN'), 'a region with its own row is its own bucket');
  assert.equal(languageLabel('xx-YY'), 'xx-YY', 'a code the table does not know is shown as the code');
  assert.equal(languageLabel('<b>'), 'other');
  assert.equal(switchingLabel(true), 'allowed'); assert.equal(switchingLabel(false), 'not allowed'); assert.equal(switchingLabel(undefined), 'not recorded'); assert.equal(switchingLabel(null), 'not recorded');
  assert.equal(kindLabel('homework-help'), 'worksheet help'); assert.equal(kindLabel('concept-review'), 'lesson'); assert.equal(kindLabel(undefined), 'lesson');
  const s = linkOptionsSummary([
    { inputMode: 'voice', language: 'ja', languageSwitch: false, sessionGoal: 'concept-review', count: 5 },
    { inputMode: 'text', language: null, languageSwitch: true, sessionGoal: 'homework-help', count: 2 },
    { inputMode: 'voice', language: 'ja', languageSwitch: null, sessionGoal: 'practice', count: 1 },
    { inputMode: 'voice', language: 'ja', count: 0 },
  ]);
  assert.deepEqual(s.mode, [{ label: 'voice', count: 6 }, { label: 'typed', count: 2 }]);
  assert.deepEqual(s.language, [{ label: languageLabel('ja'), count: 6 }, { label: 'English', count: 2 }]);
  assert.deepEqual(s.switching, [{ label: 'not allowed', count: 5 }, { label: 'allowed', count: 2 }, { label: 'not recorded', count: 1 }]);
  assert.deepEqual(s.kind, [{ label: 'lesson', count: 6 }, { label: 'worksheet help', count: 2 }]);
  assert.equal(countsText(s.mode), 'voice × 6 · typed × 2');
  assert.deepEqual(linkOptionsSummary([]), { mode: [], language: [], switching: [], kind: [] });
});

test('the switch option is stored on insert only, from the token, and dropped when the token failed its check', () => {
  const route = source('src/app/api/tutor/session-usage/route.ts');
  assert.match(route, /let linkLanguageSwitch = linkAllowsLanguageSwitch\(parseEmbedConfig<Record<string, unknown>>\(token\)\);/);
  assert.match(route, /if \(auth\.reason !== undefined\) linkLanguageSwitch = undefined;/);
  assert.match(route, /if \(linkLanguageSwitch !== undefined\) setOnInsertFields\.linkLanguageSwitch = linkLanguageSwitch;/);
  assert.match(source('src/models/TutorSession.ts'), /linkLanguageSwitch: \{\s*type: Boolean,\s*\}/);
});

// ── 4. Distinct students per day ──
test('students per day: 14 UTC days, oldest first, ending today, zero where there was no session', () => {
  const now = Date.parse('2026-12-14T03:00:00Z');
  const days = windowDays(now);
  assert.equal(days.length, 14);
  assert.equal(days[0], '2026-12-01'); assert.equal(days[13], '2026-12-14');
  assert.deepEqual(studentsPerDay([{ day: '2026-12-14', count: 3 }, { day: '2026-12-01', count: 1 }, { day: '2026-11-30', count: 9 }, { day: '2026-12-07', count: 2 }], now), [1, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 3]);
  assert.deepEqual(studentsPerDay([], now), Array(14).fill(0));
});

test('the owner view counts students inside the database and never selects a student id', () => {
  const admin = source('src/lib/tutor/partner-dashboard/admin.ts');
  assert.match(admin, /student: '\$studentId' \} \} \},\s+\{ \$group: \{ _id: \{ partner: '\$_id\.partner', day: '\$_id\.day' \}, count: \{ \$sum: 1 \} \} \}/);
  assert.match(admin, /\{ \$group: \{ _id: \{ partner: '\$sourcePartnerId', student: '\$studentId' \} \} \},\s+\{ \$group: \{ _id: '\$_id\.partner', count: \{ \$sum: 1 \} \} \}/);
  assert.equal(admin.split("'$studentId'").length - 1, 2, 'the id is a grouping key in two pipelines and nothing else');
  assert.doesNotMatch(source('src/lib/tutor/partner-dashboard/usage-records.ts'), /studentId/);
  assert.doesNotMatch(source('src/app/tutor-portal/dashboard/(app)/admin/page.tsx'), /studentId/);
});

// ── 5a. API errors ──
test('API errors are named by code and status, most frequent first, successes left out', () => {
  assert.deepEqual(apiErrorSummary([
    { status: 401, error: 'bad_signature', count: 7 }, { status: 200, error: null, count: 900 }, { status: 429, error: 'rate_limited', count: 2 },
    { status: 401, error: 'bad_signature', count: 3 }, { status: 500, error: null, count: 1 }, { status: 400, error: '<script>', count: 1 }, { status: 401, error: 'stale_timestamp', count: 2 },
  ]), [
    { label: 'bad_signature (401)', count: 10 }, { label: 'rate_limited (429)', count: 2 }, { label: 'stale_timestamp (401)', count: 2 },
    { label: 'no code (400)', count: 1 }, { label: 'no code (500)', count: 1 },
  ]);
  assert.equal(apiErrorSummary(Array.from({ length: 20 }, (_, i) => ({ status: 400, error: `e${i}`, count: i + 1 }))).length, 6);
});

// ── 5b. Rejected links ──
test('every verifier reason maps to a stored code, and only a checked signature counts as verified', () => {
  assert.equal(linkRejectReason('expired'), 'expired');
  assert.equal(linkRejectReason('bad signature'), 'bad_signature');
  assert.equal(linkRejectReason('unknown partner'), 'unknown_partner');
  assert.equal(linkRejectReason('student_mismatch'), 'student_mismatch');
  assert.equal(linkRejectReason('pool_exhausted'), 'pool_exhausted');
  for (const r of ['not a JWT', 'malformed token', 'unsupported alg', 'missing claims']) assert.equal(linkRejectReason(r), 'malformed', r);
  for (const r of ['missing token', undefined, null, '', 'anything else']) assert.equal(linkRejectReason(r), null, String(r));
  // Every reason string embed-token.ts can return is one the mapping knows.
  const reasons = [...source('src/lib/tutor/portal/embed-token.ts').matchAll(/reason(?: =|:) '([^']+)'/g)].map((m) => m[1]!);
  assert.ok(reasons.length >= 8, `found ${reasons.length}`);
  for (const r of new Set(reasons)) assert.ok(r === 'missing token' || linkRejectReason(r) !== null, `unmapped verifier reason: ${r}`);
  assert.deepEqual(['expired', 'student_mismatch', 'pool_exhausted', 'bad_signature', 'unknown_partner', 'malformed'].map((r) => linkRejectVerified(r as never)), [true, true, true, false, false, false]);
  assert.equal(linkRejectLabel('bad_signature'), 'signature did not match');
  assert.equal(linkRejectLabel('pool_exhausted'), 'no minutes left');
  assert.equal(linkRejectLabel('whatever'), 'other');
  assert.deepEqual(linkRejectSummary([{ reason: 'expired', count: 4 }, { reason: 'bad_signature', count: 9 }, { reason: 'expired', count: 1 }]), [{ label: 'signature did not match', count: 9 }, { label: 'expired', count: 5 }]);
});

test('one link and reason is stored once an hour, and a claimed partner at most 30 rows an hour', () => {
  const gate = newLinkRejectGate();
  const t = Date.parse('2026-12-14T10:05:00Z');
  const one = { partnerId: 'acme', reason: 'expired' as const, linkKey: 'aaaa' };
  assert.equal(admitLinkReject(gate, one, t), true);
  for (let i = 1; i < 200; i++) assert.equal(admitLinkReject(gate, one, t + i * 10_000), false, 'the page retrying the same broken link');
  assert.equal(admitLinkReject(gate, { ...one, reason: 'bad_signature' }, t), true, 'another reason is another row');
  assert.equal(admitLinkReject(gate, one, t + 3_600_000), true, 'the next clock hour');
  // The cap: many different links naming one partner within the hour.
  const flood = newLinkRejectGate();
  let stored = 0;
  for (let i = 0; i < 500; i++) if (admitLinkReject(flood, { partnerId: 'victim', reason: 'bad_signature', linkKey: `k${i}` }, t)) stored++;
  assert.equal(stored, LINK_REJECTS_PER_PARTNER_HOUR);
  assert.equal(LINK_REJECTS_PER_PARTNER_HOUR, 30);
  assert.equal(admitLinkReject(flood, { partnerId: 'someone-else', reason: 'bad_signature', linkKey: 'k1' }, t), true, 'the cap is per claimed partner');
  assert.equal(admitLinkReject(flood, { partnerId: 'victim', reason: 'bad_signature', linkKey: 'new' }, t + 3_600_000), true, 'and per hour');
  // The claimed id must have a partner id's shape.
  for (const bad of ['', 'A', 'Acme', 'a', '-acme', 'acme inc', 'a'.repeat(60), '<script>', null, undefined, 7, { $ne: '' }]) {
    assert.equal(admitLinkReject(newLinkRejectGate(), { partnerId: bad, reason: 'expired', linkKey: 'x' }, t), false, JSON.stringify(bad));
  }
});

test('the embedding host is kept only as a plain origin', () => {
  assert.equal(cleanEmbedHost('https://app.example.com'), 'https://app.example.com');
  assert.equal(cleanEmbedHost('http://localhost:3000'), 'http://localhost:3000');
  for (const bad of ['https://app.example.com/path?student=7', 'javascript:alert(1)', 'app.example.com', '', null, 5, `https://${'a'.repeat(300)}.com`]) assert.equal(cleanEmbedHost(bad), undefined, String(bad));
});

test('the reject log never stores the token or anything about the student, and never holds up the request', () => {
  const writer = source('src/lib/tutor/portal/link-reject.ts');
  assert.match(writer, /PartnerLinkReject\.create\(\{ partnerId, verified: linkRejectVerified\(reason\), reason, at: new Date\(now\), \.\.\.\(host \? \{ host \} : \{\}\) \}\)/);
  assert.match(writer, /createHash\('sha256'\)\.update\(input\.token\)\.digest\('hex'\)\.slice\(0, 16\)/, 'the token is reduced to a digest for the gate only');
  assert.match(writer, /if \(!admitLinkReject\(gate, \{ partnerId: input\.claimedPartnerId, reason, linkKey \}, now\)\) return;/);
  assert.doesNotMatch(writer, /student/i);
  const model = source('src/models/PartnerLinkReject.ts');
  assert.match(model, /at: \{ type: Date, required: true, index: \{ expireAfterSeconds: 14 \* 86400 \} \}/);
  assert.deepEqual([...model.matchAll(/^  (\w+): \{ type:/gm)].map((m) => m[1]), ['partnerId', 'verified', 'reason', 'at', 'host']);
  const verifier = source('src/lib/tutor/portal/embed-token.ts');
  assert.match(verifier, /if \(decision\.reason !== undefined && opts\.token\) \{\s+recordLinkReject\(\{ token: opts\.token, claimedPartnerId: embedTokenPartnerClaim\(opts\.token\), reason: decision\.reason, host: opts\.sourceHost \}\);\s+\}\s+return decision;/);
  assert.match(source('src/app/api/tutor/partner-pool/route.ts'), /if \(snap\.exhausted && auth\.reason === undefined\) recordLinkReject\(\{ token, claimedPartnerId: partnerId, reason: 'pool_exhausted' \}\);/);
  // The partner's dashboard gets reasons and counts, nothing else.
  assert.match(writer, /\{ \$group: \{ _id: '\$reason', count: \{ \$sum: 1 \} \} \}/);
});

// ── 6. Where API calls come from ──
test('the calling address is the first hop of x-forwarded-for, else x-real-ip, in plain form only', () => {
  const h = (o: Record<string, string>) => new Headers(o);
  assert.equal(apiCallIp(h({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1', 'x-real-ip': '198.51.100.1' })), '203.0.113.7');
  assert.equal(apiCallIp(h({ 'x-real-ip': ' 198.51.100.1 ' })), '198.51.100.1');
  assert.equal(apiCallIp(h({ 'x-forwarded-for': '::ffff:203.0.113.7' })), '203.0.113.7');
  assert.equal(apiCallIp(h({ 'x-forwarded-for': '2001:DB8::1' })), '2001:db8::1');
  assert.equal(apiCallIp(h({})), undefined);
  for (const bad of ['unknown', '999.1.1.1', '1.2.3', '<script>', 'a'.repeat(80), '1.2.3.4:8080', 'example.com']) assert.equal(apiCallIp(h({ 'x-forwarded-for': bad })), undefined, bad);
  assert.equal(cleanIp(7), undefined);
});

test('a reverse-DNS name maps to a plain provider name, else its own domain, else unknown', () => {
  const cases: Array<[string, string]> = [
    ['ec2-3-91-12-7.compute-1.amazonaws.com', 'Amazon Web Services'], ['ec2-13-1-2-3.eu-west-1.compute.amazonaws.com.', 'Amazon Web Services'],
    ['7.12.91.34.bc.googleusercontent.com', 'Google Cloud'], ['myvm.eastus.cloudapp.azure.com', 'Microsoft Azure'],
    ['something.railway.app', 'Railway'], ['srv-abc.onrender.com', 'Render'], ['app.fly.dev', 'Fly.io'], ['x.vercel.app', 'Vercel'],
    ['droplet.digitalocean.com', 'DigitalOcean'], ['static.1.2.3.4.clients.your-server.de', 'Hetzner'],
    ['li1-2.members.linode.com', 'Linode (Akamai)'], ['172-104-1-2.ip.linodeusercontent.com', 'Linode (Akamai)'], ['a1-2.deploy.static.akamaitechnologies.com', 'Linode (Akamai)'],
    ['ns3012345.ip-51-1-2.eu', 'ip-51-1-2.eu'], ['vps-1.vps.ovh.net', 'OVH'], ['one.one.cloudflare.com', 'Cloudflare'], ['app.herokuapp.com', 'Heroku'],
    ['EC2-1-2-3-4.AMAZONAWS.COM', 'Amazon Web Services'],
    ['host-12.school.example.co.uk', 'example.co.uk'], ['mail.partner-school.org', 'partner-school.org'],
  ];
  for (const [ptr, want] of cases) assert.equal(providerFromPtr(ptr), want, ptr);
  assert.equal(providerFromPtr('notamazonaws.com'), 'notamazonaws.com', 'a suffix matches on a label boundary only');
  for (const none of [null, undefined, '', '  ', 'localhost', '1.2.3.4', 'bad host name.com', 'x'.repeat(300)]) assert.equal(providerFromPtr(none), 'unknown', String(none));
  assert.equal(registrableDomain('a.b.example.com'), 'example.com');
  assert.equal(registrableDomain('example.com.au'), 'example.com.au');
  assert.equal(registrableDomain('single'), null);
  assert.equal(originLabel('Amazon Web Services'), `Amazon Web Services (${COUNTRY_NOT_KNOWN})`);
  assert.equal(COUNTRY_NOT_KNOWN, 'country not known');
});

test('origins: the busiest addresses first, at most five, malformed ones dropped', () => {
  assert.deepEqual(topOrigins([{ ip: '203.0.113.7', count: 3 }, { ip: '198.51.100.1', count: 40 }, { ip: '203.0.113.7', count: 2 }, { ip: 'junk', count: 99 }, { ip: null, count: 5 }]), [{ ip: '198.51.100.1', count: 40 }, { ip: '203.0.113.7', count: 5 }]);
  assert.equal(topOrigins(Array.from({ length: 12 }, (_, i) => ({ ip: `203.0.113.${i}`, count: i + 1 }))).length, 5);
});

test('the provider lookup is reverse DNS only: cached, bounded by a timeout, never thrown from, private addresses not asked', async () => {
  __clearOriginCacheForTests();
  const asked: string[] = [];
  const lookup = async (ip: string) => { asked.push(ip); if (ip === '203.0.113.9') throw new Error('ENOTFOUND'); return [`ec2-${ip.replace(/\./g, '-')}.compute-1.amazonaws.com`]; };
  assert.equal(await providerOfIp('203.0.113.7', lookup, 1000), 'Amazon Web Services');
  assert.equal(await providerOfIp('203.0.113.7', lookup, 2000), 'Amazon Web Services');
  assert.deepEqual(asked, ['203.0.113.7'], 'the second answer came from the cache');
  assert.equal(await providerOfIp('203.0.113.9', lookup, 1000), 'unknown', 'no name for the address');
  assert.equal(await providerOfIp('10.1.2.3', lookup, 1000), 'private network');
  assert.equal(await providerOfIp('127.0.0.1', lookup, 1000), 'private network');
  assert.ok(!asked.includes('10.1.2.3') && !asked.includes('127.0.0.1'));
  const never = () => new Promise<string[]>(() => { /* a resolver that does not answer */ });
  const started = Date.now();
  assert.equal(await providerOfIp('203.0.113.50', never, 1000, 40), 'unknown');
  assert.ok(Date.now() - started < 1000, 'the timeout ended the wait');
  const many = await providersOfIps(['203.0.113.7', '203.0.113.7', '198.51.100.1'], lookup);
  assert.deepEqual([...many], [['203.0.113.7', 'Amazon Web Services'], ['198.51.100.1', 'Amazon Web Services']]);
  const lookupSource = source('src/lib/tutor/partner-dashboard/origin-lookup.ts');
  assert.match(lookupSource, /import \{ reverse \} from 'node:dns\/promises';/);
  assert.doesNotMatch(lookupSource, /fetch\(|https?:\/\//, 'no address goes to an outside service');
});

test('the address is stored on the API log and shown to the owner only; the lookup runs only in the owner view', () => {
  const log = source('src/lib/tutor/partner-dashboard/api-log.ts');
  assert.match(log, /\.\.\.\(ip \? \{ ip \} : \{\}\) \}\);/);
  const list = log.slice(log.indexOf('export async function listApiLog'));
  assert.doesNotMatch(list, /\bip\b/, "the partner's own log rows carry no address");
  assert.doesNotMatch(source('src/app/tutor-portal/dashboard/(app)/api-log/page.tsx'), /\.ip\b|userAgent/);
  assert.match(source('src/lib/tutor/portal/auth.ts'), /ip: apiCallIp\(req\.headers\) \}\);/);
  const users = ['src/lib/tutor/portal/auth.ts', 'src/lib/tutor/partner-dashboard/api-log.ts', 'src/app/api/tutor/session-usage/route.ts', 'src/lib/tutor/portal/embed-token.ts'];
  for (const f of users) assert.doesNotMatch(source(f), /origin-lookup/, `${f} is on a request path`);
  assert.match(source('src/lib/tutor/partner-dashboard/admin.ts'), /from '\.\/origin-lookup'/);
});

test('the docs say what is recorded, in the three places', () => {
  const page = source('src/app/tutor-portal/docs/api/page.tsx');
  assert.match(page, /<h2 id="what-we-record"/);
  for (const needle of ['developer package and version', 'address of the server', 'User-Agent', 'voice or typed', 'refused, counted by reason', 'first completed session', 'Only the count', 'personal\n        data about a student']) assert.ok(page.includes(needle), needle);
  const guide = source('src/lib/tutor/partner-dashboard/integration-guide.ts');
  assert.ok(guide.includes('**What we record.**'));
  assert.ok(source('src/app/tutor-portal/dashboard/(app)/api-log/page.tsx').includes('the address the call came from'));
});

void Promise.all(pending).then(() => {
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
});
