import { NextRequest, NextResponse } from 'next/server';
import { getOAuthClient, GOOGLE_SCOPES } from '@/lib/google/oauth-client';
import { encodeOAuthState } from '@/lib/google/oauth-state';

export async function GET(req: NextRequest) {
  // ?dest=schools: sign in to the school workspace (same Google client and
  // callback URL; the destination travels in the signed state).
  const dest = new URL(req.url).searchParams.get('dest') === 'schools' ? 'schools' : 'showcase';
  try {
    const client = getOAuthClient();
    const url = client.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      scope: GOOGLE_SCOPES,
      state: encodeOAuthState(dest),
      include_granted_scopes: true,
    });
    return NextResponse.redirect(url);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'OAuth initiation failed';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
