/**
 * Tutor brain v2 — the board as the runtime knows it.
 *
 * A plain record of pages and what is on them, kept from the outcome of each
 * tool call. In the browser the outcome comes from the real whiteboard; in the
 * offline harness `applyToModelBoard` stands in for it. Either way the model
 * is told what painted, and the record is what the facts block reports.
 */
import { solveDiagram } from '../diagrams/catalog/manifest';
import type { V2Board, V2BoardOutcome } from './types';
import { TUTOR_V2_CARD_EVERY_SENTENCE } from '../orchestrator/flags';

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** A one-line description of what a board tool call shows. */

export function summariseBoardCall(name: string, args: Record<string, unknown>): string {
  const problem = (args.problem ?? {}) as Record<string, unknown>;
  const parts = [text(args.title), text(problem.title), text(args.label), text(problem.statement), text(args.statement), text(args.problem), text(args.latex), text(args.text), text(args.expression), text(args.concept), text(args.code), text(args.sentence)]
    .filter(Boolean);
  const fns = Array.isArray(args.functions) ? (args.functions as Array<Record<string, unknown>>).map((f) => text(f.expression) || text(f.latex)).filter(Boolean).join(', ') : '';
  // Tables, timelines and organisers: their cells, in reading order.
  const flat = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap(flat) : v && typeof v === 'object' ? Object.values(v as Record<string, unknown>).flatMap(flat) : typeof v === 'string' && v.trim() ? [v.trim()] : []);
  const structured = [args.params, args.components, args.leftHeader, args.rightHeader, args.headers, args.rows, args.events, args.leftItems, args.rightItems, args.steps, args.source, args.object, args.forces, args.inequalities, args.functions, Array.isArray(args.points) ? (args.points as Array<Record<string, unknown>>).map((p) => String(p.label ?? p.value ?? '')) : []].flatMap(flat).join(' · ');
  // (A circuit is its components and how they are wired: with none of that in its summary, every untitled
  // circuit read "(no text)" and a parallel pair was refused as the series loop already up, embed-1794500923861.)
  // A catalogue figure is its numbers as much as its words: two solids of revolution with different profiles
  // summarised alike, and the second was refused as already on the board (embed-1794446765164).
  const figure = name === 'show_diagram' ? JSON.stringify(args.params ?? {}).replace(/["{}]/g, '').slice(0, 160) : '';
  const body = [[...new Set(parts)].join(' — '), fns, structured, figure].filter(Boolean).join(' — ') || '(no text)';
  return body.length > 300 ? `${body.slice(0, 297)}…` : body;
}

/** A problem card states the task. Sentences after it that tell the student how to begin ("Rewrite it as one
 *  fraction, then check the form.") take the first step away from them, and the model adds them however it
 *  is asked not to (embed-1794345628228). They are cut from the card: a sentence after the first that opens
 *  with a method verb, outside any maths span. Parts "(a) … (b) …" are tasks and stay.
 *  2026-11-25: "Get the bars alone first, then split into two cases." and "Subtract first, then divide all three parts
 *  by −2, and watch what happens to the signs." stayed on cards, and the first was read out as the card's ask
 *  (Crimsora Algebra 1, portal-e95b6411, portal-bc333a77). */
const METHOD_LEAD = /^(?:(?:first|start|begin|then|next|now|remember|hint|note|tip)\b[\s,:]*)*(?:rewrite|convert|combine|check|verify|confirm|identify|name|let|take|use|apply|try|recall|think|consider|notice|substitute|plug|factor|rationali[sz]e|simplify|set|write|express|multiply|divide|subtract|add|isolate|undo|get|do|split|expand|distribute|cancel|move|keep|watch|be careful|make sure|don'?t forget|differentiate|start|begin|remember|hint|note|this (?:is|starts|gives|has)|direct substitution|it (?:is|starts|gives)|you(?:'ll| will| may| can| need| should))\b/i;
const TASK_LEAD = /^(?:find|solve|evaluate|compute|calculate|classify|determine|give|state|explain|show|prove|sketch|graph|draw|work out|decide|say|tell|describe|compare|list|complete|fill|estimate|predict|build|construct|match)\b/i;
export function taskOnly(statement: string): { statement: string; cut: string[] } {
  // Split into sentences without breaking $…$ spans.
  const parts: string[] = []; let cur = ''; let inMath = false;
  for (let i = 0; i < statement.length; i++) {
    const ch = statement[i]; cur += ch;
    if (ch === '$') inMath = !inMath;
    if (!inMath && /[.!?]/.test(ch) && (i + 1 >= statement.length || /\s/.test(statement[i + 1]))) { parts.push(cur); cur = ''; }
  }
  if (cur.trim()) parts.push(cur);
  const keep: string[] = []; const cut: string[] = [];
  // A method sentence is cut only once the card has stated its task. "A parabola has focus (0, 1) and directrix
  // y = −1. Write its equation." lost its second sentence, and the card asked nothing (embed-1794374818774).
  let asked = false;
  parts.forEach((s, i) => {
    const t = s.trim();
    const method = i > 0 && !/^\(?[a-e]\)/i.test(t) && !/\?$/.test(t) && !/\b(?:your|the) (?:answer|work|working|reasoning)\b/i.test(t) && METHOD_LEAD.test(t);
    if (method && asked) cut.push(t); else keep.push(s);
    if (/\?$/.test(t) || METHOD_LEAD.test(t) || TASK_LEAD.test(t)) asked = true;
  });
  return keep.join('').trim() ? { statement: keep.join('').trim(), cut } : { statement, cut: [] };
}

