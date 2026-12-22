import type { Metadata } from 'next';
import { portalMetadata } from '../../seo';
import { CodeBlock } from '../components/CodeBlock';
import { Callout } from '../components/Callout';
import { DocsBreadcrumb } from '../components/DocsBreadcrumb';

export const metadata: Metadata = portalMetadata('/docs/activity');

const c = 'rounded bg-slate-100 px-1.5 py-0.5 text-xs';
const h2 = 'mb-3 mt-10 text-xl font-semibold text-slate-900';
const p = 'mb-4 text-slate-600';
const th = 'border-b border-slate-200 px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500';
const td = 'border-b border-slate-100 px-3 py-2 align-top text-sm text-slate-700';

function Fields({ rows }: { rows: Array<[string, string, string]> }) {
  return (
    <div className="mb-6 overflow-x-auto">
      <table className="w-full border-collapse">
        <thead><tr><th className={th}>Field</th><th className={th}>Type</th><th className={th}>Meaning</th></tr></thead>
        <tbody>{rows.map(([name, type, meaning]) => (
          <tr key={name}><td className={td}><code className={c}>{name}</code></td><td className={td}>{type}</td><td className={td}>{meaning}</td></tr>
        ))}</tbody>
      </table>
    </div>
  );
}

export default function ActivityDocsPage() {
  return (
    <div>
      <DocsBreadcrumb path="/docs/activity" />
      <h1 className="mb-2 text-3xl font-bold text-slate-900">Tutor Beside an Activity</h1>
      <p className="mb-8 text-lg text-slate-600">
        Your app has activities of its own: things to move, a question to answer. The tutor sits in a panel beside
        them. It introduces the activity in a sentence or two, stays quiet while the student works, answers when the
        student asks, and gives a hint when an answer is wrong. It never gives the answer.
      </p>

      <Callout>
        See it working, with every message printed as it is sent:{' '}
        <a className="underline" href="/demo/activity">the working example</a>.
      </Callout>

      <h2 className={h2}>How it fits together</h2>
      <p className={p}>
        The panel is the ordinary embed: an iframe (or a web view) opened with a signed session link. Two things make
        it an activity session. The token carries <code className={c}>&quot;activity&quot;: true</code>, and your app
        tells the panel what is on its screen with <code className={c}>postMessage</code>. The tutor has no whiteboard
        in this mode: your activity is the board.
      </p>
      <CodeBlock language="json">{`{
  "partner_id": "your-partner-id",
  "student_id": "student-481",
  "student_name": "Mina",
  "subject": "math",
  "level": "Grade 3",
  "activity": true,
  "iat": 1798000000,
  "exp": 1798003600
}`}</CodeBlock>
      <p className={p}>
        <code className={c}>level</code> matters: the tutor speaks to a grade 2 child differently from a grade 5 child.
        Add <code className={c}>&quot;input_mode&quot;: &quot;text&quot;</code> for a typed panel with no microphone, and{' '}
        <code className={c}>tutor_languages</code> for a language other than English.
      </p>
      <CodeBlock language="html">{`<iframe id="tutor"
  src="https://tutor.evelynlearning.com/embed?token=SIGNED_TOKEN"
  allow="microphone; autoplay"></iframe>`}</CodeBlock>

      <h2 className={h2}>The microphone</h2>
      <p className={p}>
        The student taps Start once (browsers release audio only after a tap). The tutor says its introduction, and
        the microphone stays off. The student switches it on to ask a question; left on with nobody speaking, it
        switches itself off again after a short while. The page must be served over HTTPS and the iframe needs{' '}
        <code className={c}>allow=&quot;microphone; autoplay&quot;</code>.
      </p>

      <h2 className={h2}>Minutes</h2>
      <p className={p}>
        An activity session draws on your minutes only for the time of conversation: while the tutor is answering or
        speaking, and while the microphone is on. The time the student spends working in silence is not counted. A
        session still ends at its <code className={c}>max_duration_minutes</code>; open a new session for the next
        activity, or for a student who comes back later.
      </p>

      <h2 className={h2}>Messages from your app to the panel</h2>
      <p className={p}>
        Send each with <code className={c}>iframe.contentWindow.postMessage(message, &quot;https://tutor.evelynlearning.com&quot;)</code>.
        All four are plain JSON objects. Unknown fields are ignored; long text is cut, never rejected.
      </p>

      <h3 className="mb-2 mt-6 font-semibold text-slate-900"><code className={c}>evelyn:activity_open</code></h3>
      <p className={p}>
        The student opened an activity. Send it when the panel posts <code className={c}>evelyn:activity_ready</code>,
        and again each time a different activity opens. If the session has started, the tutor introduces the new
        activity in a sentence or two. Sending the same activity twice does nothing.
      </p>
      <CodeBlock language="json">{`{
  "type": "evelyn:activity_open",
  "activity_id": "mul-0412",
  "title": "Boxes of cubes",
  "chapter": "Multiplication and Division",
  "problem": "There are 4 boxes with 6 cubes in each box. How many cubes are there in total?",
  "how_to": "Drag cubes from the tray into the boxes, or build an area model on the grid. Then type the total and press Check.",
  "answer": 24,
  "board": { "boxes": [0, 0, 0, 0], "tray": 30 }
}`}</CodeBlock>
      <Fields rows={[
        ['problem', 'string, required', 'What the student is asked, as written on their screen.'],
        ['how_to', 'string', 'What the student can do on the screen. The tutor explains the tools from this, so write it as you would tell a child.'],
        ['answer', 'string or number', 'The expected answer. The tutor uses it to judge and to aim its hints, and never says it.'],
        ['activity_id, title, chapter', 'string', 'Your own names. They appear in the session record.'],
        ['board', 'string or object', 'The screen as it stands (see activity_state).'],
      ]} />

      <h3 className="mb-2 mt-6 font-semibold text-slate-900"><code className={c}>evelyn:activity_state</code></h3>
      <p className={p}>
        The screen changed: the student dropped, moved or removed something. The tutor says nothing; it keeps the
        latest screen so that when the student asks, it speaks about what they are looking at. Send it after every
        change. It costs nothing.
      </p>
      <CodeBlock language="json">{`{
  "type": "evelyn:activity_state",
  "action": "dropped a cube into box 2",
  "board": { "boxes": [6, 3, 0, 0], "tray": 21 }
}`}</CodeBlock>
      <Fields rows={[
        ['board', 'string or object', 'The whole screen after the change, not the difference. A sentence, or your own structure: the tutor reads either. Use names a person would understand ("boxes", "tray"), since the tutor repeats them to the student.'],
        ['action', 'string', 'What the student just did, in a few words.'],
      ]} />

      <h3 className="mb-2 mt-6 font-semibold text-slate-900"><code className={c}>evelyn:activity_answer</code></h3>
      <p className={p}>
        The student entered an answer and your app checked it. After a wrong answer the tutor gives one short hint
        from what is on the screen and tells the student to try again. After a right one it says one sentence of
        praise. If your app has its own sound or animation for a right answer, you may leave the right ones out.
      </p>
      <CodeBlock language="json">{`{
  "type": "evelyn:activity_answer",
  "answer": "18",
  "correct": false,
  "attempt": 2,
  "board": { "boxes": [6, 6, 6, 0], "tray": 12 }
}`}</CodeBlock>
      <Fields rows={[
        ['correct', 'boolean, required', 'Your app decides whether the answer is right. A message without it is ignored.'],
        ['answer', 'string or number', 'What the student entered.'],
        ['attempt', 'number', 'Which try this is, counted from 1.'],
        ['board', 'string or object', 'The screen as it stands.'],
      ]} />

      <h3 className="mb-2 mt-6 font-semibold text-slate-900"><code className={c}>evelyn:activity_question</code></h3>
      <p className={p}>
        For an activity with several questions: the next question of the same activity. The tutor says nothing.
      </p>
      <CodeBlock language="json">{`{
  "type": "evelyn:activity_question",
  "problem": "Now there are 5 boxes with 6 cubes in each. How many cubes in total?",
  "answer": 30
}`}</CodeBlock>

      <h2 className={h2}>Messages from the panel to your app</h2>
      <Fields rows={[
        ['evelyn:activity_ready', '', 'The panel can now be told about the activity. Send evelyn:activity_open when you receive it.'],
        ['evelyn:session_started', '', 'The student tapped Start and the tutor is speaking.'],
        ['evelyn:session_ended', '', 'The session is over. To end it yourself (the student left the activity), send evelyn:host_end.'],
      ]} />
      <p className={p}>
        These and the other browser events are described under{' '}
        <a className="text-blue-700 underline" href="/docs/webhooks">Webhooks and Events</a>.
      </p>

      <h2 className={h2}>A complete host, in a few lines</h2>
      <CodeBlock language="javascript">{`const frame = document.getElementById('tutor');
const TUTOR = 'https://tutor.evelynlearning.com';
const tell = (message) => frame.contentWindow.postMessage(message, TUTOR);

window.addEventListener('message', (event) => {
  if (event.origin !== TUTOR) return;
  if (event.data?.type === 'evelyn:activity_ready') tell(currentActivity());   // evelyn:activity_open
});

// Call these from your activity's own code:
function onStudentMoved(action, board) { tell({ type: 'evelyn:activity_state', action, board }); }
function onAnswerChecked(answer, correct, attempt, board) {
  tell({ type: 'evelyn:activity_answer', answer, correct, attempt, board });
}`}</CodeBlock>
      <p className={p}>
        From a game engine that builds for the web, call the same functions from the engine&apos;s JavaScript bridge.
      </p>

      <h2 className={h2}>What the tutor will and will not do</h2>
      <ul className="mb-6 list-disc space-y-1 pl-6 text-slate-600">
        <li>It never says the answer, and never counts its way up to it, however the student asks.</li>
        <li>It speaks only at the start, when the student asks, and when you report an answer.</li>
        <li>It speaks about the screen as your last message described it. With no <code className={c}>board</code>, it asks the student what they see.</li>
        <li>It cannot yet point at something on your screen. A message from the panel that names an object to highlight is planned.</li>
      </ul>
    </div>
  );
}
