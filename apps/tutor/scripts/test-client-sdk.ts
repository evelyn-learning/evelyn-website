/**
 * Which developer package made a session link or an API call (lib/tutor/portal/client-sdk.ts): the stamp's
 * strict form, the words the owner's pages show for it, the API log's two fields, the owner view's summary,
 * and the pins that keep the stamp a label (stored on insert, read by the admin pages, by nothing in a lesson).
 * Pure: no database, no network.
 */
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CLIENT_SDK_CLAIM, CLIENT_SDK_HEADER, CLIENT_SDK_PATTERN, apiClientLabel, cleanUserAgent, integrationCountsText, integrationSummary,
  readClientSdk, sessionViaLabel,
} from '../src/lib/tutor/portal/client-sdk';
import { apiCallClientFields } from '../src/lib/tutor/partner-dashboard/api-log';
import { parseEmbedConfig } from '../src/lib/tutor/portal/parse-embed-config';
import { signEmbedToken, verifyEmbedToken } from '../src/lib/tutor/portal/embed-token';

let passed = 0; let failed = 0;
function test(name: string, fn: () => void) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); } catch (err) { failed++; console.log(`  ✗ ${name}\n      ${(err as Error).message}`); }
}
const APP = join(__dirname, '..');
const REPO = join(APP, '..', '..');
const source = (rel: string) => readFileSync(join(APP, rel), 'utf8');

console.log('client-sdk');

test('the claim and the header have the names the packages send', () => {
  assert.equal(CLIENT_SDK_CLAIM, 'sdk');
  assert.equal(CLIENT_SDK_HEADER, 'x-evelyn-client');
  assert.equal(String(CLIENT_SDK_PATTERN), String(/^[a-z][a-z-]{0,11}\/[0-9A-Za-z.+-]{1,20}$/));
});

test('a stamp in the strict form is kept as it is', () => {
  for (const ok of ['js/0.1.2', 'py/0.1.2', 'js-cli/0.1.2', 'js-mcp/0.1.2', 'js/1.0.0-beta.1+build5', 'a/1', 'abcdefghijkl/12345678901234567890']) {
    assert.equal(readClientSdk(ok), ok, ok);
  }
});

test('anything else is dropped: absent, not a string, wrong shape, too long, markup', () => {
  const bad: unknown[] = [
    undefined, null, '', 0, 12, true, {}, ['js/0.1.2'], { toString: () => 'js/0.1.2' },
    'js', 'js/', '/0.1.2', 'JS/0.1.2', 'Js/0.1.2', '1js/0.1.2', '-js/0.1.2', 'js_cli/0.1.2', 'js/0.1.2/x', 'js/0.1 2', ' js/0.1.2', 'js/0.1.2 ', 'js/0.1.2\n',
    'abcdefghijklm/1', 'js/123456789012345678901', 'js/<b>1</b>', 'js/0.1.2"onmouseover="x', '<script>/1', 'js/0.1.2;drop', 'js/۱',
  ];
  for (const value of bad) assert.equal(readClientSdk(value), undefined, JSON.stringify(value));
});

test('the Via value of a session names the package and version, or says Direct link', () => {
  assert.equal(sessionViaLabel('js/0.1.2'), 'npm package 0.1.2');
  assert.equal(sessionViaLabel('py/0.1.2'), 'PyPI package 0.1.2');
  assert.equal(sessionViaLabel('js-cli/0.1.2'), 'npm package (command line) 0.1.2');
  assert.equal(sessionViaLabel('js-mcp/0.3.0'), 'npm package (assistant tool) 0.3.0');
  assert.equal(sessionViaLabel('rb/2.0'), 'package "rb" 2.0', 'a package this build does not know is still named');
  for (const none of [undefined, null, '', 'JS/1', 'js/<i>', 42]) assert.equal(sessionViaLabel(none), 'Direct link', JSON.stringify(none));
});

test('the client of an API call names the package and version, or says direct', () => {
  assert.equal(apiClientLabel('js/0.1.2'), 'npm package 0.1.2');
  assert.equal(apiClientLabel('py/0.2.0'), 'PyPI package 0.2.0');
  assert.equal(apiClientLabel(undefined), 'direct');
  assert.equal(apiClientLabel('curl/8.4.0 (x86_64)'), 'direct');
});

