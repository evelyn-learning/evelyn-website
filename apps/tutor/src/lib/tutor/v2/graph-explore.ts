/**
 * A graph the student can move (tutor v2).
 *
 * A graph block may name the letters of its curve as sliders, one line each: `a = 1 | -3 to 3`. The board then
 * draws the curve for the values the sliders hold, and the student moves them. What they have set travels with
 * the next turn (`V2BoardTouch`), so the tutor speaks about the curve the student is looking at, not the one it
 * first drew.
 *
 * The ordinary graph call still carries the curve with the starting values put in, so every existing check on a
 * graph (window, points, consistency) reads a plain function; `explore` rides beside it for the renderer.
 *
 * Pure: no React, no DOM.
 */

export interface GraphParam { name: string; value: number; min: number; max: number; step: number }
export interface GraphExplore { functions: string[]; params: GraphParam[] }

/** What the student has set on a movable graph since the tutor last heard of it. */
export interface V2BoardTouch { title?: string; values: Record<string, number>; moved: string[] }

// One letter (never x, y or e, which a curve already uses), a starting value, and optionally the range it may take.
const PARAM_RE = /^\s*\$?([a-df-wzA-DF-WZ])\s*=\s*([-−]?\d+(?:\.\d+)?)\$?\s*(?:\|\s*(?:from\s+)?([-−]?\d+(?:\.\d+)?)\s*(?:to|\.\.|,)\s*([-−]?\d+(?:\.\d+)?)\s*)?(?:\|\s*(?:step\s+)?(\d+(?:\.\d+)?)\s*)?$/;
const n = (s: string) => Number(s.replace(/−/g, '-'));

export function parseParamLine(line: string): GraphParam | null {
  const m = line.match(PARAM_RE);
  if (!m) return null;
  const value = n(m[2]);
  let min = m[3] !== undefined ? n(m[3]) : Math.min(-5, value - 5);
  let max = m[4] !== undefined ? n(m[4]) : Math.max(5, value + 5);
  if (min > max) [min, max] = [max, min];
  if (min === max || value < min || value > max) return null;
  // Small steps: at 0.5 a drag moved the curve in jumps (Praveen, portal-ea5b42f3).
  const step = m[5] ? Number(m[5]) : max - min <= 20 ? 0.1 : (max - min) / 200;
  return { name: m[1], value, min, max, step: step > 0 ? step : 0.1 };
}

/** The expression with each slider letter replaced by its value: `a(x - h)^2 + k` → `(2)(x - (3))^2 + (-1)`. */
export function substituteParams(expr: string, values: Record<string, number>): string {
  let out = expr;
  for (const [name, v] of Object.entries(values)) {
    // A letter standing alone: not part of a word or a LaTeX command (\frac, sin), and not a subscript's name.
    out = out.replace(new RegExp(String.raw`(?<![A-Za-z\\])${name}(?![A-Za-z])`, 'g'), `(${Number.isFinite(v) ? v : 0})`);
  }
  return out;
}

/** The letters of `expr` that are sliders. */
export function paramsUsed(expr: string, params: GraphParam[]): GraphParam[] {
  return params.filter((p) => new RegExp(String.raw`(?<![A-Za-z\\])${p.name}(?![A-Za-z])`).test(expr));
}

/**
 * Splits a graph block's lines into slider lines and the rest. Null when the block names no slider, or names one
 * that no curve uses (a line such as "c = 5" in an ordinary graph is then left for the graph to read as before).
 */
export function splitExplore(lines: string[]): { rest: string[]; params: GraphParam[] } | null {
  const params: GraphParam[] = []; const rest: string[] = [];
  for (const l of lines) {
    const p = parseParamLine(l);
    if (p && !params.some((q) => q.name === p.name)) params.push(p); else if (!p) rest.push(l);
  }
  if (!params.length) return null;
  const used = params.filter((p) => rest.some((l) => paramsUsed(l.split('|')[0], [p]).length));
  return used.length ? { rest, params: used } : null;
}

export function startValues(params: GraphParam[]): Record<string, number> {
  return Object.fromEntries(params.map((p) => [p.name, p.value]));
}

const show = (v: number) => String(Math.round(v * 100) / 100).replace(/^-/, '−');

/** One line of a turn's facts: what the graph holds as the turn is sent, and what the student moved since the last. */
export function boardTouchFact(t: V2BoardTouch): string {
  const all = Object.entries(t.values).map(([k, v]) => `${k} = ${show(v)}`).join(', ');
  const moved = t.moved.filter((k) => k in t.values);
  return `the graph with sliders${t.title ? ` "${t.title}"` : ''} stands at ${all}, read from the screen as this turn began${moved.length ? ` (the student moved ${moved.join(' and ')} since your last reply)` : ''}. These are the values the student sees; any value you or the board named earlier for these letters is out of date, and the curve on screen is the one these give. Whatever you say about the graph has to be true of it as it stands. Do not read the values out as news, and do not put the graph up again: they are looking at it. They may move a slider again while you speak, so when your next step hangs on an exact value, ask them to set it or to read it off`;
}

/** Reads the touch a client sent with a turn; null when it is not one. */
export function readBoardTouch(raw: unknown): V2BoardTouch | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { title?: unknown; values?: unknown; moved?: unknown };
  if (!r.values || typeof r.values !== 'object') return null;
  const values: Record<string, number> = {};
  for (const [k, v] of Object.entries(r.values as Record<string, unknown>).slice(0, 6)) if (/^[A-Za-z]$/.test(k) && typeof v === 'number' && Number.isFinite(v)) values[k] = v;
  if (!Object.keys(values).length) return null;
  const moved = Array.isArray(r.moved) ? r.moved.filter((x): x is string => typeof x === 'string' && x in values).slice(0, 6) : [];
  return { ...(typeof r.title === 'string' && r.title.trim() ? { title: r.title.trim().slice(0, 120) } : {}), values, moved };
}

/** What a lesson that uses movable graphs is told about writing one (facts; the standing prompt has no room for it). */
export const GRAPH_SLIDERS_FACT = 'this lesson\'s graphs can carry sliders the student moves. In a graph block write the curve with letters, then one line per letter with its starting value and range: "a = 1 | -3 to 3". Use it where the idea is what a letter does to the curve, ask the student to move one slider and say what changed, and build on what they found. One movable graph on a page; an ordinary graph for a curve that is fixed';

/** While a movable graph is on the page in work: its moves are the student's to make. */
export const GRAPH_ON_PAGE_FACT = (letters: string[]) => `the graph on this page has sliders the student moves (${letters.join(', ')}). Every move on it is theirs to make: to show what a letter does, ask them to drag that slider to a value and tell you what happened, then wait for them. Do not write the graph again with the new value, and do not put up a second graph for it; you are told below when they have moved one. When your words name one of these letters, write it as mathematics ($a$), so the voice says the letter and not a word`;