/** Ordinary words typed straight into LaTeX are set as a run of italic variables with no spaces: "and at x = 3"
 *  appeared on the board as "andatx = 3" (embed-1794361050464). They are wrapped in \text{}. */
const PLAIN_WORDS = 'and|at|so|then|gives|give|when|if|for|the|is|are|or|to|of|with|which|because|since|that|we|get|you|becomes|means|where|from|into|but|not|both|each|by|on|in|as|now|after|before|times|plus|minus|equals|over|per|total|answer|check|left|right|east|west|north|south|toward|away|net|force';
/** Names of functions written without their backslash ("sinx", "logx"): mathematics, not words. */
const MATHS_NAME = /^(?:(?:arc)?(?:sin|cos|tan|sec|csc|cot)h?[a-z]?|(?:log|exp|lim|max|min|det|sqrt|frac|mod|gcd|lcm)[a-z]?)$/i;
/** \\mathrm{…} is roman type for symbols and drops the spaces between words: "(usable by plants)" came out
 *  "(usablebyplants)" (embed-1794376956230). Words inside it get their spaces back. */
export function spacedRoman(latex: string): string {
  return latex.replace(/\\mathrm\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g, (_m, body: string) => `\\mathrm{${body.replace(/(?<=[A-Za-z,)])[ ]+(?=[A-Za-z(])/g, '\\ ')}}`);
}
/** Several statements typed as one row, with \quad between them, wrap wherever the row runs out, in the middle
 *  of a statement: "f(−3) = 81 − 72 + 1 = 10, f(−2) = 16 − 32 + 1" broke before "= −15" (AP Calculus BC,
 *  portal-8e2d86f3). Three or more, or two long ones, go up one to a line. */
