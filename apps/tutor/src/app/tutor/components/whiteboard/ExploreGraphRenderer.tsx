'use client';

/**
 * A graph the student can move (v2/graph-explore.ts): the curve is drawn for the values its sliders hold. The
 * curve as the tutor first drew it stays behind as a faint dashed line, so a move is seen against where it began.
 * Every move is recorded for the next turn (v2/board-touch-store.ts).
 */
import { useEffect, useMemo, useState } from 'react';
import { Mafs, Coordinates, Plot } from 'mafs';
import 'mafs/core.css';
import { parseFunctionString } from '@/lib/tutor/whiteboard/math-expr';
import { startValues, substituteParams, type GraphExplore } from '@/lib/tutor/v2/graph-explore';
import { noteBoardValues, recordBoardTouch } from '@/lib/tutor/v2/board-touch-store';
import { InlineMathText } from './InlineMathText';

const CURVE = ['#2563eb', '#dc2626', '#16a34a'];
const SLIDER = ['#c2410c', '#0f766e', '#7c3aed', '#be185d', '#1d4ed8', '#4d7c0f'];
// What a graph holds outlives a re-mount of its card (a page turned and turned back).
const held = new Map<string, Record<string, number>>();
const show = (v: number) => String(Math.round(v * 100) / 100).replace(/^-/, '−');

interface Props {
  title?: string;
  xRange?: [number, number];
  yRange?: [number, number];
  xLabel?: string;
  yLabel?: string;
  explore: GraphExplore;
}

export default function ExploreGraphRenderer({ title, xRange, yRange, xLabel, yLabel, explore }: Props) {
  const key = `${title ?? ''}|${explore.functions.join(';')}`;
  const start = useMemo(() => startValues(explore.params), [explore.params]);
  const [values, setValues] = useState<Record<string, number>>(() => held.get(key) ?? start);
  useEffect(() => { held.set(key, values); }, [key, values]);
  // The tutor is told what this graph holds from the moment it is drawn, moved or not.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { noteBoardValues(title, values); }, [key]);

  const live = useMemo(() => explore.functions.map((f) => parseFunctionString(substituteParams(f, values))), [explore.functions, values]);
  const first = useMemo(() => explore.functions.map((f) => parseFunctionString(substituteParams(f, start))), [explore.functions, start]);
  const moved = explore.params.some((p) => values[p.name] !== p.value);
  const viewBox = { x: (xRange ?? [-6, 6]) as [number, number], y: (yRange ?? [-6, 6]) as [number, number] };

  const set = (name: string, v: number) => {
    const next = { ...values, [name]: v };
    setValues(next);
    recordBoardTouch(title, next, name);
  };

  // The equation as it now stands, each slider's value in its own colour: y = (−0.5)(x − (3))² + (4).
  const now = explore.params.reduce((expr, p, i) => expr.replace(new RegExp(String.raw`(?<![A-Za-z\\])${p.name}(?![A-Za-z}])`, 'g'), () => `\\textcolor{${SLIDER[i % SLIDER.length]}}{${(values[p.name] ?? p.value) < 0 ? `(${show(values[p.name] ?? p.value)})` : show(values[p.name] ?? p.value)}}`), explore.functions[0]);

  return (
    // Sliders beside the plot, not above it: stacked, the card was taller than the lesson's frame and the student
    // had to scroll between the slider and the curve it moves (Praveen, portal-ea5b42f3).
    <div className="graph-container" data-testid="explore-graph">
      {title && <h4 className="mb-1 text-center font-medium text-gray-800"><InlineMathText text={title} /></h4>}
      <div className="mx-auto flex max-w-3xl flex-col items-center gap-x-6 gap-y-2 sm:flex-row sm:items-center">
        <div className="w-full shrink-0 sm:w-[17rem]">
          <div className="text-center text-lg text-slate-800"><InlineMathText text={`$y = ${explore.functions[0]}$`} /></div>
          <div className="mb-2 min-h-[1.75rem] text-center text-base text-slate-700"><InlineMathText text={`$y = ${now}$`} /></div>
          <div className="grid gap-2">
            {explore.params.map((p, i) => (
              <label key={p.name} className="flex items-center gap-2 text-sm text-slate-700">
                <span className="w-[4.75rem] shrink-0 rounded-lg px-2 py-1 text-center font-semibold tabular-nums text-white" style={{ background: SLIDER[i % SLIDER.length] }}>
                  <i className="font-serif">{p.name}</i> = {show(values[p.name] ?? p.value)}
                </span>
                <input
                  type="range" min={p.min} max={p.max} step={p.step} value={values[p.name] ?? p.value}
                  aria-label={`${p.name}, from ${p.min} to ${p.max}`}
                  onChange={(e) => set(p.name, Number(e.target.value))}
                  className="h-2 min-w-0 flex-1 cursor-pointer"
                  style={{ accentColor: SLIDER[i % SLIDER.length] }}
                />
              </label>
            ))}
          </div>
          <p className="mt-2 text-center text-xs text-slate-400">
            {moved ? <>Dashed: where it began. <button type="button" className="underline" onClick={() => { setValues(start); explore.params.forEach((p) => recordBoardTouch(title, start, p.name)); }}>Put it back</button></> : 'Drag a slider.'}
          </p>
        </div>
        <div className="w-full min-w-0 flex-1 overflow-hidden rounded-lg">
          <Mafs viewBox={viewBox} preserveAspectRatio={false} height={236}>
            <Coordinates.Cartesian />
            {moved && first.map((f, i) => <Plot.OfX key={`s${i}`} y={f} color="#94a3b8" style="dashed" weight={1.5} />)}
            {live.map((f, i) => <Plot.OfX key={`l${i}`} y={f} color={CURVE[i % CURVE.length]} weight={3} />)}
          </Mafs>
        </div>
      </div>
      {((xLabel && xLabel !== 'x') || (yLabel && yLabel !== 'y')) && <p className="mt-1 text-center text-xs text-slate-500">{[xLabel && `across: ${xLabel}`, yLabel && `up: ${yLabel}`].filter(Boolean).join(' · ')}</p>}
    </div>
  );
}
