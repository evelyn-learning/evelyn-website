"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  DEMO_GATE_FREE_USES,
  DEMO_GATE_ROLES,
  DEMO_GATE_ROLE_LABELS,
  DEMO_GATE_STORAGE_KEY,
  addUse,
  demoGateEnabled,
  gateStatus,
  localDay,
  parseGateState,
  roleIsLead,
  interactionWeight,
  type DemoGateRole,
  type DemoGateState,
  type GateStatus,
} from "../../demo/demo-gate";

function readState(): DemoGateState {
  const today = localDay();
  try {
    return parseGateState(window.localStorage.getItem(DEMO_GATE_STORAGE_KEY), today);
  } catch {
    return parseGateState(null, today); // storage blocked: the gate never fires
  }
}

function writeState(state: DemoGateState) {
  try {
    window.localStorage.setItem(DEMO_GATE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* storage blocked */
  }
}

export interface DemoGate {
  status: GateStatus;
  formOpen: boolean;
  openForm: () => void;
  closeForm: () => void;
  recordUse: (type: string, content?: string, role?: string) => void;
  unlock: () => void;
  /** Capture-phase handlers for the demo wrapper: once the free uses are
   *  spent, the last result stays readable but any further click, key or
   *  paste inside the demo opens the form instead of reaching the demo. */
  blockerProps: {
    onClickCapture?: (e: React.SyntheticEvent) => void;
    onKeyDownCapture?: (e: React.SyntheticEvent) => void;
    onPasteCapture?: (e: React.SyntheticEvent) => void;
    onDropCapture?: (e: React.SyntheticEvent) => void;
    onSubmitCapture?: (e: React.SyntheticEvent) => void;
  };
}

export function useDemoGate(productId: string, active: boolean): DemoGate {
  const enabled = active && demoGateEnabled();
  const [status, setStatus] = useState<GateStatus>("open");
  const [formOpen, setFormOpen] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setStatus("open");
      return;
    }
    setStatus(gateStatus(readState(), productId));
  }, [enabled, productId]);

  const recordUse = useCallback(
    (type: string, content?: string, role?: string) => {
      if (!enabled) return;
      const weight = interactionWeight(type, content, role);
      if (weight <= 0) return;
      const next = addUse(readState(), productId, weight);
      writeState(next);
      setStatus(gateStatus(next, productId));
    },
    [enabled, productId]
  );

  const unlock = useCallback(() => {
    const next = { ...readState(), unlocked: true };
    writeState(next);
    setStatus(gateStatus(next, productId));
    setFormOpen(false);
  }, [productId]);

  const openForm = useCallback(() => setFormOpen(true), []);
  const closeForm = useCallback(() => setFormOpen(false), []);

  const blockerProps = useMemo<DemoGate["blockerProps"]>(() => {
    if (status === "open") return {};
    const block = (e: React.SyntheticEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest?.("[data-demo-gate-open]")) return; // the banner itself
      // Tab must keep working so keyboard users are not trapped in the demo.
      if ((e as unknown as React.KeyboardEvent).key === "Tab") return;
      e.preventDefault();
      e.stopPropagation();
      setFormOpen(true);
    };
    return {
      onClickCapture: block,
      onKeyDownCapture: block,
      onPasteCapture: block,
      onDropCapture: block,
      onSubmitCapture: block,
    };
  }, [status]);

  return { status, formOpen, openForm, closeForm, recordUse, unlock, blockerProps };
}

const inputClass =
  "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200";

