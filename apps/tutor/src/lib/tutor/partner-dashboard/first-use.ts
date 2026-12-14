/**
 * The three set-once dates on a partner's owner account row (models/PartnerAccount.ts): the first
 * authenticated API call, the first session row, the first completed session. The owner's view shows how long
 * each took from sign-up.
 *
 * Set-once: a conditional update that writes only while the field is unset. Once this process has seen that
 * update go through for a partner and a field (whether it stamped the date, found it stamped already, or
 * found no account row: a partner provisioned by hand has none and is skipped), it never tries again, so the
 * steady state is no database write at all. A failed write is tried again after a minute. Nothing is awaited
 * and errors are dropped, as in api-log.ts: this never slows or fails the request that triggered it.
 */
import connectDB, { isDBConfigured } from '@core/db';
import { PartnerAccount } from '@/models/PartnerAccount';
import { admitFirstUseWrite, FIRST_USE_RETRY_MS, type FirstUseField } from './usage-records';

const tried = new Map<string, number>();
const SLUG = /^[a-z0-9][a-z0-9-]{1,40}$/;

export function firstUseDatesOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PARTNER_FIRST_USE_DATES !== 'off';
}

export function noteFirstUse(partnerId: string | null | undefined, field: FirstUseField): void {
  try {
    if (!partnerId || !SLUG.test(partnerId) || !firstUseDatesOn() || !isDBConfigured()) return;
    const key = `${partnerId}:${field}`;
    const now = Date.now();
    if (!admitFirstUseWrite(tried, key, now)) return;
    void (async () => {
      try {
        await connectDB();
        await PartnerAccount.updateOne({ partnerId, role: 'owner', [field]: { $exists: false } }, { $set: { [field]: new Date(now) } }, { timestamps: false });
      } catch {
        tried.set(key, Date.now() + FIRST_USE_RETRY_MS);
      }
    })();
  } catch { /* never the request's problem */ }
}
