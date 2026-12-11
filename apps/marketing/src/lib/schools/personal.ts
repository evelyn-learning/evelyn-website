// Personal accounts — buying a pack of checks, and sign-in by emailed code.
// (Praveen 12-11: one free check on the public pages, then an individual
// signs up and pays; 20 checks for $5, no subscription.)
import { connectDB } from '@core/db';
import { sendEmail } from '@/lib/email';
import { PersonalPurchase, School, SignInCode } from '@/models/School';
import {
  PERSONAL_PACK, SIGN_IN_CODE_MAX_ATTEMPTS, SIGN_IN_CODE_MINUTES, checksBoughtBy, newSignInCode, normalizeEmail,
  sameHash, signInCodeHash, type StripeSessionLike,
} from './core';

function secret(): string {
  const s = process.env.TOKEN_ENCRYPTION_KEY || process.env.NEXTAUTH_SECRET;
  if (!s) throw new Error('Sign-in codes need TOKEN_ENCRYPTION_KEY (or NEXTAUTH_SECRET).');
  return s;
}

// ── Emailed code ──────────────────────────────────────────────────────────

/** Make a fresh code for this address (replacing any earlier one) and email it. */
export async function sendSignInCode(emailRaw: string): Promise<boolean> {
  const email = normalizeEmail(emailRaw);
  const code = newSignInCode();
  await connectDB();
  await SignInCode.findOneAndUpdate(
    { email },
    { $set: { codeHash: signInCodeHash(email, code, secret()), attempts: 0, expiresAt: new Date(Date.now() + SIGN_IN_CODE_MINUTES * 60_000) } },
    { upsert: true }
  );
  const sent = await sendEmail({
    to: email,
    subject: `${code} is your Evelyn Learning sign-in code`,
    text: `Your sign-in code is ${code}\n\nIt works for ${SIGN_IN_CODE_MINUTES} minutes. If you did not ask for it, you can ignore this email.\n\nEvelyn Learning`,
    html: `<p>Your sign-in code is</p><p style="font-size:28px;font-weight:700;letter-spacing:4px">${code}</p><p>It works for ${SIGN_IN_CODE_MINUTES} minutes. If you did not ask for it, you can ignore this email.</p><p>Evelyn Learning</p>`,
  });
  return sent.success;
}

/** True once, for the right code, within its time and guesses. */
export async function checkSignInCode(emailRaw: string, code: string): Promise<boolean> {
  const email = normalizeEmail(emailRaw);
  await connectDB();
  // Count the guess first, so that guesses made at the same moment cannot all be free.
  const row = await SignInCode.findOneAndUpdate({ email, expiresAt: { $gt: new Date() } }, { $inc: { attempts: 1 } }, { new: true });
  if (!row || row.attempts > SIGN_IN_CODE_MAX_ATTEMPTS) return false;
  if (!sameHash(row.codeHash, signInCodeHash(email, code, secret()))) return false;
  const used = await SignInCode.deleteOne({ _id: row._id, codeHash: row.codeHash });
  return used.deletedCount === 1;
}

// ── Payment ───────────────────────────────────────────────────────────────

interface PayEnv { secretKey: string; live: boolean; automaticTax: boolean }

export function payEnv(env: NodeJS.ProcessEnv = process.env): PayEnv | null {
  const secretKey = (env.STRIPE_SECRET_KEY || '').trim();
  if (!/^(?:sk|rk)_(?:test|live)_/.test(secretKey)) return null;
  return { secretKey, live: /^(?:sk|rk)_live_/.test(secretKey), automaticTax: env.STRIPE_AUTOMATIC_TAX === 'on' };
}

type Form = Record<string, string | number | boolean | undefined>;

async function stripe<T>(p: PayEnv, method: 'GET' | 'POST', path: string, form?: Form): Promise<T> {
  const body = form ? new URLSearchParams(Object.entries(form).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])).toString() : undefined;
  const res = await fetch(`https://api.stripe.com/v1${path}`, {
    method, body, signal: AbortSignal.timeout(20_000),
    headers: { Authorization: `Bearer ${p.secretKey}`, ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; code?: string } };
  if (!res.ok) throw new Error(`stripe ${path}: ${res.status} ${json.error?.code || ''} ${json.error?.message || ''}`.trim());
  return json;
}

