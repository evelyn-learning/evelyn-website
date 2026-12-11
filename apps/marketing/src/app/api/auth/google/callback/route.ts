import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
import { getOAuthClient } from '@/lib/google/oauth-client';
import { encryptToken } from '@/lib/crypto/token-encryption';
import { verifyOAuthState } from '@/lib/google/oauth-state';
import { connectDB } from '@core/db';
import { Teacher } from '@core/models/Teacher';
import { resolveSignIn, setSchoolCookie } from '@/lib/schools/session';
import { emailDomain, normalizeEmail } from '@/lib/schools/core';
import { School, SchoolMember } from '@/models/School';

const SHOWCASE_PATH = '/showcase/plagiarism-detection';

function appBaseUrl(req: NextRequest): string {
  const callback = process.env.GOOGLE_CLASSROOM_CALLBACK_URL || '';
  try {
    const u = new URL(callback);
    return `${u.protocol}//${u.host}`;
  } catch {
    return new URL(req.url).origin;
  }
}

function errorRedirect(base: string, code: string, path: string = SHOWCASE_PATH) {
  const url = new URL(path, base);
  url.searchParams.set('google_error', code);
  return NextResponse.redirect(url);
}

export async function GET(req: NextRequest) {
  const base = appBaseUrl(req);
  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const error = url.searchParams.get('error');

  const stateCheck = verifyOAuthState(state);
  // The destination is only trusted from a valid signed state.
  const toSchools = stateCheck.ok && stateCheck.dest !== 'showcase';
  // Plain sign-in (name and email only): no Classroom tokens come back.
  // A personal account: anyone may sign in, and the account is made at the first sign-in.
  const personal = stateCheck.ok && stateCheck.dest === 'personal';
  const signInOnly = stateCheck.ok && (stateCheck.dest === 'schools' || personal);
  const errorPath = personal ? '/account' : toSchools ? '/schools' : SHOWCASE_PATH;

  if (error) return errorRedirect(base, error, errorPath);
  if (!code) return errorRedirect(base, 'missing_code', errorPath);
  if (!stateCheck.ok) {
    return errorRedirect(base, `state_${stateCheck.reason}`);
  }

  try {
    const client = getOAuthClient();
    const { tokens } = await client.getToken(code);

    if (!tokens.access_token || (!signInOnly && !tokens.refresh_token)) {
      return errorRedirect(base, 'missing_tokens', errorPath);
    }

    client.setCredentials(tokens);
    const oauth2 = google.oauth2({ version: 'v2', auth: client });
    const profile = await oauth2.userinfo.get();
    const email = profile.data.email?.toLowerCase();
    if (!email) return errorRedirect(base, 'missing_email', errorPath);

    await connectDB();

    // School workspace: an account that belongs to no school is turned away
    // before anything about it (Google tokens included) is stored.
    if (toSchools && !personal) {
      const known =
        (await SchoolMember.exists({ email: normalizeEmail(email) })) ||
        (await School.exists({ domains: emailDomain(email) }));
      if (!known) return errorRedirect(base, 'no_school', '/schools');
    }

    if (signInOnly) {
      // The Teacher row is this person's id for saved results; an existing
      // Classroom connection on it is left as it is.
      const person = await Teacher.findOneAndUpdate(
        { email },
        { $set: { email, ...(profile.data.name ? { name: profile.data.name } : {}) } },
        { upsert: true, new: true }
      );
      const who = await resolveSignIn(email, profile.data.name || undefined, String(person._id), { personal });
      if (who.kind === 'no_school') return errorRedirect(base, 'no_school', errorPath);
      if (who.kind === 'pending') return errorRedirect(base, 'pending', errorPath);
      const res = NextResponse.redirect(new URL('/schools/app', base));
      setSchoolCookie(res, new URL(base).host, String(who.member._id), String(who.school._id));
      return res;
    }

    const expiry = new Date(tokens.expiry_date || Date.now() + 3500 * 1000);

    const teacher = await Teacher.findOneAndUpdate(
      { email },
      {
        $set: {
          email,
          name: profile.data.name || undefined,
          googleAuth: {
            accessToken: encryptToken(tokens.access_token),
            refreshToken: encryptToken(tokens.refresh_token!),
            tokenExpiry: expiry,
            connectedEmail: email,
            connectedAt: new Date(),
          },
        },
      },
      { upsert: true, new: true }
    );

    if (toSchools) {
      const who = await resolveSignIn(email, profile.data.name || undefined, String(teacher._id));
      if (who.kind === 'no_school') return errorRedirect(base, 'no_school', '/schools');
      if (who.kind === 'pending') return errorRedirect(base, 'pending', '/schools');
      const dest = new URL('/schools/app', base);
      // The tools read the Google connection from these, as on the showcase page.
      dest.searchParams.set('google_connected', 'true');
      dest.searchParams.set('teacher_id', String(teacher._id));
      dest.searchParams.set('teacher_email', email);
      const res = NextResponse.redirect(dest);
      setSchoolCookie(res, new URL(base).host, String(who.member._id), String(who.school._id));
      return res;
    }

    const redirectUrl = new URL(SHOWCASE_PATH, base);
    redirectUrl.searchParams.set('google_connected', 'true');
    redirectUrl.searchParams.set('teacher_id', String(teacher._id));
    redirectUrl.searchParams.set('teacher_email', email);

    return NextResponse.redirect(redirectUrl);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'callback_failed';
    console.error('Google OAuth callback error:', msg);
    return errorRedirect(base, 'callback_failed', errorPath);
  }
}