export function stackedRow(latex: string): string {
  if (/\\\\|\\begin\s*\{/.test(latex)) return latex;
  const parts = latex.split(/\s*,?\s*\\q?quad\s*/).map((x) => x.trim().replace(/,$/, '').trim()).filter(Boolean);
  const balanced = (x: string) => x.split('{').length === x.split('}').length && x.split('\\left').length === x.split('\\right').length;
  if (parts.length < 2 || !parts.every((x) => balanced(x) && /=|<|>|\\(?:approx|le|ge|neq|implies|to)\b/.test(x))) return latex;
  if (parts.length < 3 && latex.replace(/\\[A-Za-z]+|[{}\s]/g, '').length <= 48) return latex;
  return `\\begin{aligned} ${parts.map((x) => `&${x}`).join(' \\\\ ')} \\end{aligned}`;
}
export function wordsAsText(latex: string): string {
  const plain = new RegExp(`^(?:${PLAIN_WORDS})$`, 'i');
  // An English word is one of the short words above, or four letters and more written as a word is: a variable
  // is a letter or two, and a product of four in a row is rare. Only "so" and "the" of "so (0, -3) fails the test"
  // were on the list, and the rest was set as mathematics, in italics with no spaces (Digital SAT, portal-a9b9b4d4).
  const isWord = (w: string) => plain.test(w) || (/^[A-Za-z][a-z]{3,}$/.test(w) && !MATHS_NAME.test(w));
  const run = /(?<![\\A-Za-z])[A-Za-z]+(?![A-Za-z])(?:\s+[A-Za-z]+(?![A-Za-z]))*/g;
  // Leave what is already inside \text{…} (and its relatives) alone, and the names an environment or a colour takes.
  return latex.split(/(\\(?:text|textrm|textbf|textit|mathrm|mathbf|mathit|mathsf|mathtt|mathbb|mathcal|operatorname|begin|end|color|textcolor|tag|label)\s*\{[^{}]*\})/).map((part, i) => (i % 2 ? part : part.replace(run, (found: string, at: number) => {
    // Inside a subscript or a braced argument the words stand close: no space either side.
    const tight = /[{_^]$/.test(part.slice(0, at));
    let out = ''; let gap = ''; const held: string[] = [];
    const flush = () => { if (held.length) { out += tight ? `\\text{${held.join(' ')}}` : `\\text{ ${held.join(' ')} }`; held.length = 0; } };
    const pieces = found.split(/(\s+)/);
    for (let k = 0; k < pieces.length; k++) {
      const piece = pieces[k];
      if (!piece) continue;
      if (/^\s+$/.test(piece)) { if (held.length) gap = piece; else out += piece; continue; }
      // "a" between two words is the article, not a variable.
      if (isWord(piece) || (piece === 'a' && held.length > 0 && isWord(pieces[k + 2] ?? ''))) { held.push(piece); gap = ''; } else { flush(); out += gap + piece; gap = ''; }
    }
    flush();
    return out + gap;
  }))).join('');
}

/** Why a board call would not sit well on the board, or null. An equation card is one centred line of
 *  KaTeX: sentences inside \text{} and long unbroken lines run off its edge and are clipped (the
 *  "Hypotheses: f, g differentiable near a…" card, embed-1794336536781). */
export function boardMisfit(name: string, args: Record<string, unknown>): string | null {
  // A figure with nothing in it is worse than no figure (an empty graph grid titled "Tug-of-war" opened a
  // forces lesson, embed-1794363148240).
  const count = (v: unknown) => (Array.isArray(v) ? v.length : 0);
  if (name === 'show_function_graph' && count(args.functions) + count(args.functionsOfY) + count(args.inequalities) + count(args.points) + count(args.segments) === 0) return 'a graph needs at least one function or point to plot; for anything else use the form that fits it';
  if (name === 'show_free_body_diagram' && count(args.forces) === 0) return 'a forces diagram needs at least one force: name | direction | size';
  // A figure tool called with nothing in it paints an empty frame (an empty Venn diagram opened a statistics
  // lesson, browser run 2026-11-11).
  if (/^show_/.test(name) && Object.keys(args).filter((k) => k !== 'title').length === 0) return 'it was given nothing to draw';
  // A catalogue figure is drawn from its parameters by a solver; one it cannot solve would paint an error card.
  if (name === 'show_diagram' && args.type !== 'hierarchy_pyramid') {
    const params = (args.params ?? {}) as Record<string, unknown>;
    if (typeof params.unreadable === 'string') return 'the figure\'s parameters must be one JSON object';
    try { solveDiagram(String(args.type ?? ''), params); } catch (err) { return `the figure could not be drawn: ${err instanceof Error ? err.message : String(err)}`.slice(0, 220); }
  }
  if (name === 'show_diagram' && args.type === 'hierarchy_pyramid' && count((args.params as Record<string, unknown> | undefined)?.tiers) < 2) return 'ranks need at least two levels, one per line from the top down';
  if (name === 'show_venn_diagram' && count(args.sets) < 2) return 'a Venn diagram needs its two or three sets';
  if (name === 'show_stats' && (args.type === 'bar' ? count((args.bar as Record<string, unknown> | undefined)?.categories) === 0 : (args.type === 'dotplot' || args.type === 'histogram') && count(args.data) < 2 && count(args.bins) < 1)) return 'a chart needs its data: the values separated by commas, or for a bar chart one bar per line, name | value';
  if (name === 'show_number_line' && count(args.points) + count(args.intervals) + count(args.segments) === 0) return 'a number line needs at least one point or interval';
  if ((name === 'show_table' && count(args.rows) === 0) || (name === 'show_timeline' && count(args.events) === 0)) return 'it has no rows: write one per line, cells separated by |';
  // A sequence, timeline or cycle of one thing is a sentence in a box (a one-step "sequence" appeared in an
  // AP US History lesson, embed-1794376295543).
  const spec = (args.spec ?? args) as Record<string, unknown>;
  if (name === 'show_graphic_organizer' && spec.kind === 'sequence' && count(spec.steps) < 2) return 'steps need at least two, one per line; a single point is a note';
  if (name === 'show_timeline' && count(args.events) < 2) return 'a timeline needs at least two dated events; a single date is a note';
  if (name === 'show_cycle_diagram' && count(args.stages) < 3) return 'a cycle needs at least three stages, one per line';
  if (name === 'show_concept_map' && count(args.edges) < 2) return 'a web needs at least two links, one per line: from | how | to';
  if (name === 'show_map' && count(args.pins) === 0) return 'a map needs at least one place: name | latitude | longitude';
  if (name === 'show_sentence' && !text(args.sentence)) return 'a sentence card needs its sentence, between the tags';
  if (name !== 'show_equation') return null;
  const latex = text(args.latex);
  const words = [...latex.matchAll(/\\text(?:rm|bf|it)?\{([^}]*)\}/g)].flatMap((m) => m[1].split(/\s+/).filter((w) => /\p{L}{2,}/u.test(w)));
  // Working with its units is not a sentence: three lines of "8.0 g H₂ ÷ 2.0 g/mol = 4.0 mol H₂" were refused,
  // and the tutor's "your working" never went up (chemistry, embed-1794512595935).
  const relations = (latex.match(/=|\\(?:to|rightarrow|approx|times|div|cdot)\b|[+÷×]/g) ?? []).length;
  if (words.length > 6 + relations * 3) return 'that is a sentence, not an equation: put the words in a note (annotate, with the mathematics between dollar signs) and keep show_equation for the mathematics alone';
  const longest = Math.max(...latex.split(/\\\\/).map((line) => line.replace(/\\[a-zA-Z]+|[{}\s&]/g, '').length));
  if (longest > 70) return 'too wide for one line of the board: break it into steps, one per line, in an aligned environment';
  return null;
}

const norm = (s: string) => s.replace(/\s+/g, '').toLowerCase();

/** What an item shows, without its label or title, with LaTeX spacing and delimiters ignored. */
function boardCore(args: Record<string, unknown>): string {
  const problem = (args.problem ?? {}) as Record<string, unknown>;
  // A sentence card is its sentence: with no core, every card of a language lesson was the same "(no text)" item.
  const body = text(args.latex) || text(args.text) || text(problem.statement) || text(args.statement) || text(args.sentence);
  const bare = body.replace(/\\[,;!: ]|\\(?:left|right|displaystyle|,)|[$]/g, '');
  // In mathematics a capital and a small letter are different things: X^A X^a, written after X^a X^a, was taken
  // for a repeat and the board flashed the colour-blind genotype while the tutor confirmed the carrier's
  // (biology, embed-1794520770137).
  return text(args.latex) ? bare.replace(/\s+/g, '') : norm(bare);
}

const FIGURE_FORMS = new Set(['show_cycle_diagram', 'show_concept_map', 'show_map', 'show_table', 'show_timeline', 'show_graphic_organizer', 'show_function_graph', 'show_free_body_diagram', 'show_number_line']);
/** Apply a board tool call to the record. Mutates `board`. */
export function applyToModelBoard(board: V2Board, id: string, name: string, args: Record<string, unknown>): V2BoardOutcome {
  if (name === 'new_page') {
    // The page just opened, asked for again (a follow-up reply repeated its heading): stay on it.
    const here = board.pages[board.current];
    if (here && norm(here.title) === norm(text(args.title)) && here.items.length < 3) return { painted: false, detail: `already on the page "${here.title}"` };
    board.pages.push({ title: text(args.title) || `Page ${board.pages.length + 1}`, items: [] });
    board.current = board.pages.length - 1; delete board.look;
    return { painted: true, detail: `new page ${board.current + 1} "${board.pages[board.current].title}"` };
  }
  if (name === 'go_to_page') {
    const want = typeof args.pageIndex === 'number' ? args.pageIndex : board.pages.findIndex((p) => norm(p.title) === norm(text(args.title) || text(args.pageTitle)));
    if (want < 0 || want >= board.pages.length) return { painted: false, detail: 'no such page' };
    board.current = want;
    if (want < board.pages.length - 1) board.look = true; else delete board.look;
    // Turned back for a look, the work in progress is still on the last page. The tutor is told so: asked one
    // question about an earlier problem, it then wrote the rest of the current problem's working on that
    // earlier page (Crimsora, portal-21fa1dea, and an AP Lang session before it).
    const last = board.pages.length - 1;
    return { painted: true, detail: `now on page ${want + 1} "${board.pages[want].title}"${want < last ? `. The work in progress stays on page ${last + 1} "${board.pages[last].title}": what you write in this reply goes on the page in view; from your next reply on, what you write goes back on page ${last + 1}, and the board turns to it` : ''}` };
  }
  if (board.current < 0) { board.pages.push({ title: 'Page 1', items: [] }); board.current = 0; }
  if (name === 'highlight') return { painted: true, detail: 'highlighted' };
  const summary = summariseBoardCall(name, args);
  // The same content under another label, or as part of something already up, is the same item: the board
  // showed one line twice, once bare and once titled "final" (embed-1794345628228).
  const core = boardCore(args) || norm(summary);
  // Task 7g fix round 1 (I2, CARD_EVERY_SENTENCE): a sentence card is its own form: the learner's sentence is carded even when
  // the same words stand in a note or an example on the page ("I work with international clients." in the "Your job" page's
  // example note was refused as up already, mic test 2 flag 3). Only another sentence card of it is a repeat.
  const sentenceOwnForm = name === 'show_sentence' && TUTOR_V2_CARD_EVERY_SENTENCE;
  // A graph with sliders is the student's to move (graph-explore.ts): written again on its page with another
  // value put in, it would do their move for them. The one on the page stands, and the board points at it.
  if (name === 'show_function_graph' && board.current >= 0) {
    const fnsOf = (x: unknown) => JSON.stringify(((x as { explore?: { functions?: string[] } } | undefined)?.explore?.functions ?? []).map((f) => f.replace(/\s+/g, '')));
    const mine = fnsOf(args);
    const up = mine !== '[]' ? board.pages[board.current].items.find((it) => it.tool === 'show_function_graph' && fnsOf(it.args) === mine) : undefined;
    if (up) return { painted: false, detail: 'this graph with its sliders is already on the page, and the student moves it: ask them to drag the slider to the value you mean and to tell you what happened', pointAt: up.id };
  }
  for (let p = 0; p < board.pages.length; p++) {
    // The same thing in another form is not a repeat: a cycle drawn from stages already listed as steps was
    // refused, and the tutor said "here is the loop" over nothing (browser run, 2026-11-11).
    const items = board.pages[p].items;
    let at = items.findIndex((it) => { if (FIGURE_FORMS.has(name) && it.tool !== name) return false; if (sentenceOwnForm && it.tool !== 'show_sentence') return false; const exact = name === 'show_equation' && it.tool === 'show_equation'; const have = exact ? it.core ?? norm(it.summary) : (it.core ?? norm(it.summary)).toLowerCase(); const mine = exact ? core : core.toLowerCase(); return have === mine || (mine.length >= 12 && have.includes(mine)) || (have.length >= 24 && mine.includes(have) && mine.length < have.length * 1.15); });
    // The same card in slightly other words is the same card: a problem went up twice on one page with "a
    // president" changed to "the President", and a three-line note again with its last line left as a question
    // mark (AP US Government, portal-84f8660d).
    if (at < 0 && p === board.current && (name === 'show_problem' || name === 'annotate')) at = items.findIndex((it) => it.tool === name && nearlySame(name, it.summary, summary));
    if (at < 0) continue;
    // A problem the student is sent back to must be where they can see it. One set many items ago, or on
    // another page, is put up again: "try the problem already on your board" pointed at a card twenty items
    // up the page (AP Calc BC, embed-1794446765164). The old copy leaves the record; the new one is the card.
    if (name === 'show_problem' && items[at].tool === 'show_problem' && p !== board.current) { items.splice(at, 1); break; }
    // Anything else that stands on another page is written again on this one: asked "can you write the formula
    // again?", the tutor said "here it is again" and the board refused it as already up, two pages back
    // (AP Calc BC, embed-1794511321049).
    if (p !== board.current) continue;
    // On the page in view, writing a thing again points at it: the board scrolls back to it.
    return { painted: false, detail: `already on the board (page ${p + 1})`, ...(p === board.current ? { pointAt: items[at].id } : {}) };
  }
  // A problem set on a page the tutor turned back to makes that page the one being worked on: the look is over.
  // Taken back to the one-variable page for one more problem, the student worked it there and the board jumped to
  // the last page to write their working (Digital SAT, portal-b0efc3c2).
  if (name === 'show_problem') delete board.look;
  // A movable graph is recorded by its letters: recorded as its starting curve, "(1)(x - (0))^2 + (0)", its zeros were
  // read back as the sliders' present values (portal-5dbd3034 flag 2).
  const ex = name === 'show_function_graph' ? (args.explore as { functions?: string[]; params?: Array<{ name: string }> } | undefined) : undefined;
  const record = ex?.functions?.length && ex.params?.length ? `${ex.functions.map((x) => `y = ${x}`).join('; ')}, drawn with sliders for ${ex.params.map((q) => q.name).join(', ')} that the student moves (their present values come with each turn)` : summary;
  board.pages[board.current].items.push({ id, tool: name, summary: record, core, ...(name === 'show_function_graph' ? { args: { functions: args.functions, inequalities: args.inequalities, points: args.points, segments: args.segments, xRange: args.xRange, yRange: args.yRange, title: args.title, ...(args.explore ? { explore: args.explore } : {}) } } : {}) });
  return { painted: true, detail: `painted on page ${board.current + 1}` };
}

function nearlySame(name: string, have: string, mine: string): boolean {
  if (name === 'annotate') {
    const lines = (x: string) => x.split('\n').map((l) => norm(l)).filter((l) => l.length >= 12);
    const a = lines(have); const b = lines(mine);
    if (a.length < 2 || b.length < 2) return false;
    const same = b.filter((l) => a.includes(l)).length;
    return same >= 2 && same / b.length >= 0.6;
  }
  const pairs = (x: string) => { const t = x.toLowerCase().match(/[a-z]+|\d+(?:\.\d+)?/g) ?? []; return new Set(t.slice(0, -1).map((w, i) => `${w} ${t[i + 1]}`)); };
  const a = pairs(have); const b = pairs(mine);
  if (a.size < 8 || b.size < 8) return false;
  const both = [...b].filter((x) => a.has(x)).length;
  if (both / Math.max(a.size, b.size) < 0.85) return false;
  // The words the two differ in decide it. A card reworded differs in its small words ("a president", "the
  // President"); a new problem of the same shape differs in a word that carries the task, or in a number. "A
  // pigment that absorbs only yellow light" stood on the board through three later problems (blue, green,
  // orange), each refused as already up, while the tutor asked about the new one (embed-1795607331967).
  const words = (x: string) => new Set(x.toLowerCase().match(/[a-z]+|\d+(?:\.\d+)?/g) ?? []);
  const wa = words(have); const wb = words(mine);
  const differ = [...wa].filter((w) => !wb.has(w)).concat([...wb].filter((w) => !wa.has(w)));
  return differ.every((w) => SMALL_WORDS.has(w));
}

/** Words a rewording changes without changing the task. */
const SMALL_WORDS = new Set('a an the this that these those of in on at to for from by with as and or but so then than it its is are was were be been being do does did has have had will would can could should may might must shall your you their his her our my which who whom what when where why how if there here s t'.split(' '));

/** The board, for the facts block: the current page in full, earlier pages by title and item count. */
export function renderBoard(board: V2Board): string {
  if (!board.pages.length) return 'empty';
  return board.pages.map((p, i) => {
    const last = board.pages.length - 1;
    const turnedBack = board.current < last && !!board.look;
    const head = `page ${i + 1} "${p.title}"${i === board.current ? (turnedBack ? ' (in view: turned back to for a look)' : ' (in view)') : turnedBack && i === last ? ' (the work in progress: what you write next goes here, and the board turns back to it; to write on the page in view instead, begin with that page\'s page block)' : ''}`;
    if (i !== board.current && i !== board.current - 1 && !(turnedBack && i === last)) return `${head}: ${p.items.length} item(s)`;
    return `${head}: ${p.items.length ? p.items.map((it) => `${it.tool.replace(/^show_|^tutor_/, '')} "${it.summary}"`).join('; ') : 'blank'}`;
  }).join('\n  ');
}
