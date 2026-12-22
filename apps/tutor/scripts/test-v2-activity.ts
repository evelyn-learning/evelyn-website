/**
 * The tutor beside an activity (src/lib/tutor/v2/activity.ts, activity-turn.ts, activity-store.ts): the host's
 * messages, the page's record of them, and what a turn sends the model.
 *
 * Run: npm run test:v2-activity
 */
import { strict as assert } from 'node:assert';
import type Anthropic from '@anthropic-ai/sdk';
import { ACTIVITY_LIMITS, activityBoardText, parseActivityAnswer, parseActivityClaim, parseActivityOpen, parseActivityQuestion, parseActivityState, readActivity, readActivityReport, v2ActivityBlock, v2ActivityFacts, v2ActivityPart, V2_ACTIVITY_CONSTITUTION } from '../src/lib/tutor/v2/activity';
import { runV2ActivityTurn, v2ActivityRequest } from '../src/lib/tutor/v2/activity-turn';
import * as store from '../src/lib/tutor/v2/activity-store';
import { activityChargedSec } from '../src/lib/tutor/portal/partner-pool';
import { newV2State, type V2Session } from '../src/lib/tutor/v2/types';

let passed = 0;
let failed = 0;
const pending: Promise<void>[] = [];
function test(name: string, fn: () => void | Promise<void>) {
  const done = (err?: unknown) => { if (err) { console.log(`FAIL  ${name}\n      ${(err as Error).message}`); failed++; } else { console.log(`PASS  ${name}`); passed++; } };
  try { const r = fn(); if (r instanceof Promise) pending.push(r.then(() => done(), done)); else done(); } catch (err) { done(err); }
}

const OPEN = { type: 'evelyn:activity_open', activity_id: 'a-17', title: 'Equal groups', chapter: 'Chapter 3', problem: 'There are 3 bags with 5 apples in each bag. How many apples are there in total?', how_to: 'Drag apples into the bags.', answer: 15, board: { bags: [5, 2, 0] } };
const session = (over: Partial<V2Session> = {}): V2Session => ({ studentName: 'Ana', subject: 'Math', level: 'Grade 3', mode: 'voice', activityMode: true, activity: readActivity(OPEN)!, ...over });

test('an opened activity is read with its fields clamped; the answer may be a number', () => {
  const r = parseActivityOpen(OPEN)!;
  assert.equal(r.activity.id, 'a-17');
  assert.equal(r.activity.answer, '15');
  assert.equal(r.activity.howTo, 'Drag apples into the bags.');
  assert.equal(r.board, '{"bags":[5,2,0]}');
  const long = parseActivityOpen({ ...OPEN, problem: 'x'.repeat(5000) })!;
  assert.equal(long.activity.problem.length, ACTIVITY_LIMITS.problem);
});
test('an activity with no problem, or another message, is not an activity', () => {
  assert.equal(parseActivityOpen({ ...OPEN, problem: '  ' }), null);
  assert.equal(parseActivityOpen({ ...OPEN, type: 'evelyn:activity' }), null);
  assert.equal(parseActivityOpen(null), null);
  assert.equal(parseActivityOpen('evelyn:activity_open'), null);
});
test('the screen may be a sentence or the host\'s own structure', () => {
  assert.equal(activityBoardText('  box 1: 6 cubes \n box 2: empty '), 'box 1: 6 cubes box 2: empty');
  assert.equal(activityBoardText({ a: 1 }), '{"a":1}');
  assert.equal(activityBoardText(undefined), undefined);
  assert.equal(activityBoardText('y'.repeat(9000))!.length, ACTIVITY_LIMITS.board);
});
test('a state message needs a screen or an action', () => {
  assert.deepEqual(parseActivityState({ type: 'evelyn:activity_state', board: 'two bags full', action: 'dropped an apple into bag 2' }), { board: 'two bags full', action: 'dropped an apple into bag 2' });
  assert.equal(parseActivityState({ type: 'evelyn:activity_state' }), null);
});
test('an answer report needs the host\'s verdict', () => {
  assert.deepEqual(parseActivityAnswer({ type: 'evelyn:activity_answer', answer: 12, correct: false, attempt: 2 }), { check: { correct: false, given: '12', attempt: 2 } });
  assert.equal(parseActivityAnswer({ type: 'evelyn:activity_answer', answer: 12 }), null);
  assert.equal(parseActivityAnswer({ type: 'evelyn:activity_answer', answer: 12, correct: 'no' }), null);
});
test('the next question changes what is asked', () => {
  assert.deepEqual(parseActivityQuestion({ type: 'evelyn:activity_question', problem: 'Now 4 bags.', answer: '20' }), { problem: 'Now 4 bags.', answer: '20' });
  assert.equal(parseActivityQuestion({ type: 'evelyn:activity_question' }), null);
});
test('the token claim: true, an activity, or nothing', () => {
  assert.deepEqual(parseActivityClaim({ activity: true }), { on: true, activity: null });
  assert.equal(parseActivityClaim({ activity: { problem: 'Count the dots.' } }).activity?.problem, 'Count the dots.');
  assert.deepEqual(parseActivityClaim({ activity: 'yes' }), { on: false, activity: null });
  assert.deepEqual(parseActivityClaim({}), { on: false, activity: null });
});
test('the report read on the server keeps an answer event only with its check', () => {
  assert.deepEqual(readActivityReport({ board: 'b', actions: ['x', 3, ''], event: 'answer', check: { correct: false, given: '9' } }), { board: 'b', actions: ['x', '3'], event: 'answer', check: { correct: false, given: '9' } });
  assert.deepEqual(readActivityReport({ event: 'answer' }), {});
  assert.deepEqual(readActivityReport('junk'), {});
});

