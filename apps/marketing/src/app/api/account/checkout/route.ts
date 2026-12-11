import { NextRequest, NextResponse } from 'next/server';
import { schoolContextFromRequest } from '@/lib/schools/session';
import { startPackCheckout } from '@/lib/schools/personal';

// Start the purchase of one pack for the signed-in personal account.
export async function POST(req: NextRequest) {
  const ctx = await schoolContextFromRequest(req).catch(() => null);
  if (!ctx) return NextResponse.json({ error: 'Please sign in first.' }, { status: 401 });
  if (ctx.school.plan !== 'personal') return NextResponse.json({ error: 'Packs are for personal accounts.' }, { status: 403 });
  // The payment page returns to the host the workspace lives on.
  const host = req.headers.get('host') || 'evelynlearning.com';
  const proto = req.headers.get('x-forwarded-proto') || (host.startsWith('localhost') || host.startsWith('127.') ? 'http' : 'https');
  try {
    const url = await startPackCheckout({ accountId: String(ctx.school._id), email: ctx.member.email, origin: `${proto}://${host}` });
    if (!url) return NextResponse.json({ error: 'Payment is not available right now. Please try again later.' }, { status: 503 });
    return NextResponse.json({ url });
  } catch (err) {
    console.error('[personal] checkout failed:', (err as Error)?.message);
    return NextResponse.json({ error: 'Payment is not available right now. Please try again later.' }, { status: 502 });
  }
}