/** What the payment page is asked for. Pure, so the test reads it. */
export function packCheckoutForm(input: { accountId: string; email: string; origin: string; automaticTax: boolean; nowMs?: number }): Form {
  const { accountId, email, origin } = input;
  return {
    mode: 'payment',
    // Card only: the checks are usable at once, so the payment must be final at once.
    'allowed_payment_method_types[0]': 'card',
    customer_email: email,
    client_reference_id: accountId,
    'line_items[0][quantity]': 1,
    'line_items[0][price_data][currency]': 'usd',
    'line_items[0][price_data][unit_amount]': PERSONAL_PACK.usd * 100,
    'line_items[0][price_data][product_data][name]': `Evelyn Learning: ${PERSONAL_PACK.checks} checks`,
    'line_items[0][price_data][product_data][description]': `${PERSONAL_PACK.checks} checks for Plagiarism & AI Detection and AI Essay Scoring. One payment, no subscription.`,
    'metadata[kind]': 'personal_checks',
    'metadata[pack_id]': PERSONAL_PACK.id,
    'metadata[account_id]': accountId,
    'payment_intent_data[description]': `${PERSONAL_PACK.checks} checks (personal account)`,
    'payment_intent_data[metadata][kind]': 'personal_checks',
    'payment_intent_data[metadata][account_id]': accountId,
    ...(input.automaticTax ? { 'automatic_tax[enabled]': true } : {}),
    // A page left open is closed after an hour, so an unfinished purchase stops being looked up.
    expires_at: Math.floor((input.nowMs ?? Date.now()) / 1000) + 3600,
    success_url: `${origin}/schools/app?paid=1`,
    cancel_url: `${origin}/schools/app`,
  };
}

/** Start a purchase; answers with the payment page to send the buyer to. */
export async function startPackCheckout(input: { accountId: string; email: string; origin: string }): Promise<string | null> {
  const p = payEnv();
  if (!p) return null;
  const session = await stripe<{ id: string; url: string }>(p, 'POST', '/checkout/sessions', packCheckoutForm({ ...input, automaticTax: p.automaticTax }));
  await connectDB();
  await PersonalPurchase.create({
    schoolId: input.accountId, stripeSessionId: session.id, packId: PERSONAL_PACK.id, checks: PERSONAL_PACK.checks,
    amountCents: PERSONAL_PACK.usd * 100, live: p.live, status: 'pending',
  });
  return session.url;
}

const PENDING_LOOKUP_MS = 2 * 3600_000;

/**
 * Add the checks of every purchase of this account that has been paid and
 * not yet counted. Called when the workspace loads, so it works both when
 * the buyer comes back from the payment page and when they closed it and
 * return later. The payment is read from the payment provider, never from
 * the browser. Answers with the number of checks added.
 */
export async function creditPaidPurchases(accountId: string): Promise<number> {
  await connectDB();
  const pending = await PersonalPurchase.find({ schoolId: accountId, status: 'pending' }).sort({ createdAt: -1 }).limit(5);
  if (!pending.length) return 0;
  const p = payEnv();
  let added = 0;
  for (const row of pending) {
    const tooOld = Date.now() - row.createdAt.getTime() > PENDING_LOOKUP_MS;
    let checks = 0;
    if (p && row.live === p.live) {
      try {
        const session = await stripe<StripeSessionLike & { status?: string }>(p, 'GET', `/checkout/sessions/${encodeURIComponent(row.stripeSessionId)}`);
        checks = checksBoughtBy(session, accountId, p.live);
        if (!checks && (session.status === 'expired' || tooOld)) {
          await PersonalPurchase.updateOne({ _id: row._id, status: 'pending' }, { $set: { status: 'abandoned' } });
        }
      } catch (err) {
        console.error('[personal] payment lookup failed:', (err as Error)?.message);
      }
    }
    if (!checks) continue;
    // The status flip is the lock: only the request that makes it adds the checks.
    const won = await PersonalPurchase.findOneAndUpdate({ _id: row._id, status: 'pending' }, { $set: { status: 'credited', creditedAt: new Date() } });
    if (!won) continue;
    await School.updateOne({ _id: accountId, plan: 'personal' }, { $inc: { credits: checks } });
    added += checks;
    console.log(`[personal] ${checks} checks added to ${accountId} (${row.stripeSessionId})`);
  }
  return added;
}
