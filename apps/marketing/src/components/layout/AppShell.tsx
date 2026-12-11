'use client';

import { usePathname, useSelectedLayoutSegment } from 'next/navigation';
import { Header } from './Header';
import { Footer } from './Footer';
import { ChatWidgetWrapper } from '@/components/chat';
import { FOOTER_DEVELOPER_LINKS, FOOTER_SCHOOL_LINKS, HEADER_DEVELOPER_GROUP } from '@/lib/portal-links';

// 2026-11-24: www had no path to the developer portal. The shared Header and
// Footer take these as props so the other app that renders them is unchanged.

interface AppShellProps {
  children: React.ReactNode;
}

/**
 * AppShell conditionally wraps pages with the Evelyn Learning header/footer.
 * Showcase pages (under /showcase/) get their own branding and layout, so they
 * don't need the Evelyn wrapper — they are the only exception.
 *
 * The tutor surfaces (/tutor, /tutor-portal/*) belong to apps/tutor, not to
 * this app; nginx proxies them to :3007, so they never reach this component
 * and need no special case here.
 */
export function AppShell({ children }: AppShellProps) {
  const pathname = usePathname();
  // Keystone (Castle Rock review site) brings its own chrome. Checked by route
  // segment, not pathname: on keystone.evelynlearning.com the browser path has
  // no /keystone prefix (src/proxy.ts rewrites it).
  const segment = useSelectedLayoutSegment();
  if (segment === 'keystone') {
    return <>{children}</>;
  }

  // Showcase pages bring their own header, footer and chat widget.
  if (pathname?.startsWith('/showcase/')) {
    return <>{children}</>;
  }

  // The school workspace is an app, not a marketing page: own header.
  if (pathname?.startsWith('/schools/app')) {
    return <>{children}</>;
  }

  // Every other Evelyn Learning page gets the full wrapper.
  return (
    <>
      <Header navGroup={HEADER_DEVELOPER_GROUP} signInHref="/account" />
      <main className="flex-grow">{children}</main>
      <Footer developerLinks={FOOTER_DEVELOPER_LINKS} schoolLinks={FOOTER_SCHOOL_LINKS} />
      <ChatWidgetWrapper />
    </>
  );
}
