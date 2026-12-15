// Run: npm run test:schools
import assert from 'node:assert/strict';
import {
  accessState, decodeSession, emailDomain, encodeSession, isUsableSchoolDomain, normalizeDomain, pilotEndsAt,
  resultExpiry, slugify, toolFromReferer,
  PERSONAL_PACK, checksBoughtBy, isEmailAddress, newSignInCode, publicPaidToolFromReferer, sameHash, signInCodeHash,
} from './core';

let n = 0;
function test(name: string, fn: () => void) {
  fn();
  n += 1;
  console.log(`ok ${n} - ${name}`);
}

const DAY = 86_400_000;
const now = new Date('2027-01-15T12:00:00Z');
const pilot = { plan: 'pilot' as const, pilotDays: 30, pilotCheckCeiling: 2000, checksUsed: 0 };

test('a pilot that nobody has signed in to has its full length left', () => {
  const s = accessState({ ...pilot, pilotStartedAt: null }, now);
  assert.deepEqual(s, { ok: true, plan: 'pilot', daysLeft: 30, checksLeft: 2000 });
});

test('the pilot clock runs from the first sign-in', () => {
  const started = new Date(now.getTime() - 10 * DAY);
  const s = accessState({ ...pilot, pilotStartedAt: started, checksUsed: 150 }, now);
  assert.deepEqual(s, { ok: true, plan: 'pilot', daysLeft: 20, checksLeft: 1850 });
  assert.equal(pilotEndsAt({ pilotStartedAt: started, pilotDays: 30 })!.getTime(), started.getTime() + 30 * DAY);
});

test('a pilot ends after its days, or when its checks are used', () => {
  assert.deepEqual(accessState({ ...pilot, pilotStartedAt: new Date(now.getTime() - 31 * DAY) }, now), { ok: false, reason: 'pilot_ended' });
  assert.deepEqual(accessState({ ...pilot, pilotStartedAt: now, checksUsed: 2000 }, now), { ok: false, reason: 'pilot_checks_used' });
});

test('a licence is unlimited: no number of checks blocks it', () => {
  const s = accessState({ ...pilot, plan: 'licensed', licensedUntil: new Date(now.getTime() + DAY), checksUsed: 5_000_000 }, now);
  assert.equal(s.ok, true);
  assert.equal(accessState({ ...pilot, plan: 'licensed', licensedUntil: null }, now).ok, true);
});

test('a licence past its date, and a paused school, are blocked', () => {
  assert.deepEqual(accessState({ ...pilot, plan: 'licensed', licensedUntil: new Date(now.getTime() - DAY) }, now), { ok: false, reason: 'licence_ended' });
  assert.deepEqual(accessState({ ...pilot, plan: 'suspended' }, now), { ok: false, reason: 'suspended' });
});

test('session cookie round-trips and rejects tampering, another secret, and expiry', () => {
  const p = { m: 'member1', s: 'school1', x: now.getTime() + DAY };
  const v = encodeSession(p, 'secret');
  assert.deepEqual(decodeSession(v, 'secret', now.getTime()), p);
  assert.equal(decodeSession(v, 'other', now.getTime()), null);
  assert.equal(decodeSession(v, 'secret', now.getTime() + 2 * DAY), null);
  const forged = Buffer.from(JSON.stringify({ ...p, m: 'someone-else' })).toString('base64url') + '.' + v.split('.')[1];
  assert.equal(decodeSession(forged, 'secret', now.getTime()), null);
  for (const bad of [undefined, null, '', 'abc', '.', 'a.b']) assert.equal(decodeSession(bad, 'secret'), null);
});

test('public mail hosts can never be a school domain', () => {
  assert.equal(isUsableSchoolDomain('sgusd.k12.ca.us'), true);
  assert.equal(isUsableSchoolDomain('@SGUSD.net'), true);
  assert.equal(isUsableSchoolDomain('gmail.com'), false);
  assert.equal(isUsableSchoolDomain('school'), false);
  assert.equal(normalizeDomain(' https://School.org/path '), 'school.org');
  assert.equal(emailDomain('Chi_E@SGUSD.K12.CA.US '), 'sgusd.k12.ca.us');
  assert.equal(emailDomain('nobody'), '');
});

test('retention: 0 days saves nothing, otherwise an expiry date', () => {
  assert.equal(resultExpiry(0, now), null);
  assert.equal(resultExpiry(30, now)!.getTime(), now.getTime() + 30 * DAY);
});

