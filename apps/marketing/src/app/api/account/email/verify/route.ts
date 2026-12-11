import { NextRequest, NextResponse } from 'next/server';
import { checkBurstLimit, getIPFromRequest } from '@core/utils/rate-limit';
import { isEmailAddress, normalizeEmail } from '@/lib/schools/core';
import { checkSignInCode } from '@/lib/schools/personal';
import { resolveSignIn, setSchoolCookie } from '@/lib/schools/session';

// Sign-in by emailed code, step 2: the code proves the address; sign in to
// the account that address has, or make a personal one.
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { email?: unknown; code?: unknown };
  const email = normalizeEmail(typeof body.email === 'string' ? body.email : '');
  const code = typeof body.code === 'string' ? body.code.replace(/\D/g, '') : '';
  if (!isEmailAddress(email) || code.length !== 6) return NextResponse.json({ error: 'Enter the six-digit code from the email.' }, { status: 400 });
  if (!checkBurstLimit(`signin-verify:ip:${getIPFromRequest(req)}`, 30, 60 * 60_000).allowed) {
    return NextResponse.json({ error: 'Too many attempts. Please try again later.' }, { status: 429 });
  }
  try {
    if (!(await checkSignInCode(email, code))) {
      return NextResponse.json({ error: 'That code is not right or has expired. Ask for a new one.' }, { status: 400 });
    }
    const who = await resolveSignIn(email, undefined, null, { personal: true });
    if (who.kind !== 'member') {
      return NextResponse.json({ error: 'This address is waiting for approval on a school account. Ask your school administrator, or use another address.' }, { status: 403 });
    }
    const res = NextResponse.json({ ok: true });
    setSchoolCookie(res, req.headers.get('host'), String(who.member._id), String(who.school._id));
    return res;
  } catch (err) {
    console.error('[personal] code sign-in failed:', err);
    return NextResponse.json({ error: 'Sign-in did not complete. Please try again.' }, { status: 500 });
  }
}
