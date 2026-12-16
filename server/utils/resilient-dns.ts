// DNS resilience for outbound calls to market-data APIs (MEXC).
//
// Inside the Docker container the resolver occasionally fails for a moment
// ("getaddrinfo ENOTFOUND api.mexc.com" / "EAI_AGAIN") even though the host
// is fine. Each failure used to fail the whole request and push us to the
// Binance fallback. This module adds, for the hosts that opt in:
//   - a short positive cache, so most requests skip the resolver entirely;
//   - retries with a small backoff on transient resolver errors;
//   - a stale fallback: if the resolver still fails, reuse the last address
//     that worked (exchange API IPs are stable for hours).
// It only changes how an address is found; TLS still verifies the hostname.

import dns from "node:dns";
import https from "node:https";
import type { LookupFunction } from "node:net";

const FRESH_MS = 60_000; // reuse a good answer for 1 minute
const STALE_MAX_MS = 6 * 60 * 60_000; // fall back to a known address for up to 6 hours
const RETRY_DELAYS_MS = [250, 750];
const MAX_ENTRIES = 64; // only a handful of fixed hosts use this
const TRANSIENT_CODES = new Set(["ENOTFOUND", "EAI_AGAIN", "ETIMEOUT", "ESERVFAIL", "ECONNREFUSED"]);
const STALE_WARN_INTERVAL_MS = 5 * 60_000;

interface CacheEntry {
  addresses: dns.LookupAddress[];
  resolvedAt: number;
}

const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<dns.LookupAddress[]>>();
const lastStaleWarn = new Map<string, number>();

function normalizeFamily(family: dns.LookupOptions["family"]): 0 | 4 | 6 {
  if (family === 4 || family === "IPv4") return 4;
  if (family === 6 || family === "IPv6") return 6;
  return 0;
}

function resolveAll(hostname: string, family: 0 | 4 | 6, hints: number | undefined): Promise<dns.LookupAddress[]> {
  return new Promise((resolve, reject) => {
    dns.lookup(hostname, { all: true, family, hints }, (err, addresses) => {
      if (err) reject(err);
      else resolve(addresses);
    });
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function resolveWithRetry(hostname: string, family: 0 | 4 | 6, hints: number | undefined, key: string) {
  let lastError: NodeJS.ErrnoException | undefined;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      const addresses = await resolveAll(hostname, family, hints);
      if (addresses.length > 0) {
        if (cache.size >= MAX_ENTRIES && !cache.has(key)) {
          const oldest = cache.keys().next().value;
          if (oldest !== undefined) cache.delete(oldest);
        }
        cache.set(key, { addresses, resolvedAt: Date.now() });
        return addresses;
      }
    } catch (err) {
      lastError = err as NodeJS.ErrnoException;
      if (!lastError.code || !TRANSIENT_CODES.has(lastError.code)) break;
    }
    if (attempt < RETRY_DELAYS_MS.length) await sleep(RETRY_DELAYS_MS[attempt]);
  }

  const stale = cache.get(key);
  if (stale && Date.now() - stale.resolvedAt < STALE_MAX_MS) {
    const now = Date.now();
    if (now - (lastStaleWarn.get(hostname) ?? 0) > STALE_WARN_INTERVAL_MS) {
      lastStaleWarn.set(hostname, now);
      console.warn(`DNS lookup for ${hostname} failed (${lastError?.code ?? "no address"}); using last known address`);
    }
    return stale.addresses;
  }

  throw lastError ?? Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: "ENOTFOUND", hostname });
}

function lookupAddresses(hostname: string, options: dns.LookupOptions): Promise<dns.LookupAddress[]> {
  const family = normalizeFamily(options.family);
  const key = `${hostname}|${family}|${options.hints ?? 0}`;

  const hit = cache.get(key);
  if (hit && Date.now() - hit.resolvedAt < FRESH_MS) return Promise.resolve(hit.addresses);

  // Share one resolution between concurrent requests for the same host.
  let pending = inFlight.get(key);
  if (!pending) {
    pending = resolveWithRetry(hostname, family, options.hints, key).finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
  }
  return pending;
}

/** Drop-in replacement for dns.lookup, usable as the `lookup` option of net/tls/https. */
export const resilientLookup: LookupFunction = (hostname, options, callback) => {
  const opts: dns.LookupOptions = typeof options === "number" ? { family: options } : (options ?? {});
  lookupAddresses(hostname, opts).then(
    (addresses) => {
      if (opts.all) callback(null, addresses);
      else callback(null, addresses[0].address, addresses[0].family);
    },
    (err: NodeJS.ErrnoException) => callback(err, opts.all ? [] : "", undefined),
  );
};

/**
 * Keep-alive HTTPS agent for market-data APIs. Reusing connections avoids a
 * DNS lookup on most requests, and new connections go through resilientLookup.
 */
export const marketDataHttpsAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 30_000,
  maxSockets: 16,
  maxFreeSockets: 4,
  lookup: resilientLookup,
});