test('a User-Agent is trimmed to 200 characters and loses control characters', () => {
  assert.equal(cleanUserAgent('  curl/8.4.0  '), 'curl/8.4.0');
  assert.equal(cleanUserAgent('a\r\nb\u0000c'), 'a b c');
  assert.equal(cleanUserAgent('x'.repeat(500))?.length, 200);
  for (const none of [undefined, null, '', '   ', '\n', 7]) assert.equal(cleanUserAgent(none), undefined);
});

test('the API log takes the client and the User-Agent from the headers, each only when usable', () => {
  const headers = (h: Record<string, string>) => new Headers(h);
  assert.deepEqual(apiCallClientFields(headers({ 'X-Evelyn-Client': 'js/0.1.2', 'User-Agent': 'evelyn-tutor-js/0.1.2 node/22' })), { client: 'js/0.1.2', userAgent: 'evelyn-tutor-js/0.1.2 node/22' });
  assert.deepEqual(apiCallClientFields(headers({ 'user-agent': 'python-requests/2.32' })), { userAgent: 'python-requests/2.32' });
  assert.deepEqual(apiCallClientFields(headers({ 'x-evelyn-client': 'not a stamp', 'user-agent': 'y'.repeat(300) })), { userAgent: 'y'.repeat(200) });
  assert.deepEqual(apiCallClientFields(headers({})), {});
});

test('the owner view folds the grouped counts into sessions, calls and the direct calls\' User-Agent', () => {
  const summary = integrationSummary({
    sessions: [{ stamp: 'js/0.1.2', count: 12 }, { stamp: null, count: 3 }, { stamp: undefined, count: 2 }, { stamp: 'py/0.1.2', count: 1 }, { stamp: 'BAD', count: 4 }],
    calls: [{ stamp: 'js/0.1.2', count: 30 }, { stamp: 'js/0.1.2', count: 10 }, { stamp: null, count: 5 }, { stamp: 'js-cli/0.1.2', count: 2 }, { stamp: 'py/0.1.2', count: 0 }],
    directAgents: [{ userAgent: 'curl/8.4.0', count: 2 }, { userAgent: 'python-requests/2.32', count: 3 }, { userAgent: null, count: 9 }, { userAgent: '  ', count: 9 }],
  });
  assert.deepEqual(summary.sessions, [{ label: 'npm package 0.1.2', count: 12 }, { label: 'Direct link', count: 9 }, { label: 'PyPI package 0.1.2', count: 1 }]);
  assert.deepEqual(summary.calls, [{ label: 'npm package 0.1.2', count: 40 }, { label: 'direct', count: 5 }, { label: 'npm package (command line) 0.1.2', count: 2 }]);
  assert.equal(summary.directAgent, 'python-requests/2.32');
  assert.equal(integrationCountsText(summary.sessions), 'npm package 0.1.2 × 12 · Direct link × 9 · PyPI package 0.1.2 × 1');
  assert.deepEqual(integrationSummary({ sessions: [], calls: [], directAgents: [] }), { sessions: [], calls: [], directAgent: null });
  assert.equal(integrationCountsText([]), '');
});

test('the claim survives the token: the verifier and the page\'s parser both hand it on, and a token without it is unchanged', () => {
  const secret = 'test-secret-not-a-real-key';
  const prior = process.env.PORTAL_PARTNER_SECRETS;
  process.env.PORTAL_PARTNER_SECRETS = JSON.stringify({ 'acme-sandbox': secret });
  try {
    const claims = { partner_id: 'acme-sandbox', student_id: 'stu_1', topic: 'Fractions', iat: 1795550000, exp: 4102444800 };
    const stamped = signEmbedToken({ ...claims, sdk: 'js/0.1.2' }, secret);
    const plain = signEmbedToken(claims, secret);
    const verdict = verifyEmbedToken(stamped);
    assert.equal(verdict.ok, true, JSON.stringify(verdict));
    assert.equal(readClientSdk(verdict.ok && verdict.payload[CLIENT_SDK_CLAIM]), 'js/0.1.2');
    assert.equal(readClientSdk(parseEmbedConfig<Record<string, unknown>>(stamped)?.[CLIENT_SDK_CLAIM]), 'js/0.1.2');
    const plainVerdict = verifyEmbedToken(plain);
    assert.equal(plainVerdict.ok, true);
    assert.equal(readClientSdk(plainVerdict.ok && plainVerdict.payload[CLIENT_SDK_CLAIM]), undefined);
    assert.equal(readClientSdk(parseEmbedConfig<Record<string, unknown>>(plain)?.[CLIENT_SDK_CLAIM]), undefined);
    // Every other claim reads the same with and without the stamp.
    const { sdk: _sdk, ...rest } = parseEmbedConfig<Record<string, unknown>>(stamped) ?? {};
    assert.deepEqual(rest, parseEmbedConfig(plain));
    assert.equal(readClientSdk(parseEmbedConfig<Record<string, unknown>>(signEmbedToken({ ...claims, sdk: '<img src=x>' }, secret))?.[CLIENT_SDK_CLAIM]), undefined);
    for (const none of [null, '', 'not-a-token', 'a.b.c']) assert.equal(readClientSdk(parseEmbedConfig<Record<string, unknown>>(none)?.[CLIENT_SDK_CLAIM]), undefined);
  } finally {
    if (prior === undefined) delete process.env.PORTAL_PARTNER_SECRETS; else process.env.PORTAL_PARTNER_SECRETS = prior;
  }
});