test('the session part carries the activity and the answer for the tutor only', () => {
  const part = v2ActivityPart(session());
  assert.match(part, /3 bags with 5 apples/);
  assert.match(part, /Drag apples into the bags/);
  assert.match(part, /for you only[^\n]*15/);
  assert.match(part, /A child in grade 3/);
  assert.doesNotMatch(part, /\n\n\n/);
  assert.match(v2ActivityPart(session({ activity: undefined })), /has not said yet which activity is open/);
  assert.match(v2ActivityPart(session({ languages: ['de'] })), /Everything you say is in German/);
});
test('the standing rules name no host, no subject matter and no board', () => {
  assert.doesNotMatch(V2_ACTIVITY_CONSTITUTION, /cube|apple|multipl|whiteboard|show_|<board/i);
  assert.match(V2_ACTIVITY_CONSTITUTION, /Never say the answer/);
});
test('the blocks: opening, a new activity, a wrong answer, a right one', () => {
  assert.match(v2ActivityBlock(session(), {}, true), /just started[\s\S]*tap the microphone[\s\S]*give no hint/);
  assert.match(v2ActivityBlock(session({ mode: 'text' }), {}, true), /type a question/);
  assert.match(v2ActivityBlock(session(), { event: 'opened' }, false), /different activity/);
  assert.match(v2ActivityBlock(session(), {}, false, false, true), /time is nearly up/);
  const wrong = v2ActivityBlock(session(), { event: 'answer', check: { correct: false, given: '12', attempt: 2 } }, false);
  assert.match(wrong, /entered "12" \(attempt 2\)[\s\S]*marked it wrong[\s\S]*Do not say the answer/);
  assert.match(v2ActivityBlock(session(), { event: 'answer', check: { correct: true, given: '15' } }, false), /marked it correct/);
});
test('the facts give the screen as it stands, or say that none was reported', () => {
  assert.match(v2ActivityFacts({ board: 'bag 1: 5', actions: ['dropped an apple into bag 2'] }, 3), /as the app last reported it: bag 1: 5[\s\S]*since your last reply the student has: dropped an apple into bag 2[\s\S]*began: 3/);
  assert.match(v2ActivityFacts({}, 0), /has not reported what is on the student's screen/);
});

const reply = (text: string): Anthropic.Message => ({ id: 'm', type: 'message', role: 'assistant', model: 'stub', content: [{ type: 'text', text, citations: null }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } as unknown as Anthropic.Message);

test('a turn: no tools, the block stored, the facts not stored', async () => {
  let sent: Anthropic.MessageCreateParamsNonStreaming | null = null;
  const said: string[] = [];
  const r = await runV2ActivityTurn({ session: session(), state: newV2State(0), studentSaid: null, report: { board: 'all bags empty' }, nowMs: 60_000, onText: (d) => said.push(d), callModel: async (p, onText) => { sent = p; onText?.('Hi Ana.'); return reply('Hi Ana.'); } });
  assert.equal((sent as unknown as { tools?: unknown }).tools, undefined);
  assert.equal(r.spoken, 'Hi Ana.');
  assert.deepEqual(said, ['Hi Ana.']);
  assert.equal(r.toolCalls.length, 0);
  assert.equal(r.state.history.length, 2);
  const stored = JSON.stringify(r.state.history);
  assert.match(stored, /just started/);
  assert.doesNotMatch(stored, /all bags empty/);
  assert.equal(r.state.closed, false);
});
test('a student\'s words go as they are; a spoken "this 1" is heard as words', () => {
  const req = v2ActivityRequest({ session: session(), state: newV2State(0), studentSaid: 'I do not get this 1', report: {} });
  assert.match(req.studentText, /this one/);
  assert.equal(req.messages.length, 1);
});
test('an empty reply stores nothing, so the history still alternates', async () => {
  const r = await runV2ActivityTurn({ session: session(), state: newV2State(0), studentSaid: 'help', report: {}, callModel: async () => reply('') });
  assert.equal(r.state.history.length, 0);
});
test('a long history is cut to its last exchanges and starts on a user turn', () => {
  const state = newV2State(0);
  for (let i = 0; i < 60; i++) state.history.push({ role: i % 2 ? 'assistant' : 'user', content: `m${i}` });
  state.history.push({ role: 'user', content: 'u' }, { role: 'assistant', content: 'a' }, { role: 'user', content: 'u2' }, { role: 'assistant', content: 'a2' }, { role: 'assistant', content: 'odd' });
  const req = v2ActivityRequest({ session: session(), state, studentSaid: 'x', report: {} });
  assert.equal(req.messages[0]!.role, 'user');
  assert.ok(req.messages.length <= 41);
});

test('the page\'s record: an activity opened before the start is not an event; one opened later is', () => {
  store.resetActivityStore();
  assert.equal(store.activityModeOn(), false);
  store.enterActivityMode(null);
  let events = 0;
  const off = store.onActivityEvent(() => { events++; });
  store.hostActivityOpened(readActivity(OPEN)!, 'empty');
  assert.equal(events, 1);
  // The opening turn takes it.
  assert.deepEqual(store.takeActivityReport(), { board: 'empty', event: 'opened' });
  assert.equal(store.hasActivityEvent(), false);
  // The same activity announced again (a host that repeats itself) is no event.
  store.hostActivityOpened(readActivity(OPEN)!);
  assert.equal(store.hasActivityEvent(), false);
  store.hostActivityOpened(readActivity({ ...OPEN, activity_id: 'a-18', problem: 'Another.' })!);
  assert.equal(store.hasActivityEvent(), true);
  assert.equal(store.currentActivity()?.id, 'a-18');
  // A new activity starts with a clean screen record.
  assert.deepEqual(store.takeActivityReport(), { event: 'opened' });
  off();
});
test('the page\'s record: moves are kept for the next turn, the screen stays, an answer is an event taken once', () => {
  store.resetActivityStore();
  store.enterActivityMode(readActivity(OPEN));
  store.hostActivityState('bag 1: 1', 'dropped an apple into bag 1');
  store.hostActivityState('bag 1: 2', 'dropped an apple into bag 1');
  assert.equal(store.hasActivityEvent(), false);
  store.hostActivityAnswer({ correct: false, given: '12', attempt: 1 }, 'bag 1: 2, entered 12');
  assert.equal(store.hasActivityEvent(), true);
  assert.deepEqual(store.takeActivityReport(), { board: 'bag 1: 2, entered 12', actions: ['dropped an apple into bag 1', 'dropped an apple into bag 1'], event: 'answer', check: { correct: false, given: '12', attempt: 1 } });
  // Next turn (the student asks): the screen and the last check are still known, the moves and the event are spent.
  assert.deepEqual(store.takeActivityReport(), { board: 'bag 1: 2, entered 12', check: { correct: false, given: '12', attempt: 1 } });
  store.hostActivityQuestion({ problem: 'Now 4 bags.', answer: '20' });
  assert.equal(store.currentActivity()?.problem, 'Now 4 bags.');
  assert.equal(store.currentActivity()?.title, 'Equal groups');
  assert.deepEqual(store.takeActivityReport(), { board: 'bag 1: 2, entered 12' });
  for (let i = 0; i < 30; i++) store.hostActivityState(undefined, `move ${i}`);
  assert.equal(store.takeActivityReport().actions!.length, ACTIVITY_LIMITS.actions);
});

test('the conversation meter counts only the stretches marked, without counting an overlap twice', () => {
  store.resetActivityStore();
  store.markActivityConversation(12_000, 10_000);   // a turn: 10 s to 12 s
  store.markActivityConversation(13_000, 11_000);   // its next beat: to 13 s
  assert.equal(store.activityActiveSec(11_500), 2); // 1.5 s so far, rounded
  assert.equal(store.activityActiveSec(60_000), 3); // 10 s to 13 s, then quiet
  store.markActivityConversation(95_000, 90_000);   // a later question
  assert.equal(store.activityActiveSec(200_000), 8);
});
test('an activity sitting is charged its conversation, within its wall clock, never less than already charged', () => {
  assert.equal(activityChargedSec(600, 45, 0), 45);
  assert.equal(activityChargedSec(600, 45, 60), 60);
  assert.equal(activityChargedSec(30, 45, 0), 30);
  assert.equal(activityChargedSec(600, Number.NaN, 10), 10);
  assert.equal(activityChargedSec(600, -5, 0), 0);
});

void Promise.all(pending).then(() => {
  console.log(`\n${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
});
