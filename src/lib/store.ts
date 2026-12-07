import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import type { CachedScan, LookupResult } from "./types";

const TTL_SECONDS = 60 * 60 * 24;

/**
 * Upstash Redis holds the 24-hour shared cache and the rate-limit counters. When it
 * is not configured (local development), caching is skipped and rate limiting
 * falls back to an in-memory counter.
 */
function getRedis(): Redis | null {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? new Redis({ url, token }) : null;
}

const redis = getRedis();

export function isStoreConfigured(): boolean {
  return redis !== null;
}

export async function getCachedScan(domain: string): Promise<CachedScan | null> {
  if (!redis) return null;
  return (await redis.get<CachedScan>(`scan:${domain}`)) ?? null;
}

export async function setCachedScan(domain: string, scan: CachedScan): Promise<void> {
  if (!redis) return;
  await redis.set(`scan:${domain}`, scan, { ex: TTL_SECONDS });
}

export async function getCachedLookup(provider: string, trackingId: string) {
  if (!redis) return null;
  return (await redis.get<LookupResult>(`lookup:${provider}:${trackingId}`)) ?? null;
}

export async function setCachedLookup(result: LookupResult): Promise<void> {
  if (!redis || result.status !== "ok") return;
  await redis.set(`lookup:${result.provider}:${result.trackingId}`, result, { ex: TTL_SECONDS });
}

const SCANS_PER_HOUR = Number(process.env.SCANS_PER_HOUR ?? 10);

/** Scans and lookups with the user's own keys are counted separately. */
export type RateLimitKind = "scan" | "lookup";

const limiter = redis
  ? new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(SCANS_PER_HOUR, "1 h"),
      prefix: "rl",
    })
  : null;

const memoryHits = new Map<string, number[]>();

export async function checkRateLimit(
  kind: RateLimitKind,
  ip: string,
): Promise<{ allowed: boolean; resetAt: number }> {
  const key = `${kind}:${ip}`;
  if (limiter) {
    const r = await limiter.limit(key);
    return { allowed: r.success, resetAt: r.reset };
  }
  const now = Date.now();
  const windowStart = now - 60 * 60 * 1000;
  const hits = (memoryHits.get(key) ?? []).filter((t) => t > windowStart);
  const allowed = hits.length < SCANS_PER_HOUR;
  if (allowed) hits.push(now);
  memoryHits.set(key, hits);
  return { allowed, resetAt: (hits[0] ?? now) + 60 * 60 * 1000 };
}