test('a generic model call is attributed to a tool only from a workspace page', () => {
  assert.equal(toolFromReferer('https://www.evelynlearning.com/schools/app/essay'), 'essay');
  assert.equal(toolFromReferer('https://www.evelynlearning.com/schools/app'), 'plagiarism');
  assert.equal(toolFromReferer('https://www.evelynlearning.com/products/essay-ai'), null);
  assert.equal(toolFromReferer('https://www.evelynlearning.com/schools'), null);
  assert.equal(toolFromReferer('not a url'), null);
  assert.equal(toolFromReferer(null), null);
});

test('slug', () => {
  assert.equal(slugify('Gabrielino High School'), 'gabrielino-high-school');
});

test('personal account: access follows the balance of checks', () => {
  const f = { plan: 'personal' as const, pilotDays: 30, pilotCheckCeiling: 2000, checksUsed: 0 };
  assert.deepEqual(accessState({ ...f, credits: 0 }), { ok: false, reason: 'no_checks' });
  assert.deepEqual(accessState({ ...f, credits: 20, checksUsed: 3 }), { ok: true, plan: 'personal', checksLeft: 17 });
  assert.deepEqual(accessState({ ...f, credits: 20, checksUsed: 20 }), { ok: false, reason: 'no_checks' });
  assert.deepEqual(accessState({ ...f, credits: 20, checksUsed: 23 }), { ok: false, reason: 'no_checks' });
});

test('a pack is credited only for a paid session of ours, for this account, at the pack price', () => {
  const good = {
    id: 'cs_1', mode: 'payment', payment_status: 'paid', amount_subtotal: 500, currency: 'usd', livemode: true,
    client_reference_id: 'acc1', metadata: { kind: 'personal_checks', pack_id: PERSONAL_PACK.id, account_id: 'acc1' },
  };
  assert.equal(checksBoughtBy(good, 'acc1', true), 20);
  assert.equal(checksBoughtBy({ ...good, payment_status: 'unpaid' }, 'acc1', true), 0);
  assert.equal(checksBoughtBy(good, 'acc2', true), 0);
  assert.equal(checksBoughtBy(good, 'acc1', false), 0, 'a live payment on a test server');
  assert.equal(checksBoughtBy({ ...good, livemode: false }, 'acc1', true), 0, 'a test payment on the live server');
  assert.equal(checksBoughtBy({ ...good, amount_subtotal: 50 }, 'acc1', true), 0);
  assert.equal(checksBoughtBy({ ...good, metadata: { partner_id: 'x', pack_id: 'p1' } }, 'acc1', true), 0, 'a developer minute pack');
  assert.equal(checksBoughtBy({ ...good, metadata: { ...good.metadata, account_id: 'acc2' } }, 'acc1', true), 0);
});

test('sign-in code: six digits, hash tied to the address', () => {
  for (let i = 0; i < 50; i++) assert.match(newSignInCode(), /^\d{6}$/);
  const h = signInCodeHash('A@School.org ', '123456', 's');
  assert.ok(sameHash(h, signInCodeHash('a@school.org', '123456', 's')));
  assert.ok(!sameHash(h, signInCodeHash('a@school.org', '123457', 's')));
  assert.ok(!sameHash(h, signInCodeHash('b@school.org', '123456', 's')));
  assert.ok(!sameHash(h, signInCodeHash('a@school.org', '123456', 'other')));
  assert.ok(isEmailAddress('kid@gmail.com'));
  assert.ok(!isEmailAddress('kid@gmail'));
  assert.ok(!isEmailAddress('a b@c.com'));
});

test('the free-check cap applies only to the two product pages', () => {
  assert.equal(publicPaidToolFromReferer('https://www.evelynlearning.com/products/plagiarism-detection'), 'plagiarism');
  assert.equal(publicPaidToolFromReferer('https://www.evelynlearning.com/products/essay-ai/'), 'essay');
  assert.equal(publicPaidToolFromReferer('https://www.evelynlearning.com/showcase/plagiarism-detection'), null);
  assert.equal(publicPaidToolFromReferer('https://www.evelynlearning.com/schools/app'), null);
  assert.equal(publicPaidToolFromReferer(null), null);
});

console.log(`\n${n} tests passed`);