test('the session save stores the stamp on insert only, validated, and drops it when the token failed its check', () => {
  const route = source('src/app/api/tutor/session-usage/route.ts');
  assert.match(route, /let clientSdk = readClientSdk\(parseEmbedConfig<Record<string, unknown>>\(token\)\?\.\[CLIENT_SDK_CLAIM\]\);/);
  assert.match(route, /if \(auth\.reason !== undefined\) clientSdk = undefined;/);
  assert.match(route, /if \(clientSdk\) setOnInsertFields\.clientSdk = clientSdk;/);
  assert.equal(route.split('clientSdk').length - 1, 5, 'the route uses the stamp for that one write and nothing else');
  assert.doesNotMatch(route, /body\.clientSdk/, 'never from the request body');
  assert.match(source('src/models/TutorSession.ts'), /clientSdk: \{\s*type: String,\s*\}/);
});

test('nothing in a lesson reads the stamp: only the models, the save route, the API log, the admin pages and the owner view name it', () => {
  const files = execSync("grep -rlE 'clientSdk|client-sdk' src --include=*.ts --include=*.tsx", { cwd: APP, encoding: 'utf8' }).trim().split('\n').sort();
  assert.deepEqual(files, [
    'src/app/admin/tutor-sessions/[sessionId]/page.tsx',
    'src/app/admin/tutor-sessions/page.tsx',
    'src/app/api/tutor/session-usage/route.ts',
    'src/app/tutor-portal/dashboard/(app)/admin/page.tsx',
    'src/app/tutor-portal/dashboard/(app)/api-log/page.tsx',
    'src/lib/tutor/partner-dashboard/admin.ts',
    'src/lib/tutor/partner-dashboard/api-log.ts',
    'src/lib/tutor/portal/client-sdk.ts',
    'src/models/PartnerApiLog.ts',
    'src/models/TutorSession.ts',
  ]);
});

test('the admin pages show the Via value for partner sessions, and the dashboards show the client', () => {
  for (const page of ['src/app/admin/tutor-sessions/page.tsx', 'src/app/admin/tutor-sessions/[sessionId]/page.tsx']) {
    assert.match(source(page), /Via: \{sessionViaLabel\((s|session)\.clientSdk\)\}/, page);
  }
  assert.match(source('src/app/tutor-portal/dashboard/(app)/api-log/page.tsx'), /apiClientLabel\(r\.client\)/);
  assert.match(source('src/app/tutor-portal/dashboard/(app)/admin/page.tsx'), /Integration, last 14 days/);
  assert.match(source('src/lib/tutor/portal/auth.ts'), /\.\.\.apiCallClientFields\(req\.headers\)/);
});

test('the developer packages send the stamp the engine accepts, under the names it reads', () => {
  const js = readFileSync(join(REPO, 'sdk/js/src/stamp.ts'), 'utf8');
  const py = readFileSync(join(REPO, 'sdk/python/src/evelyn_tutor/_stamp.py'), 'utf8');
  const version = JSON.parse(readFileSync(join(REPO, 'sdk/js/package.json'), 'utf8')).version as string;
  for (const name of ['js', 'js-cli', 'js-mcp', 'py']) assert.ok(readClientSdk(`${name}/${version}`), name);
  assert.match(js, /'x-evelyn-client': clientStamp\(\)/);
  assert.match(py, /"x-evelyn-client": client_stamp\(\)/);
  assert.match(readFileSync(join(REPO, 'sdk/js/src/token.ts'), 'utf8'), /sdk: clientStamp\(\) \}/);
  assert.match(readFileSync(join(REPO, 'sdk/python/src/evelyn_tutor/session_token.py'), 'utf8'), /payload\["sdk"\] = client_stamp\(\)/);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
