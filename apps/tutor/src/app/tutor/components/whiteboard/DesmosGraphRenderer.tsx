'use client';

/**
 * Desmos Graph Renderer
 *
 * Renders mathematical graphs using the Desmos API.
 * Accepts LaTeX expressions directly — no fragile JS expression parsing.
 * Falls back to the legacy Mafs-based GraphRenderer if Desmos isn't loaded.
 */

import { useEffect, useRef, useState, useCallback, useImperativeHandle, useMemo, forwardRef } from 'react';
import type { GraphData, GraphFunction, GraphFunctionOfY } from '@core/knowledge/types';
import { InlineMathText } from './InlineMathText';
import { prettyMathLabel } from '@/lib/tutor/whiteboard/math-label';
import { normalizeShadedRegion } from '@/lib/tutor/whiteboard/math-expr';
import { parseAxisStep } from '@/lib/tutor/whiteboard/graph-axis';
import type { GraphFunctionSourceFields } from '@/lib/tutor/whiteboard/graph-function-source';
import { resolveInequalityEntry, normalizeLineStyle } from '@/lib/tutor/whiteboard/graph-inequalities';
import { GRAPH_COLORS } from '@/lib/tutor/whiteboard/inequality-facts';
import { TUTOR_GRAPH_CURVE_FEATURES } from '@/lib/tutor/orchestrator/turn-round-flags';
import { graphCurveFeatures, graphPointFeatures, isOpenGraphPoint } from '@/lib/tutor/whiteboard/graph-features';
import { parseFunctionString } from '@/lib/tutor/whiteboard/math-expr';
import { layoutGraphLabels, segmentColours } from './graph-label-layout';

// Color palette matching our existing design. Defined beside the computed
// inequality facts so the colour NAMED to the tutor is the colour drawn here.
const COLORS = GRAPH_COLORS;

export interface DesmosGraphRef {
  screenshot: (opts?: { width?: number; height?: number }) => string | null;
}

// Above this requested x:y span ratio, a graph's axes are too different in
// scale to be a "shape" — locking equal units-per-pixel would blow the smaller
// axis up and clip the curve. Such graphs (V vs T, data vs time) keep the
// brain's requested bounds. Shapes (circles, conics, geometry) sit well under
// this and still aspect-lock. ~6× chosen so a tall parabola/ellipse still locks
// but a disparate-unit data graph does not.
// R34 (session-1784833891496): was 6 — a cubic-analysis graph with spans
// 8×45 (ratio 5.6) got equalized, stretching x to ±40 and squeezing the
// curves into a sliver. The lock exists for SHAPES, and the rationale above
// says shapes have ratio ~1–3; cap it there so function graphs with honest
// unequal spans keep the brain's framing.
const ASPECT_LOCK_MAX_SPAN_RATIO = 3;

interface DesmosGraphRendererProps {
  type: string;
  data: GraphData;
  className?: string;
}

/**
 * Promote bare function names to LaTeX backslash form so Desmos doesn't
 * parse them as variable products. Idempotent — already-escaped forms are
 * skipped via the negative lookbehind.
 *
 * Why: the model commonly emits `sin(x)`, `cos(x)`, `pi` as plain text in
 * the `expr` field. In Desmos LaTeX, `sin(x)` is parsed as s·i·n·(x), so
 * the curve renders as nothing. We have to escape these before submission.
 */
