'use client';

/** A note of numbered choices the student can tap (v2/board-choices.ts). */
import { useState } from 'react';
import { boardChoiceTaken, tapBoardChoice, type BoardChoices } from '@/lib/tutor/v2/board-choices';
import { InlineMathText } from './InlineMathText';

export default function ChoiceNote({ noteId, choices, hint }: { noteId: string; choices: BoardChoices; hint: string }) {
  const [taken, setTaken] = useState<number | null>(() => boardChoiceTaken(noteId));
  return (
    <div className="rounded-lg border border-amber-200 border-l-4 border-l-amber-400 bg-white p-4 shadow-sm" data-testid="choice-note">
      {choices.lead && <p className="mb-2 text-lg"><InlineMathText text={choices.lead} /></p>}
      <div className="grid gap-2">
        {choices.choices.map((c) => (
          <button key={c.n} type="button" disabled={taken !== null} data-choice={c.n}
            onClick={() => { if (tapBoardChoice(noteId, c)) setTaken(c.n); }}
            className={`flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left text-lg transition-colors ${taken === c.n ? 'border-blue-500 bg-blue-50' : taken !== null ? 'border-slate-200 bg-white opacity-60' : 'border-slate-300 bg-white hover:border-blue-400 hover:bg-blue-50 active:bg-blue-100'}`}>
            <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-base font-semibold ${taken === c.n ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'}`}>{c.n}</span>
            <span className="min-w-0"><InlineMathText text={c.text} /></span>
          </button>
        ))}
      </div>
      {taken === null && <p className="mt-2 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}
