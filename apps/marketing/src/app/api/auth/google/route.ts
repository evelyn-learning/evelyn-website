import { NextRequest, NextResponse } from 'next/server';
import { getOAuthClient, GOOGLE_SCOPES, GOOGLE_SIGN_IN_SCOPES } from '@/lib/google/oauth-client';
import { encodeOAuthState, parseOAuthDest } from '@/lib/google/oauth-state';

export async function GET(req: NextRequest) {
  // ?dest=schools: sign in to the school workspace, asking Google only for
  // the person's name and email. ?dest=schools-classroom: connect Classroom
  // from inside the workspace (the full read-only scopes). Same Google client
  // and callback URL; the destination travels in the signed state.
  const dest = parseOAuthDest(new URL(req.url).searchParams.get('dest'));
  try {
    const client = getOAuthClient();
    if (dest === 'schools' || dest === 'personal') {
      return NextResponse.redirect(
        client.generateAuthUrl({ access_type: 'online', prompt: 'select_account', scope: GOOGLE_SIGN_IN_SCOPES, state: encodeOAuthState(dest) })
      );
    }
    const url = client.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      scope: GOOGLE_SCOPES,
      state: encodeOAuthState(dest),
      include_granted_scopes: true,
    });
    return NextResponse.redirect(url);
  } catch (err) {
    console.error('[auth.google] OAuth initiation failed:', err);
    return NextResponse.json({ error: 'Google sign-in is not available right now. Please try again later.' }, { status: 500 });
  }
}