export function DemoGateOverlay({
  gate,
  productId,
  productTitle,
  onSubmitted,
  onChoice,
}: {
  gate: DemoGate;
  productId: string;
  productTitle: string;
  onSubmitted?: (role: DemoGateRole, institution: string) => void;
  /** Paid tools: which way the visitor went from the sign-up panel. */
  onChoice?: (choice: "account" | "school") => void;
}) {
  const [role, setRole] = useState<DemoGateRole | "">("");
  const [institution, setInstitution] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!gate.formOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") gate.closeForm();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [gate]);

  if (!gate.formOpen || gate.status === "open") return null;

  const contactHref = `/contact?product=${encodeURIComponent(productId)}`;
  const wantsEmail = role !== "" && roleIsLead(role);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!role) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/demos/lead", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productId,
          productTitle,
          role,
          institution: institution.trim(),
          name: wantsEmail ? name.trim() : undefined,
          email: wantsEmail ? email.trim() : undefined,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body?.message || "That did not go through. Please check the form and try again.");
        return;
      }
      onSubmitted?.(role, institution.trim());
      gate.unlock();
    } catch {
      setError("That did not go through. Please check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="demo-gate-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) gate.closeForm();
      }}
    >
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
        {gate.status === "needs_account" ? (
          <>
            <h2 id="demo-gate-title" className="text-xl font-bold text-slate-900">
              You have used your free check
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              {productTitle} gives one free check. To keep going, choose what fits you.
            </p>
            <a
              href="/account"
              onClick={() => onChoice?.("account")}
              className="mt-5 block rounded-xl border-2 border-primary-600 p-4 hover:bg-primary-50"
            >
              <span className="block font-semibold text-slate-900">I am checking my own writing</span>
              <span className="mt-1 block text-sm text-slate-600">
                A personal account: 20 checks for $5. One payment, no subscription.
              </span>
              <span className="mt-2 block text-sm font-semibold text-primary-600">Create my account →</span>
            </a>
            <a
              href="/contact?product=school-pilot&demo=true"
              onClick={() => onChoice?.("school")}
              className="mt-3 block rounded-xl border border-slate-300 p-4 hover:bg-slate-50"
            >
              <span className="block font-semibold text-slate-900">I am from a school or organisation</span>
              <span className="mt-1 block text-sm text-slate-600">
                A school account covers every teacher, with a free 30-day pilot.
              </span>
              <span className="mt-2 block text-sm font-semibold text-primary-600">Request a pilot →</span>
            </a>
            <p className="mt-4 text-xs text-slate-500">
              Already have an account?{" "}
              <a href="/account" className="font-medium text-primary-600 hover:underline">
                Sign in
              </a>
              .
            </p>
            <button
              type="button"
              onClick={gate.closeForm}
              className="mt-4 w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Not now
            </button>
          </>
        ) : gate.status === "daily_limit" ? (
          <>
            <h2 id="demo-gate-title" className="text-xl font-bold text-slate-900">
              That is today&apos;s demo limit
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              {productTitle} is built for schools and organisations. Talk to us about access for
              yours, or come back tomorrow for more demo tries.
            </p>
            <div className="mt-6 flex gap-3">
              <a
                href={contactHref}
                className="flex-1 rounded-xl bg-primary-600 px-4 py-2.5 text-center text-sm font-semibold text-white hover:bg-primary-700"
              >
                Talk to us
              </a>
              <button
                type="button"
                onClick={gate.closeForm}
                className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Close
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={submit}>
            <h2 id="demo-gate-title" className="text-xl font-bold text-slate-900">
              Keep using {productTitle}
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              You have used your {DEMO_GATE_FREE_USES} free tries for today. Tell us who you are to
              continue. It takes a few seconds.
            </p>

            <label className="mt-5 block text-sm font-medium text-slate-700" htmlFor="demo-gate-role">
              I am a
            </label>
            <select
              id="demo-gate-role"
              required
              autoFocus
              value={role}
              onChange={(e) => setRole(e.target.value as DemoGateRole)}
              className={`mt-1 ${inputClass}`}
            >
              <option value="" disabled>
                Choose one
              </option>
              {DEMO_GATE_ROLES.map((r) => (
                <option key={r} value={r}>
                  {DEMO_GATE_ROLE_LABELS[r]}
                </option>
              ))}
            </select>

            <label className="mt-4 block text-sm font-medium text-slate-700" htmlFor="demo-gate-inst">
              School or organisation
            </label>
            <input
              id="demo-gate-inst"
              required
              minLength={2}
              maxLength={200}
              value={institution}
              onChange={(e) => setInstitution(e.target.value)}
              className={`mt-1 ${inputClass}`}
            />

            {wantsEmail && (
              <>
                <label className="mt-4 block text-sm font-medium text-slate-700" htmlFor="demo-gate-name">
                  Your name
                </label>
                <input
                  id="demo-gate-name"
                  required
                  minLength={2}
                  maxLength={200}
                  autoComplete="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className={`mt-1 ${inputClass}`}
                />
                <label className="mt-4 block text-sm font-medium text-slate-700" htmlFor="demo-gate-email">
                  Work email
                </label>
                <input
                  id="demo-gate-email"
                  type="email"
                  required
                  maxLength={200}
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={`mt-1 ${inputClass}`}
                />
              </>
            )}

            {error && <p className="mt-3 text-sm text-red-600">{error}</p>}

            <div className="mt-6 flex gap-3">
              <button
                type="submit"
                disabled={busy}
                className="flex-1 rounded-xl bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-60"
              >
                {busy ? "Sending…" : "Continue"}
              </button>
              <button
                type="button"
                onClick={gate.closeForm}
                className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Not now
              </button>
            </div>
            <p className="mt-4 text-xs text-slate-500">
              Looking for access for a whole school?{" "}
              <a href={contactHref} className="font-medium text-primary-600 hover:underline">
                Talk to us
              </a>
              .
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
