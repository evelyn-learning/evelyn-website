// The six tools visitors actually use (30-day demo data, Praveen 2026-12-08).
// They keep a live demo and lead the Products menu (packages/core Header
// lists the same six) and the /products page. Every other tool keeps its
// page, but shows "Request access" in place of the live demo.
export const FEATURED_PRODUCT_IDS = [
  'plagiarism-detection',
  'voice-tutor',
  'virtual-labs',
  'academy',
  'essay-ai',
  'math-solver',
] as const;

export function isFeaturedProduct(productId: string): boolean {
  return (FEATURED_PRODUCT_IDS as readonly string[]).includes(productId);
}

/** Kill switch, default ON: `NEXT_PUBLIC_QUIET_TOOLS_REQUEST_ACCESS=off`
 *  puts the live demos back on every product page. */
export function quietToolsRequestAccess(): boolean {
  return process.env.NEXT_PUBLIC_QUIET_TOOLS_REQUEST_ACCESS !== 'off';
}

/** A product page (not a client showcase) of a tool outside the six. */
export function showsRequestAccess(productId: string, pathname: string | null): boolean {
  return (
    quietToolsRequestAccess() &&
    !!pathname &&
    pathname.startsWith('/products/') &&
    !isFeaturedProduct(productId)
  );
}