function normalizeBareLatex(s: string): string {
  s = bracketExponents(s);
  // exp(…) and abs(…) written as plain functions: Desmos reads "exp(" as e·x·p and plots nothing (a capacitor's
  // charging curve 10*(1-exp(-x/2)) left empty axes, figure audit 2026-11-13).
  s = s.replace(/(?<![\\A-Za-z])exp(?=\s*\()/g, '\\exp');
  s = s.replace(/(?<![\\A-Za-z{])abs(?=\s*\()/g, '\\operatorname{abs}');
  s = s.replace(/(?<!\\)\b(sin|cos|tan|sec|csc|cot|sinh|cosh|tanh|log|ln|arcsin|arccos|arctan)\b/g, '\\$1');
  s = s.replace(/(?<!\\)\bsqrt\(([^()]*)\)/g, '\\sqrt{$1}');
  s = s.replace(/(?<!\\)\bpi\b/g, '\\pi');
  s = s.replace(/(?<!\\)\btheta\b/g, '\\theta');
  return s;
}

/**
 * Convert parenthesized exponents `^(...)` to LaTeX brace form `^{...}`,
 * matching balanced parens (so `e^(-0.7*x)` → `e^{-0.7*x}`). Without this,
 * Desmos reads `e^(` as "e raised to `(`" and the curve renders as nothing —
 * the model commonly emits plain-math exponents in the `expr` field, not LaTeX.
 * Idempotent: `^{...}` and single-token `^2` are left untouched.
 */
function bracketExponents(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '^' && s[i + 1] === '(') {
      let depth = 0;
      let j = i + 1;
      for (; j < s.length; j++) {
        if (s[j] === '(') depth++;
        else if (s[j] === ')' && --depth === 0) break;
      }
      if (j < s.length) {
        out += '^{' + bracketExponents(s.slice(i + 2, j)) + '}';
        i = j;
        continue;
      }
    }
    out += s[i];
  }
  return out;
}

/**
 * Convert a legacy JS function expression to LaTeX.
 * Handles common patterns from AI-generated expressions.
 */
export function jsExprToLatex(expr: string, variable: string = 'x'): string {
  let s = expr.trim();

  // Already looks like LaTeX (contains \frac, \sqrt, etc.)
  if (/\\(?:frac|sqrt|sin|cos|tan|log|ln)/.test(s)) return s;

  // JS Math functions → LaTeX
  // Math.exp first, with ONE level of paren nesting — R32b live
  // (session-1784829643398): the brain emitted
  // "Math.exp(-1.5*(x-3))" and the flat [^)]+ pattern would stop at the
  // inner ')' and mangle the argument.
  s = s.replace(/Math\.exp\(((?:[^()]|\([^()]*\))*)\)/g, 'e^{$1}');
  s = s.replace(/Math\.sqrt\(([^)]+)\)/g, '\\sqrt{$1}');
  s = s.replace(/Math\.sin\(([^)]+)\)/g, '\\sin\\left($1\\right)');
  s = s.replace(/Math\.cos\(([^)]+)\)/g, '\\cos\\left($1\\right)');
  s = s.replace(/Math\.tan\(([^)]+)\)/g, '\\tan\\left($1\\right)');
  s = s.replace(/Math\.log\(([^)]+)\)/g, '\\ln\\left($1\\right)');
  s = s.replace(/Math\.abs\(([^)]+)\)/g, '\\left|$1\\right|');
  s = s.replace(/Math\.PI/g, '\\pi');
  s = s.replace(/Math\.E/g, 'e');

  // ** → ^ for exponents
  s = s.replace(/\*\*/g, '^');

  // x2, x3 pattern → x^2, x^3 (common AI mistake)
  const v = variable;
  s = s.replace(new RegExp(`\\b${v}(\\d)\\b`, 'g'), `${v}^$1`);

  // Explicit * between coefficient and variable: 2*x → 2x (Desmos handles implicit mult)
  s = s.replace(/(\d)\s*\*\s*([a-zA-Z\\])/g, '$1$2');

  // Remove remaining explicit * (Desmos uses implicit multiplication)
  s = s.replace(/\s*\*\s*/g, '');

  // Promote any remaining bare function names (sin, cos, pi, etc.)
  s = normalizeBareLatex(s);

  return s;
}

/**
 * Get LaTeX for a graph function, preferring the latex field, falling back to JS conversion.
 */
