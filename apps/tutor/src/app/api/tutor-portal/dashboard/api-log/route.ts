/** GET /api/tutor-portal/dashboard/api-log: the partner's last calls to the partner API, newest first (kept two weeks). */
import { NextResponse, type NextRequest } from 'next/server';
import { listApiLog } from '@/lib/tutor/partner-dashboard/api-log';
import { listLinkRejects } from '@/lib/tutor/portal/link-reject';
import { json, requireAccount } from '@/lib/tutor/partner-dashboard/http';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const a = await requireAccount(req);
  if (a instanceof NextResponse) return a;
  // The partner's own rejected session links of the last 14 days, by reason: counts only. A failure here
  // leaves the list empty; it never takes the API log with it.
  const [rows, linkRejects] = await Promise.all([
    listApiLog(a.account.partnerId, 150),
    listLinkRejects(a.account.partnerId).catch(() => []),
  ]);
  return json({ rows, linkRejects });
}
