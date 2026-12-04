'use client';

/**
 * The lesson's cover: what a voice lesson opens on when its plan carries one (plan metadata `cover`), instead of
 * an empty board with an orb. A finished page before any tap: the title, what the student will be able to do,
 * who teaches it, one start control, and the lesson's own figure partly drawn. The tap draws the rest of the
 * figure, which fills the wait for the microphone and the first words; the board's first item then replaces it.
 * (Praveen, 2026-12-03: "a visually great looking and professional tutor that impresses in the first instant".)
 */
import { Play } from 'lucide-react';
import { CommandRenderer } from '../whiteboard/WhiteboardCanvas';
import { toWhiteboardCommand } from '@/lib/tutor/whiteboard/process-tool-call';

export interface LessonCoverData {
  /** What the student will be able to do, one line. */
  goal?: string;
  /** Course and place in it: "Algebra 1 · Unit 8". */
  eyebrow?: string;
  /** The lesson's figure, as a board tool call. */
  figure?: { name: string; args: Record<string, unknown> };
}

/** Reads plan metadata `cover`; undefined when the plan has none worth showing. */
export function readLessonCover(raw: unknown): LessonCoverData | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as { goal?: unknown; eyebrow?: unknown; figure?: { name?: unknown; args?: unknown } };
  const figure = r.figure && typeof r.figure.name === 'string' && r.figure.args && typeof r.figure.args === 'object' ? { name: r.figure.name, args: r.figure.args as Record<string, unknown> } : undefined;
  const goal = typeof r.goal === 'string' && r.goal.trim() ? r.goal.trim().slice(0, 200) : undefined;
  if (!figure && !goal) return undefined;
  return { ...(goal ? { goal } : {}), ...(typeof r.eyebrow === 'string' && r.eyebrow.trim() ? { eyebrow: r.eyebrow.trim().slice(0, 80) } : {}), ...(figure ? { figure } : {}) };
}

interface Props {
  cover: LessonCoverData;
  title: string;
  teacherName?: string;
  minutes?: number;
  started: boolean;
  onStart?: () => void;
  startLabel: string;
  startingLabel: string;
}

export function LessonCover({ cover, title, teacherName, minutes, started, onStart, startLabel, startingLabel }: Props) {
  const figure = cover.figure ? toWhiteboardCommand(cover.figure.name, cover.figure.args) : null;
  return (
    <div data-testid="lesson-cover" className="absolute inset-0 z-[6] overflow-y-auto bg-[#fbf8f1] pointer-events-auto"
      style={{ backgroundImage: 'linear-gradient(#ece6d6 1px, transparent 1px), linear-gradient(90deg, #ece6d6 1px, transparent 1px)', backgroundSize: '44px 44px' }}>
      <div className="mx-auto grid min-h-full max-w-6xl items-center gap-8 px-6 pb-36 pt-20 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] md:px-12">
        <div>
          {cover.eyebrow && <p className="text-xs font-semibold uppercase tracking-[0.16em] text-orange-700 sm:text-sm">{cover.eyebrow}</p>}
          <h2 className="mt-2 font-serif text-3xl font-semibold leading-[1.06] tracking-tight text-slate-900 sm:text-4xl lg:text-5xl">{title}</h2>
          {cover.goal && <p className="mt-4 max-w-md text-base leading-relaxed text-slate-600 sm:text-lg">{cover.goal}</p>}
          {(teacherName || minutes) && (
            <div className="mt-6 flex items-center gap-3">
              <span className="h-11 w-11 shrink-0 rounded-full bg-gradient-to-br from-orange-300 to-orange-600 shadow" aria-hidden />
              <span>
                {teacherName && <span className="block text-sm font-semibold text-slate-900 sm:text-base">{teacherName}</span>}
                {minutes ? <span className="block text-xs text-slate-500 sm:text-sm">about {minutes} minutes</span> : null}
              </span>
            </div>
          )}
          <div className="mt-8 h-14">
            {started ? (
              <p className="ss-cap flex items-center gap-2 text-base text-slate-500"><span className="inline-block h-2 w-2 animate-pulse rounded-full bg-orange-600" />{startingLabel}</p>
            ) : onStart ? (
              <button type="button" onClick={onStart} data-testid="lesson-cover-start"
                className="inline-flex items-center gap-3 rounded-full bg-slate-900 px-7 py-3.5 text-base font-semibold text-white shadow-lg shadow-slate-900/25 transition-transform hover:-translate-y-0.5 active:translate-y-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-slate-900">
                <Play className="h-4 w-4 fill-current" /> {startLabel}
              </button>
            ) : null}
          </div>
        </div>
        {figure && (
          // Before the tap the figure is partly drawn: its left part inked, the rest faint. The tap draws it across.
          <div className="relative pointer-events-none select-none" aria-hidden>
            {/* Drawn once, with a veil of paper over the part not yet inked. Two copies, one faint and one clipped, did
                not always come out the same size, and the inked half sat off the faint one (Praveen, 2026-12-03). */}
            <CommandRenderer command={figure as never} />
            <div className="absolute inset-0 bg-[#fbf8f1]/80" style={{ clipPath: started ? 'inset(0 0 0 100%)' : 'inset(0 0 0 44%)', transition: 'clip-path 2.6s cubic-bezier(.3,.1,.2,1)' }} />
          </div>
        )}
      </div>
    </div>
  );
}