export function getLatex(fn: GraphFunction | GraphFunctionOfY, variable: string = 'x'): string {
  // `expr` is the show_function_graph tool's documented LaTeX field; prefer it,
  // then the legacy `latex`/`fn`. Without this the brain's `expr` was ignored.
  // R32b (session-1784829643398): the brain sometimes writes JAVASCRIPT into
  // expr/latex ("Math.exp(-1.5*(x-3))", "x**2") — Desmos can't parse it and
  // silently plots NOTHING while the legend/points still render (curve
  // vanished from the IVT graph). Route JS-shaped expressions through the
  // JS→LaTeX converter instead of feeding them to Desmos raw.
  const looksLikeJs = (s: string) => /Math\.|\*\*/.test(s);
  if (fn.expr) return looksLikeJs(fn.expr) ? jsExprToLatex(fn.expr, variable) : normalizeBareLatex(fn.expr);
  if (fn.latex) return looksLikeJs(fn.latex) ? jsExprToLatex(fn.latex, variable) : normalizeBareLatex(fn.latex);
  if (fn.fn) return jsExprToLatex(fn.fn, variable);
  // 2026-10-22 (hw-14 p8, F8): a stored homework graph carried `expression`;
  // read last, after the fields above — the order is canonical in
  // whiteboard/graph-function-source. Routed like `expr`, not like `fn`: the
  // proposer writes plain math ("2.5*cos(3*x*pi/180)+0.5"), and jsExprToLatex
  // would run "x*pi" together into "xpi". GraphFunction lives in @core and
  // has no `expression`, so it is widened here.
  const expression = (fn as GraphFunctionSourceFields).expression;
  if (expression) return looksLikeJs(expression) ? jsExprToLatex(expression, variable) : normalizeBareLatex(expression);
  return variable;
}

