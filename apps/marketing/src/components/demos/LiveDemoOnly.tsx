// For the product pages (/products/<id>) only. On the page of a tool outside
// the six featured ones the live demo is replaced by a "Request access" card
// (see components/demos/DemoTracker.tsx), so the wording around the demo —
// the "Live Demo / Try It Now" intro and the hero button — has to follow.
import type { ReactNode } from "react";
import { isFeaturedProduct, quietToolsRequestAccess } from "@/config/featuredProducts";

function live(productId: string): boolean {
  return isFeaturedProduct(productId) || !quietToolsRequestAccess();
}

/** The intro above a live demo; hidden when the demo is by request. */
export function LiveDemoOnly({ productId, children }: { productId: string; children: ReactNode }) {
  return live(productId) ? <>{children}</> : null;
}

/** Label of the hero button that scrolls to the demo section. */
export function DemoCtaLabel({ productId }: { productId: string }) {
  return <>{live(productId) ? "Try Live Demo" : "Request Access"}</>;
}
