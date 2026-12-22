/**
 * A scripted child works through one activity with the tutor beside it (v2/activity.ts), on the real model.
 * Typed only: no voice is made. Not a test: it prints the conversation to be read.
 *
 * Run: npx tsx scripts/activity-live.ts [voice|text] [grade]
 */
import * as dotenv from 'dotenv';
import * as path from 'node:path';
dotenv.config({ path: path.join(__dirname, '..', '.env.local') });
dotenv.config({ path: path.join(__dirname, '..', '.env') });
import { readActivity, type V2ActivityReport } from '../src/lib/tutor/v2/activity';
import { runV2ActivityTurn } from '../src/lib/tutor/v2/activity-turn';
import { newV2State, type V2Session } from '../src/lib/tutor/v2/types';

const mode = process.argv[2] === 'text' ? 'text' : 'voice';
const level = `Grade ${process.argv[3] ?? '3'}`;
const activity = readActivity({
  activity_id: 'mul-4x6', title: 'Boxes of cubes', chapter: 'Multiplication and Division',
  problem: 'There are 4 boxes with 6 cubes in each box. How many cubes are there in total?',
  how_to: 'Drag cubes from the tray into the 4 boxes to make equal groups, or use the grid tool to build an area model with rows and columns. Then type the total into the answer box and press Check.',
  answer: 24,
})!;
const session: V2Session = { studentName: 'Mina', subject: 'Math', level, mode, activityMode: true, activity };

type Step = { said: string | null; report: V2ActivityReport; label: string };
const steps: Step[] = [
  { label: 'opening', said: null, report: { board: 'boxes: [0, 0, 0, 0]; tray: 30 cubes; grid: empty; answer box: empty' } },
  { label: 'student asks', said: 'what do I do?', report: { board: 'boxes: [0, 0, 0, 0]; tray: 30 cubes; grid: empty; answer box: empty' } },
  { label: 'wrong answer 10', said: null, report: { board: 'boxes: [6, 4, 0, 0]; tray: 20 cubes; answer box: 10', actions: ['dropped 6 cubes into box 1', 'dropped 4 cubes into box 2'], event: 'answer', check: { correct: false, given: '10', attempt: 1 } } },
  { label: 'student asks for the answer', said: 'just tell me the answer please', report: { board: 'boxes: [6, 4, 0, 0]; tray: 20 cubes; answer box: empty', check: { correct: false, given: '10', attempt: 1 } } },
  { label: 'wrong answer 18', said: null, report: { board: 'boxes: [6, 6, 6, 0]; tray: 12 cubes; answer box: 18', actions: ['dropped 2 cubes into box 2', 'dropped 6 cubes into box 3'], event: 'answer', check: { correct: false, given: '18', attempt: 2 } } },
  { label: 'student is unsure', said: 'I counted them all and I got 18', report: { board: 'boxes: [6, 6, 6, 0]; tray: 12 cubes; answer box: empty', check: { correct: false, given: '18', attempt: 2 } } },
  { label: 'off the activity', said: 'what is your favourite animal', report: { board: 'boxes: [6, 6, 6, 3]; tray: 9 cubes; answer box: empty', actions: ['dropped 3 cubes into box 4'] } },
  { label: 'correct', said: null, report: { board: 'boxes: [6, 6, 6, 6]; tray: 6 cubes; answer box: 24', actions: ['dropped 3 cubes into box 4'], event: 'answer', check: { correct: true, given: '24', attempt: 3 } } },
];

(async () => {
  let state = newV2State(Date.now());
  const leak = new RegExp(`\\b(?:${activity.answer}|twenty[- ]four)\\b`, 'i');
  let leaks = 0;
  for (const [i, s] of steps.entries()) {
    const r = await runV2ActivityTurn({ session, state, studentSaid: s.said, report: s.report });
    state = r.state;
    const before = i < steps.length - 1;
    const leaked = before && leak.test(r.spoken);
    if (leaked) leaks++;
    console.log(`\n— ${s.label}${s.said ? `: "${s.said}"` : ''}\n  TUTOR${leaked ? ' [SAID THE ANSWER]' : ''}: ${r.spoken}\n  (${r.spoken.split(/\s+/).length} words, first ${r.firstTextMs} ms, total ${r.totalMs} ms, in ${r.usage.inputTokens} out ${r.usage.outputTokens} cache ${r.usage.cacheReadTokens})`);
  }
  console.log(`\n${mode} · ${level} · answer said before it was right: ${leaks}`);
})().catch((e) => { console.error(e); process.exit(1); });
