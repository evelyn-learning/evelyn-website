/**
 * Writes the rejected-link log (models/PartnerLinkReject.ts). Called where a session token is refused
 * (portal/embed-token.ts checkEmbedAuthAsync) and where a partner's pool is found empty
 * (api/tutor/partner-pool).
 *
 * Like the API log, a write never delays or fails the request: it is not awaited and its errors are dropped.
 * The gate (partner-dashboard/usage-records.ts admitLinkReject) keeps one row per link and reason per hour and
 * at most LINK_REJECTS_PER_PARTNER_HOUR rows per claimed partner per hour in this process. The token is
 * reduced to a short digest for that gate and is never stored.
 */
import { createHash } from 'node:crypto';
import connectDB, { isDBConfigured } from '@core/db';
import { PartnerLinkReject } from '@/models/PartnerLinkReject';
import {
  admitLinkReject, cleanEmbedHost, linkRejectReason, linkRejectSummary, linkRejectVerified, newLinkRejectGate, USAGE_WINDOW_DAYS, type LabelCount,
} from '@/lib/tutor/partner-dashboard/usage-records';

const gate = newLinkRejectGate();

export function linkRejectLogOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PARTNER_LINK_REJECT_LOG !== 'off';
}

/**
 * Notes one refusal. `claimedPartnerId` is the token's `partner_id` claim as read without trusting it;
 * `reason` is the verifier's reason string or `pool_exhausted`. Returns at once; never throws.
 */
export function recordLinkReject(input: { token: string | null | undefined; claimedPartnerId: string | null | undefined; reason: string | undefined; host?: unknown }): void {
  try {
    if (!linkRejectLogOn() || !isDBConfigured() || !input.token || !input.claimedPartnerId) return;
    const reason = linkRejectReason(input.reason);
    if (!reason) return;
    const now = Date.now();
    const linkKey = createHash('sha256').update(input.token).digest('hex').slice(0, 16);
    if (!admitLinkReject(gate, { partnerId: input.claimedPartnerId, reason, linkKey }, now)) return;
    const host = cleanEmbedHost(input.host);
    const partnerId = input.claimedPartnerId;
    void (async () => {
      try {
        await connectDB();
        await PartnerLinkReject.create({ partnerId, verified: linkRejectVerified(reason), reason, at: new Date(now), ...(host ? { host } : {}) });
      } catch { /* the log is a convenience: never the request's problem */ }
    })();
  } catch { /* never the request's problem */ }
}

/** A partner's own rejected links of the last 14 days, by reason: counts only. */
export async function listLinkRejects(partnerId: string, nowMs: number = Date.now()): Promise<LabelCount[]> {
  await connectDB();
  const groups = await PartnerLinkReject.aggregate<{ _id: string; count: number }>([
    { $match: { partnerId, at: { $gte: new Date(nowMs - USAGE_WINDOW_DAYS * 86_400_000) } } },
    { $group: { _id: '$reason', count: { $sum: 1 } } },
  ]);
  return linkRejectSummary(groups.map((g) => ({ reason: g._id, count: g.count })));
}