const DesmosGraphRendererInner = forwardRef<DesmosGraphRef, DesmosGraphRendererProps>(
  function DesmosGraphRendererInner({ data: rawData, className = '' }, ref) {
    // xRange/yRange crash guard (R13 backlog item): a brain payload with a
    // missing or degenerate range crashed applyUniformBounds (reads
    // data.xRange[0] unconditionally). Normalize once here — invalid or
    // reversed ranges fall back to sane defaults instead of a dead card.
    const data = useMemo(() => {
      const okRange = (r: unknown): r is [number, number] =>
        Array.isArray(r) && Number.isFinite(r[0]) && Number.isFinite(r[1]) && r[1] > r[0];
      if (okRange(rawData?.xRange) && okRange(rawData?.yRange)) return rawData;
      return {
        ...rawData,
        xRange: okRange(rawData?.xRange) ? rawData.xRange : [-10, 10] as [number, number],
        yRange: okRange(rawData?.yRange) ? rawData.yRange : [-10, 10] as [number, number],
      };
    }, [rawData]);
    // Named axes measure two different things (volts against seconds): the units of one are not the units of the
    // other, so the window asked for is kept as it is. Otherwise equal units on both axes, when the spans are
    // comparable (see ASPECT_LOCK_MAX_SPAN_RATIO).
    const axisName = (v: unknown, plain: string) => (typeof v === 'string' && v.trim() && v.trim().toLowerCase() !== plain ? v.trim() : '');
    const xAxisName = axisName((data as { xLabel?: unknown }).xLabel, 'x');
    const yAxisName = axisName((data as { yLabel?: unknown }).yLabel, 'y');
    const xSpan0 = Math.abs(data.xRange[1] - data.xRange[0]);
    const ySpan0 = Math.abs(data.yRange[1] - data.yRange[0]);
    const aspectLocked = !xAxisName && !yAxisName && xSpan0 > 0 && ySpan0 > 0 && Math.max(xSpan0 / ySpan0, ySpan0 / xSpan0) <= ASPECT_LOCK_MAX_SPAN_RATIO;
    // The box takes the shape of the window asked for (within limits), so that an aspect-locked graph shows that
    // window and not three times its width: on a wide card a parabola asked for on −5..5 was drawn on −13..13.
    const PLOT_H = 380;
    const plotMaxWidth = aspectLocked ? Math.round(Math.max(460, Math.min(900, PLOT_H * (xSpan0 / ySpan0)))) : 680;
    const containerRef = useRef<HTMLDivElement>(null);
    const calculatorRef = useRef<Desmos.Calculator | null>(null);
    const [desmosLoaded, setDesmosLoaded] = useState(!!window.Desmos);
    // Labelled points as board features (graph-features.ts): a transparent
    // `data-feature` mark sits over each plotted point so a scribble can land
    // on "origin" ON THIS GRAPH. Positions are % of the plot box, recomputed
    // from the same math bounds applyUniformBounds() hands to Desmos.
    const pointFeatures = useMemo(() => graphPointFeatures(data.points), [data.points]);
    const [pointMarks, setPointMarks] = useState<Array<{ name: string; label: string; left: number; top: number }>>([]);
    // 2026-10-06b: the same for each plot and inequality — one mark on a point
    // of the curve that is in view, so a tick aimed at "y = -2x + 4" lands on
    // this graph's line (graph-features.ts `graphCurveFeatures`).
    const curveFeatures = useMemo(
      () => (TUTOR_GRAPH_CURVE_FEATURES ? graphCurveFeatures(data) : []),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [JSON.stringify([data.functions, data.functionsOfY, data.inequalities])],
    );
    const [curveMarks, setCurveMarks] = useState<Array<{ name: string; label: string; left: number; top: number }>>([]);
    // Inequalities resolved once per data change (LaTeX + strictness come
    // from the same parser the region check samples with).
    const inequalities = useMemo(
      () => (Array.isArray(data.inequalities) ? data.inequalities : [])
        .map((entry) => resolveInequalityEntry(entry))
        .filter((r): r is NonNullable<ReturnType<typeof resolveInequalityEntry>> => r !== null),
      [data.inequalities],
    );

    // Wait for Desmos script to load
    useEffect(() => {
      if (window.Desmos) {
        setDesmosLoaded(true);
        return;
      }
      // Poll for Desmos availability (script loaded via next/script)
      const interval = setInterval(() => {
        if (window.Desmos) {
          setDesmosLoaded(true);
          clearInterval(interval);
        }
      }, 100);
      return () => clearInterval(interval);
    }, []);

    // Initialize calculator
    useEffect(() => {
      if (!desmosLoaded || !containerRef.current || !window.Desmos) return;

      // Destroy previous instance if any
      if (calculatorRef.current) {
        calculatorRef.current.destroy();
      }

      const calculator = window.Desmos.GraphingCalculator(containerRef.current, {
        expressions: false,
        settingsMenu: false,
        zoomButtons: false,
        keypad: false,
        expressionsTopbar: false,
        border: false,
        lockViewport: true,
        links: false,
        images: false,
        folders: false,
        notes: false,
        qwertyKeyboard: false,
        plotImplicits: true,
        plotInequalities: true,
      });

      calculatorRef.current = calculator;

      // Uniform-scale viewport. Desmos (lockViewport + setMathBounds) stretches
      // the requested math box to fill the container, so when the container's
      // pixel aspect ratio doesn't match (xSpan : ySpan) a circle x²+y²=9
      // renders as a wide ellipse (observed 2026-06-20 JEE chord-of-contact
      // session). Pad the SHORTER math axis so (mathWidth : mathHeight) ==
      // (pixelWidth : pixelHeight) → equal units-per-pixel on both axes →
      // circles stay circular and tangents meet at the true angle. Re-apply on
      // resize (e.g. whiteboard fullscreen toggle).
      //
      // BUT equal units-per-pixel only makes sense when the two axes are on
      // COMPARABLE scales — i.e. the graph is a SHAPE where aspect fidelity
      // matters. For a data/relationship graph whose axes are wildly different
      // units (e.g. Volume[L] 0–5 vs Temperature[K] 0–700), forcing uniform
      // aspect blows the smaller axis up ~100× → the curve shoots off the top
      // and the labeled points collapse onto the x-axis (observed 2026-06-22
      // Charles's-Law V–T graph cut off, Console2). So only equalize when the
      // requested spans are within ASPECT_LOCK_MAX_SPAN_RATIO of each other;
      // beyond that, honor the brain's framing as-is (it sized the box to fit
      // the data). A circle/parabola/geometry graph has comparable spans (ratio
      // ~1–3) and still locks; a V–T / time-series graph (ratio ≫) does not.
      const container = containerRef.current;
      const applyUniformBounds = () => {
        const w = container.clientWidth, h = container.clientHeight;
        let cx = (data.xRange[0] + data.xRange[1]) / 2;
        let cy = (data.yRange[0] + data.yRange[1]) / 2;
        let xSpan = Math.abs(data.xRange[1] - data.xRange[0]);
        let ySpan = Math.abs(data.yRange[1] - data.yRange[0]);
        if (w > 0 && h > 0 && xSpan > 0 && ySpan > 0) {
          if (aspectLocked) {
            const pxRatio = w / h;
            if (xSpan / ySpan < pxRatio) xSpan = ySpan * pxRatio;
            else ySpan = xSpan / pxRatio;
          } else {
            // A window that starts exactly at zero puts the axis on the edge of the box, where its numbers have
            // no room: a little margin on that side keeps them readable.
            if (data.xRange[0] === 0) { const pad = xSpan * 0.07; cx -= pad / 2; xSpan += pad; }
            if (data.yRange[0] === 0) { const pad = ySpan * 0.09; cy -= pad / 2; ySpan += pad; }
            // And a point marked at the very end of the window is not cut in half by the edge.
            { const pad = xSpan * 0.03; cx += pad / 2; xSpan += pad; }
            { const pad = ySpan * 0.03; cy += pad / 2; ySpan += pad; }
          }
        }
        const left = cx - xSpan / 2;
        const top = cy + ySpan / 2;
        // 2026-10-20 (portal-f7a639d4, problem 8): a graph copied from a sheet
        // whose x-axis is marked π/2, π, 3π/2, 2π keeps those marks. Desmos
        // labels a π-multiple step in terms of π on its own; 0 = automatic.
        const xAxisStep = parseAxisStep(data.xAxisStep) ?? 0;
        const yAxisStep = parseAxisStep(data.yAxisStep) ?? 0;
        // An axis that measures something says what. The names are written outside the plot, below and to the
        // left (see the markup): written by Desmos along the axes they ran over the axis numbers and its mark.
        calculator.updateSettings({ xAxisStep, yAxisStep, xAxisLabel: '', yAxisLabel: '' } as Parameters<typeof calculator.updateSettings>[0]);
        calculator.setMathBounds({
          left,
          right: cx + xSpan / 2,
          bottom: cy - ySpan / 2,
          top,
        });
        if (pointFeatures.length > 0 && xSpan > 0 && ySpan > 0) {
          const next = pointFeatures
            .map((p) => ({
              name: p.name,
              label: p.label ?? p.description,
              left: Math.round(((p.x - left) / xSpan) * 10000) / 100,
              top: Math.round(((top - p.y) / ySpan) * 10000) / 100,
            }))
            .filter((m) => m.left >= 0 && m.left <= 100 && m.top >= 0 && m.top <= 100);
          setPointMarks((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
        } else {
          setPointMarks((prev) => (prev.length === 0 ? prev : []));
        }
        if (curveFeatures.length > 0 && xSpan > 0 && ySpan > 0) {
          const win = { left, right: cx + xSpan / 2, bottom: cy - ySpan / 2, top };
          const nextCurves = curveFeatures
            .map((c) => ({ c, at: c.anchor(win) }))
            .filter((m): m is { c: typeof curveFeatures[number]; at: { x: number; y: number } } => m.at !== null)
            .map(({ c, at }) => ({
              name: c.name,
              label: c.displayName,
              left: Math.round(((at.x - left) / xSpan) * 10000) / 100,
              top: Math.round(((top - at.y) / ySpan) * 10000) / 100,
            }))
            .filter((m) => m.left >= 0 && m.left <= 100 && m.top >= 0 && m.top <= 100);
          setCurveMarks((prev) => (JSON.stringify(prev) === JSON.stringify(nextCurves) ? prev : nextCurves));
        } else {
          setCurveMarks((prev) => (prev.length === 0 ? prev : []));
        }
        // The names of points and segments, each in a place of its own (graph-label-layout.ts). Placed again
        // whenever the box changes size, since the places are worked out in pixels.
        if (w > 0 && h > 0 && xSpan > 0 && ySpan > 0 && (labelPoints.length > 0 || labelSegments.length > 0)) {
          const placed = layoutGraphLabels({ width: w, height: h, window: { left, right: cx + xSpan / 2, bottom: cy - ySpan / 2, top }, points: labelPoints, segments: labelSegments, curves: labelCurves });
          const put = (id: string, at: { x: number; y: number } | null, label: string | undefined, color: string) => {
            if (!at || !label) return;
            // A hidden point shows its label centred on itself: the label goes exactly where it was placed.
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            calculator.setExpression({ id, latex: `\\left(${at.x},${at.y}\\right)`, color, label, showLabel: true, hidden: true } as any);
          };
          placed.points.forEach((at, i) => put(`ptl-${i}`, at, labelPoints[i].label, labelPoints[i].color));
          placed.segments.forEach((at, i) => put(`segl-${i}`, at, labelSegments[i].label, labelSegments[i].color));
        }
      };
      // What gets a name on the plot: the marked points and the straight segments.
      type RawSeg = { from: { x: number; y: number }; to: { x: number; y: number }; label?: string; color?: string };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const rawSegments = ((((data as any).segments ?? []) as RawSeg[])).filter((seg) => [seg?.from?.x, seg?.from?.y, seg?.to?.x, seg?.to?.y].every((v) => typeof v === 'number' && Number.isFinite(v)));
      const segColours = segmentColours(rawSegments);
      const labelSegments = rawSegments.map((seg, i) => ({ from: seg.from, to: seg.to, label: seg.label, color: segColours[i] }));
      const labelPoints = (data.points || []).filter((pt) => Number.isFinite(pt?.x) && Number.isFinite(pt?.y)).map((pt) => ({ x: pt.x, y: pt.y, label: pt.label || undefined, color: pt.color || '#2563eb' }));
      const labelCurves = (data.functions || []).map((fn) => { const src = fn.expr || fn.latex || fn.fn || (fn as GraphFunctionSourceFields).expression; return src && !/[=<>]/.test(src) ? parseFunctionString(src) : null; }).filter((f): f is (x: number) => number => f !== null);
      applyUniformBounds();
      const resizeObserver = new ResizeObserver(() => applyUniformBounds());
      resizeObserver.observe(container);

      let exprId = 0;

      // Add y=f(x) functions
      for (const fn of (data.functions || [])) {
        const latex = getLatex(fn, 'x');
        const color = fn.color || COLORS[exprId % COLORS.length];
        const id = `fn-${exprId++}`;

        // Build expression — prefix with "y=" if not already an equation
        let exprLatex = latex;
        if (!/[=<>]/.test(exprLatex)) {
          exprLatex = `y = ${exprLatex}`;
        }

        // Add domain restriction if specified
        if (fn.domain) {
          exprLatex += ` \\left\\{${fn.domain[0]} \\le x \\le ${fn.domain[1]}\\right\\}`;
        }

        calculator.setExpression({
          id,
          latex: exprLatex,
          color,
          label: fn.label || '',
          showLabel: !!fn.label,
          // A dashed line is a boundary that is NOT included (strict
          // inequality, asymptote). Solid is Desmos's default.
          ...(normalizeLineStyle(fn.lineStyle) === 'dashed' ? { lineStyle: window.Desmos!.Styles.DASHED } : {}),
        });
      }

      // Add x=f(y) functions
      for (const fn of (data.functionsOfY || [])) {
        const latex = getLatex(fn, 'y');
        const color = fn.color || COLORS[exprId % COLORS.length];
        const id = `fny-${exprId++}`;

        // Prefix with "x=" if not already an equation
        let exprLatex = latex;
        if (!/[=<>]/.test(exprLatex)) {
          exprLatex = `x = ${exprLatex}`;
        }

        // Add domain restriction if specified
        if (fn.domain) {
          exprLatex += ` \\left\\{${fn.domain[0]} \\le y \\le ${fn.domain[1]}\\right\\}`;
        }

        calculator.setExpression({
          id,
          latex: exprLatex,
          color,
          label: fn.label || '',
          showLabel: !!fn.label,
          // A dashed line is a boundary that is NOT included (strict
          // inequality, asymptote). Solid is Desmos's default.
          ...(normalizeLineStyle(fn.lineStyle) === 'dashed' ? { lineStyle: window.Desmos!.Styles.DASHED } : {}),
        });
      }

      // Straight segments (tutor v2, 2026-11-11): the legs of a right triangle, a radius, a distance. Each is a
      // two-point polygon, with its label at the midpoint.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      // Each segment has its own colour and its name beside it: four drawn alike and unnamed could not be told
      // apart (two vectors, a perpendicular and a projection, AP Precalculus, embed-1794456849622).
      labelSegments.forEach((seg) => {
        calculator.setExpression({
          id: `seg-${exprId++}`,
          latex: `\\operatorname{polygon}\\left(\\left(${seg.from.x},${seg.from.y}\\right),\\left(${seg.to.x},${seg.to.y}\\right)\\right)`,
          color: seg.color, fill: false, lineWidth: 2.5,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any);
      });

      // Add labeled points
      for (const pt of (data.points || [])) {
        const id = `pt-${exprId++}`;
        calculator.setExpression({
          id,
          latex: `(${pt.x}, ${pt.y})`,
          color: pt.color || '#2563eb',
          // Its name is placed apart (applyUniformBounds), clear of the other names.
          showLabel: false,
          pointSize: 9,
          // 2026-10-06c: a hole / excluded endpoint is drawn open.
          ...(isOpenGraphPoint(pt) ? { pointStyle: window.Desmos!.Styles.OPEN } : {}),
        });
      }

      // Inequalities, drawn natively: Desmos dashes the boundary of a strict
      // inequality and shades the side where it holds. Each one gets its own
      // translucent fill, so where several hold the shading is visibly
      // darker — that overlap is the solution of the system. (2026-10-06:
      // the only shading primitive used to be `shadedRegion`, a strip between
      // two curves, which cannot express a half-plane at all.)
      inequalities.forEach((ineq, i) => {
        calculator.setExpression({
          id: `ineq-${exprId++}`,
          latex: ineq.latex,
          color: ineq.color || COLORS[i % COLORS.length],
          fillOpacity: 0.22,
        });
      });

      // Add shaded region
      if (data.shadedRegion) {
        // Round 4 (E2): see normalizeShadedRegion.
        const sr = normalizeShadedRegion(data.shadedRegion);
        const id = `shade-${exprId++}`;
        if (sr.axis === 'x') {
          // Shade between two y=f(x) curves. Use min/max so the
          // brain's `between` order doesn't matter — observed
          // 2026-05-04 AP Calc session, brain emitted
          // between:["2*x","0"] for area under y=2x on [0,3]; if
          // we treat the first entry as the lower bound literally,
          // the constraint "2x ≤ y ≤ 0" is unsatisfiable on [0,3]
          // and Desmos shades nothing.
          const f1 = jsExprToLatex(sr.between[0], 'x');
          const f2 = jsExprToLatex(sr.between[1], 'x');
          calculator.setExpression({
            id,
            latex: `\\min\\left(${f1},${f2}\\right) \\le y \\le \\max\\left(${f1},${f2}\\right) \\left\\{${sr.from} \\le x \\le ${sr.to}\\right\\}`,
            color: sr.color || '#16a34a',
          });
        } else {
          // Shade between two x=f(y) curves. Same min/max guard.
          const f1 = jsExprToLatex(sr.between[0], 'y');
          const f2 = jsExprToLatex(sr.between[1], 'y');
          calculator.setExpression({
            id,
            latex: `\\min\\left(${f1},${f2}\\right) \\le x \\le \\max\\left(${f1},${f2}\\right) \\left\\{${sr.from} \\le y \\le ${sr.to}\\right\\}`,
            color: sr.color || '#16a34a',
          });
        }
      }

      return () => {
        resizeObserver.disconnect();
        calculator.destroy();
        calculatorRef.current = null;
      };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [desmosLoaded, JSON.stringify(data)]);

    // Expose screenshot method
    const takeScreenshot = useCallback((opts?: { width?: number; height?: number }): string | null => {
      if (!calculatorRef.current) return null;
      try {
        return calculatorRef.current.screenshot({
          width: opts?.width || 500,
          height: opts?.height || 400,
          targetPixelRatio: 2,
        });
      } catch {
        return null;
      }
    }, []);

    useImperativeHandle(ref, () => ({ screenshot: takeScreenshot }), [takeScreenshot]);

    if (!desmosLoaded) {
      return (
        <div className={`graph-container ${className}`}>
          {/* Graph titles are math-heavy and the brain emits $…$ despite the
            plain-text-fields prompt rule (2026-07-22 live, twice) — render
            $-spans like problem titles do; plain titles pass through. This is
            the PRIMARY showGraph renderer (Desmos loaded) — the Mafs
            GraphRenderer fallback has the same fix. */}
        {data.title && <h4 className="text-center font-medium text-gray-800 mb-2"><InlineMathText text={data.title} /></h4>}
          <div className="flex items-center justify-center h-[300px] bg-gray-50 text-gray-400 text-sm">
            Loading graph...
          </div>
        </div>
      );
    }

    return (
      <div className={`graph-container ${className}`}>
        {/* Graph titles are math-heavy and the brain emits $…$ despite the
            plain-text-fields prompt rule (2026-07-22 live, twice) — render
            $-spans like problem titles do; plain titles pass through. This is
            the PRIMARY showGraph renderer (Desmos loaded) — the Mafs
            GraphRenderer fallback has the same fix. */}
        {data.title && <h4 className="text-center font-medium text-gray-800 mb-2"><InlineMathText text={data.title} /></h4>}
        <div className="flex items-stretch justify-center w-full">
        {yAxisName && (
          <div className="flex items-center justify-center shrink-0 text-[13px] text-gray-700 whitespace-nowrap" style={{ width: 22, writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}>
            <InlineMathText text={yAxisName} />
          </div>
        )}
        <div className="relative w-full" style={{ maxWidth: plotMaxWidth }}>
          <div
            ref={containerRef}
            className="w-full"
            // Fixed pixel box; applyUniformBounds() pads the math bounds to this
            // box's aspect ratio so the scale is uniform (circles stay circular).
            // In a short lesson frame the box gives way, so the curve's label under it is not pushed below the
            // typing bar (Praveen, portal-5dbd3034: "the label below getting hidden").
            style={{ height: PLOT_H, maxHeight: 'max(240px, min(450px, calc(100dvh - 330px)))' }}
          />
          {/* Feature marks over the labelled points — invisible, never
              intercept input; the scribble overlay resolves them by rect. */}
          {[...curveMarks, ...pointMarks].map((m) => (
            <div
              key={m.name}
              data-feature={m.name}
              data-feature-label={m.label}
              aria-hidden="true"
              className="absolute pointer-events-none"
              style={{ left: `${m.left}%`, top: `${m.top}%`, width: 30, height: 30, transform: 'translate(-50%, -50%)' }}
            />
          ))}
        </div>
        </div>
        {xAxisName && <div className="text-center text-[13px] text-gray-700 mt-1"><InlineMathText text={xAxisName} /></div>}
        {/* Legend */}
        {(data.functions?.length || 0) + (data.functionsOfY?.length || 0) + inequalities.length > 0 && (
          <div className="flex gap-4 justify-center mt-2 flex-wrap">
            {inequalities.map((ineq, i) => (
              <div key={`ineq-${i}`} className="flex items-center gap-2 text-sm">
                <div
                  className="w-4 h-3 rounded-sm border"
                  style={{
                    backgroundColor: `${ineq.color || COLORS[i % COLORS.length]}`,
                    opacity: 0.45,
                    borderStyle: ineq.strict ? 'dashed' : 'solid',
                    borderColor: ineq.color || COLORS[i % COLORS.length],
                  }}
                />
                <span><InlineMathText text={prettyMathLabel(ineq.label || ineq.pretty)} /></span>
              </div>
            ))}
            {/* A curve's legend is its name, or failing that the equation given for the legend alone (never drawn on
                the curve). Its colour is the curve's own: counted over the named curves only, the legend of a second
                line took the first line's colour. */}
            {(data.functions || []).map((fn, i) => ({ fn, i, text: fn.label || (fn as { legend?: string }).legend })).filter(({ text }) => !!text).map(({ fn, i, text }) => (
              <div key={`fn-${i}`} className="flex items-center gap-2 text-sm">
                <div className="w-4 h-1 rounded" style={{ backgroundColor: fn.color || COLORS[i % COLORS.length] }} />
                <span><InlineMathText text={prettyMathLabel(text!)} /></span>
              </div>
            ))}
            {(data.functionsOfY || []).filter(f => f.label).map((fn, i) => (
              <div key={`fny-${i}`} className="flex items-center gap-2 text-sm">
                <div className="w-4 h-1 rounded" style={{ backgroundColor: fn.color || COLORS[((data.functions?.length || 0) + i) % COLORS.length] }} />
                <span><InlineMathText text={prettyMathLabel(fn.label!)} /></span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }
);

DesmosGraphRendererInner.displayName = 'DesmosGraphRenderer';

export const DesmosGraphRenderer = DesmosGraphRendererInner;
export default DesmosGraphRenderer;
