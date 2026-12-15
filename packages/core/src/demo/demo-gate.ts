// Free-use gate for the product demos (Praveen 2026-12-08): an anonymous
// visitor gets a few uses of a tool per day on a device, then a short form
// (role, institution, email) before more. Individuals are demo-only; the
// form's job is to tell us who they are and to turn institutions into leads.
// Pure functions only — the React side lives in components/demos/DemoGate.tsx.
// This is a lead gate, not a security control: the count lives in the
// browser. The cost ceiling stays the per-IP daily limit on the API routes.

export const DEMO_GATE_FREE_USES = 3;
/** Uses per tool per day once the visitor has filled in the form. */
export const DEMO_GATE_UNLOCKED_USES = 15;
export const DEMO_GATE_STORAGE_KEY = "evelyn_demo_gate_v1";

/**
 * Tools an individual pays for (Praveen 2026-12-11): one free use on a
 * device, ever, then the visitor is sent to a personal account (a paid pack)
 * or, for a school, to the pilot request. No form unlocks more.
 */
export const DEMO_GATE_PAID_TOOLS: readonly string[] = ["plagiarism-detection", "essay-ai"];
export const DEMO_GATE_PAID_FREE_USES = 1;
export function isPaidTool(productId: string): boolean {
  return DEMO_GATE_PAID_TOOLS.includes(productId);
}

export const DEMO_GATE_ROLES = [
  "teacher", "librarian", "school_admin", "tutoring_business", "developer", "student", "parent", "other",
] as const;
export type DemoGateRole = (typeof DEMO_GATE_ROLES)[number];

export const DEMO_GATE_ROLE_LABELS: Record<DemoGateRole, string> = {
  teacher: "Teacher or professor",
  librarian: "Librarian or media specialist",
  school_admin: "School or district administrator",
  tutoring_business: "Tutoring or test-prep business",
  developer: "Developer or EdTech company",
  student: "Student",
  parent: "Parent",
  other: "Other",
};

/** Students and parents are not sales leads and are not asked for an email. */
export function roleIsLead(role: DemoGateRole): boolean {
  return role !== "student" && role !== "parent";
}

export interface DemoGateState {
  /** Local calendar day the counts belong to (YYYY-MM-DD). */
  day: string;
  uses: Record<string, number>;
  /** Set once the form is submitted; survives the daily reset. */
  unlocked: boolean;
  /** Uses of the paid tools, never reset. */
  ever?: Record<string, number>;
}

export function localDay(now: Date = new Date()): string {
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${m}-${d}`;
}

export function parseGateState(raw: string | null | undefined, today: string): DemoGateState {
  const fresh: DemoGateState = { day: today, uses: {}, unlocked: false };
  if (!raw) return fresh;
  try {
    const v = JSON.parse(raw) as Partial<DemoGateState>;
    const unlocked = v.unlocked === true;
    const clean = (o: unknown): Record<string, number> => {
      const out: Record<string, number> = {};
      if (!o || typeof o !== "object") return out;
      for (const [k, n] of Object.entries(o as Record<string, unknown>)) {
        if (typeof n === "number" && Number.isFinite(n) && n > 0) out[k] = n;
      }
      return out;
    };
    const ever = clean(v.ever);
    if (v.day !== today || !v.uses || typeof v.uses !== "object") return { ...fresh, unlocked, ever };
    const uses = clean(v.uses);
    // A visitor who used a paid tool earlier today, before `ever` existed, has had the free use.
    for (const k of DEMO_GATE_PAID_TOOLS) if (uses[k] && !(ever[k] >= uses[k])) ever[k] = uses[k];
    return { day: today, uses, unlocked, ever };
  } catch {
    return fresh;
  }
}

/**
 * How much of one "use" a tracked interaction is worth.
 * - A tool result landing (`scan_complete`, `essay_scored`,
 *   `solution_generated`, `proctoring_end`…) is one use. The request event
 *   that precedes it (`analyze_text`, `solve_problem`) is not counted, so one
 *   run is one use and a failed run is free.
 * - In the chat demos four tutor replies make one use.
 * - Clicks, navigation and local mock actions are free.
 */
export function interactionWeight(type: string, content?: string, role?: string): number {
  if (type === "tool_use" && content && /(_complete|_scored|_generated|_end)$/.test(content)) return 1;
  if (type === "message" && role === "tutor") return 0.25;
  return 0;
}

export function usesFor(state: DemoGateState, productId: string): number {
  return state.uses[productId] ?? 0;
}

export function addUse(state: DemoGateState, productId: string, weight: number): DemoGateState {
  if (weight <= 0) return state;
  const next = { ...state, uses: { ...state.uses, [productId]: usesFor(state, productId) + weight } };
  if (!isPaidTool(productId)) return next;
  return { ...next, ever: { ...(state.ever ?? {}), [productId]: (state.ever?.[productId] ?? 0) + weight } };
}

/** `needs_account`: a paid tool's free use is spent — sign up and pay, or ask for a school pilot. */
export type GateStatus = "open" | "needs_form" | "daily_limit" | "needs_account";

export function gateStatus(state: DemoGateState, productId: string): GateStatus {
  if (isPaidTool(productId)) {
    return (state.ever?.[productId] ?? 0) >= DEMO_GATE_PAID_FREE_USES ? "needs_account" : "open";
  }
  const used = usesFor(state, productId);
  if (!state.unlocked) return used >= DEMO_GATE_FREE_USES ? "needs_form" : "open";
  return used >= DEMO_GATE_UNLOCKED_USES ? "daily_limit" : "open";
}

/** Kill switch, default ON (`NEXT_PUBLIC_DEMO_GATE=off` turns the gate off). */
export function demoGateEnabled(): boolean {
  return process.env.NEXT_PUBLIC_DEMO_GATE !== "off";
}
