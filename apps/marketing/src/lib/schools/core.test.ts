// Run: npm run test:schools
import assert from 'node:assert/strict';
import {
  accessState, decodeSession, emailDomain, encodeSession, isUsableSchoolDomain, normalizeDomain, pilotEndsAt,
  resultExpiry, slugify, toolFromReferer,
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

console.log(`\n${n} tests passed`);
