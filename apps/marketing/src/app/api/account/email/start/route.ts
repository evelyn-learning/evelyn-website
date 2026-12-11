import { NextRequest, NextResponse } from 'next/server';
import { checkBurstLimit, getIPFromRequest } from '@core/utils/rate-limit';
import { isEmailAddress, normalizeEmail } from '@/lib/schools/core';
import { sendSignInCode } from '@/lib/schools/personal';

// Sign-in by emailed code, step 1: send the code.
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { email?: unknown };
  const email = normalizeEmail(typeof body.email === 'string' ? body.email : '');
  if (!isEmailAddress(email)) return NextResponse.json({ error: 'Please enter a valid email address.' }, { status: 400 });
  // Each code is an email we send: a few per address and per connection.
  const ip = getIPFromRequest(req);
  if (!checkBurstLimit(`signin-code:email:${email}`, 3, 15 * 60_000).allowed || !checkBurstLimit(`signin-code:ip:${ip}`, 10, 60 * 60_000).allowed) {
    return NextResponse.json({ error: 'Too many codes requested. Please wait a few minutes and try again.' }, { status: 429 });
  }
  try {
    const sent = await sendSignInCode(email);
    if (!sent) return NextResponse.json({ error: 'We could not send the email. Please try again.' }, { status: 502 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[personal] code send failed:', err);
    return NextResponse.json({ error: 'We could not send the email. Please try again.' }, { status: 500 });
  }
}
