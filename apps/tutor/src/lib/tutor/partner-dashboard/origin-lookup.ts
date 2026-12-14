/**
 * Names the hosting provider behind a calling server's address, for the owner's view only.
 *
 * By reverse DNS and nothing else: the address is asked of this server's own resolver (node:dns), and the
 * host name it answers is mapped to a plain name by usage-records.ts providerFromPtr. No address is sent to a
 * geolocation or lookup service. It runs only when the owner's view loads, never on a partner's request; each
 * answer is kept in this process for a day, and a lookup that takes longer than LOOKUP_TIMEOUT_MS is "unknown".
 */
import { reverse } from 'node:dns/promises';
import { isPrivateIp } from '@/lib/tutor/recordings/client-ip';
import { providerFromPtr } from './usage-records';

export const LOOKUP_TIMEOUT_MS = 1500;
const KEEP_MS = 24 * 3_600_000;
const cache = new Map<string, { provider: string; at: number }>();

export type ReverseLookup = (ip: string) => Promise<string[]>;

/** The provider of one address. Never throws. `lookup` and `nowMs` are parameters so a test needs no network. */
export async function providerOfIp(ip: string, lookup: ReverseLookup = reverse, nowMs: number = Date.now(), timeoutMs: number = LOOKUP_TIMEOUT_MS): Promise<string> {
  if (isPrivateIp(ip)) return 'private network';
  const kept = cache.get(ip);
  if (kept && nowMs - kept.at < KEEP_MS) return kept.provider;
  let provider = 'unknown';
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const names = await Promise.race([
      lookup(ip),
      new Promise<string[]>((resolve) => { timer = setTimeout(() => resolve([]), timeoutMs); }),
    ]);
    provider = providerFromPtr(names[0]);
  } catch { /* no name for the address: unknown */ } finally {
    if (timer) clearTimeout(timer);
  }
  if (cache.size > 5000) cache.clear();
  cache.set(ip, { provider, at: nowMs });
  return provider;
}

/** The providers of several addresses, looked up side by side. */
export async function providersOfIps(ips: readonly string[], lookup: ReverseLookup = reverse): Promise<Map<string, string>> {
  const unique = [...new Set(ips)];
  const names = await Promise.all(unique.map((ip) => providerOfIp(ip, lookup)));
  return new Map(unique.map((ip, i) => [ip, names[i]!]));
}

export function __clearOriginCacheForTests(): void { cache.clear(); }
