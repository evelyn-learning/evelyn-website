import { NextRequest, NextResponse } from 'next/server';
import { clearSchoolCookie } from '@/lib/schools/session';

export async function POST(req: NextRequest) {
  const res = NextResponse.json({ ok: true });
  clearSchoolCookie(res, req.headers.get('host'));
  return res;
}
