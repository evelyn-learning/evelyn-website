"use client";

// The demo-tracking wrapper itself is shared cross-app and lives in
// packages/core. Marketing adds one thing on top: on the product page of a
// tool outside the six featured ones, the live demo is replaced by a
// "Request access" card (see config/featuredProducts.ts). Client showcase
// pages reuse the same demos and are never affected.
import type { ComponentProps } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { DemoTracker as CoreDemoTracker, useDemoTracker } from "@core/components/demos/DemoTracker";
import { useTrackInteraction } from "@core/components/demos/DemoTrackingContext";
import { showsRequestAccess } from "@/config/featuredProducts";

export { useDemoTracker };

function RequestAccessCard({ productId, productTitle }: { productId: string; productTitle: string }) {
  const trackInteraction = useTrackInteraction();
  return (
    <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm md:p-12">
      <h3 className="text-2xl font-bold text-slate-900">See {productTitle} with your own material</h3>
      <p className="mx-auto mt-3 max-w-xl text-slate-600">
        This tool is set up for each school or organisation. Tell us a little about yours and we
        will arrange a walkthrough and trial access.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Link
          href={`/contact?product=${encodeURIComponent(productId)}&demo=true`}
          onClick={() => trackInteraction("click", "request_access")}
          className="rounded-xl bg-primary-600 px-6 py-3 font-semibold text-white transition hover:bg-primary-700"
        >
          Request access for your school
        </Link>
        <Link
          href="/products"
          className="rounded-xl border border-slate-300 px-6 py-3 font-semibold text-slate-700 transition hover:bg-slate-50"
        >
          Try our live demos
        </Link>
      </div>
    </div>
  );
}

export function DemoTracker(props: ComponentProps<typeof CoreDemoTracker>) {
  const pathname = usePathname();
  if (showsRequestAccess(props.productId, pathname)) {
    return (
      <CoreDemoTracker {...props} gate={false}>
        <RequestAccessCard productId={props.productId} productTitle={props.productTitle} />
      </CoreDemoTracker>
    );
  }
  return <CoreDemoTracker {...props} />;
}
