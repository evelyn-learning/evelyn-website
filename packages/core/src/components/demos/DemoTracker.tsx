"use client";

import { useEffect, useRef, useCallback } from "react";
import { useDemoTracking, type InteractionType } from "../../hooks/useDemoTracking";
import { DemoTrackingProvider } from "./DemoTrackingContext";
import { DemoGateOverlay, useDemoGate } from "./DemoGate";

interface DemoTrackerProps {
  productId: string;
  productTitle: string;
  children: React.ReactNode;
  /** Input mode the wrapped demo uses. Omit for callers that don't distinguish
   *  a mode (no mode metadata is sent, and no mode tag is shown). */
  mode?: 'voice' | 'text';
  /** Free-use gate (3 uses per tool per day, then a short form; the paid
   *  tools give one free use, then the sign-up panel). On by
   *  default; pass false for demos with their own sign-up step (Voice Tutor). */
  gate?: boolean;
}

/**
 * Wrapper component that tracks demo interactions automatically.
 *
 * - Tracks "view" when the demo enters the viewport
 * - Tracks "try" on first interaction (click/input) within the demo
 * - Can be extended to track "complete" via callback
 *
 * Usage:
 * ```tsx
 * <DemoTracker productId="essay-ai" productTitle="AI Essay Scoring">
 *   <EssayScoringDemo />
 * </DemoTracker>
 * ```
 */
export function DemoTracker({ productId, productTitle, children, mode, gate = true }: DemoTrackerProps) {
  const { trackView, trackTry, trackInteraction, isAdmin } = useDemoTracking({ productId, productTitle });
  const demoGate = useDemoGate(productId, gate && !isAdmin);
  const { recordUse } = demoGate;

  // Every tracked interaction also feeds the free-use count.
  const trackAndCount = useCallback(
    (type: InteractionType, content?: string, metadata?: Record<string, unknown>, role?: "student" | "tutor") => {
      trackInteraction(type, content, metadata, role);
      recordUse(type, content, role);
    },
    [trackInteraction, recordUse]
  );
  // How often the sign-up panel of a paid tool is seen (once per page load).
  const paywallSeen = useRef(false);
  useEffect(() => {
    if (demoGate.formOpen && demoGate.status === "needs_account" && !paywallSeen.current) {
      paywallSeen.current = true;
      trackInteraction("click", "demo_paywall_shown");
    }
  }, [demoGate.formOpen, demoGate.status, trackInteraction]);
  const containerRef = useRef<HTMLDivElement>(null);
  const hasTrackedView = useRef(false);
  const hasTrackedTry = useRef(false);

  // Track view when demo enters viewport
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting && !hasTrackedView.current) {
            hasTrackedView.current = true;
            trackView();
          }
        });
      },
      { threshold: 0.3 } // Trigger when 30% visible
    );

    if (containerRef.current) {
      observer.observe(containerRef.current);
    }

    return () => observer.disconnect();
  }, [trackView]);

  // Track first interaction (try)
  const handleInteraction = useCallback(() => {
    if (!hasTrackedTry.current) {
      hasTrackedTry.current = true;
      trackTry(mode ? { mode } : undefined);
    }
  }, [trackTry, mode]);

  return (
    <DemoTrackingProvider trackInteraction={trackAndCount}>
      <div
        ref={containerRef}
        onClick={handleInteraction}
        onKeyDown={handleInteraction}
        onFocus={handleInteraction}
        {...demoGate.blockerProps}
      >
        {demoGate.status !== "open" && (
          <button
            type="button"
            data-demo-gate-open
            onClick={demoGate.openForm}
            className="mb-4 w-full rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-left text-sm text-amber-900 hover:bg-amber-100"
          >
            {demoGate.status === "needs_account"
              ? "You have used your free check. Get a personal account (20 checks for $5) or request a school pilot to keep going →"
              : demoGate.status === "needs_form"
              ? "You have used your free tries of this demo for today. Tell us a little about yourself to keep going →"
              : "You have reached today's demo limit for this tool. Talk to us about access for your school or organisation →"}
          </button>
        )}
        {children}
      </div>
      <DemoGateOverlay
        gate={demoGate}
        productId={productId}
        productTitle={productTitle}
        onSubmitted={(role, institution) =>
          trackInteraction("click", "demo_gate_form_submitted", { role, institution })
        }
        onChoice={(choice) => trackInteraction("click", `demo_paywall_${choice}`)}
      />
    </DemoTrackingProvider>
  );
}

/**
 * Hook version for more control over tracking in custom demo components
 */
export function useDemoTracker(productId: string, productTitle: string) {
  const { trackView, trackTry, trackComplete, trackInteraction } = useDemoTracking({ productId, productTitle });
  const hasTrackedView = useRef(false);
  const hasTrackedTry = useRef(false);
  const hasTrackedComplete = useRef(false);

  const onView = useCallback(() => {
    if (!hasTrackedView.current) {
      hasTrackedView.current = true;
      trackView();
    }
  }, [trackView]);

  const onTry = useCallback(() => {
    if (!hasTrackedTry.current) {
      hasTrackedTry.current = true;
      trackTry();
    }
  }, [trackTry]);

  const onComplete = useCallback((metadata?: Record<string, unknown>) => {
    if (!hasTrackedComplete.current) {
      hasTrackedComplete.current = true;
      trackComplete(metadata);
    }
  }, [trackComplete]);

  return { onView, onTry, onComplete, trackInteraction };
}
