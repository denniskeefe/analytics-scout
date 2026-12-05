import { InvalidDomainError, normalizeTargetDomain } from "@/lib/domain";
import { extractTrackingIds } from "@/lib/extract";
import { PROVIDERS, USER_KEY_PROVIDERS, hackertarget } from "@/lib/providers";
import {
  checkScanRateLimit,
  getCachedLookup,
  getCachedScan,
  setCachedLookup,
  setCachedScan,
} from "@/lib/store";
import { verifyTurnstile } from "@/lib/turnstile";
import type { CachedScan, LookupResult, ProviderId, ScanEvent, UserKeys } from "@/lib/types";

export const maxDuration = 60;

function clientIp(request: Request): string {
  return (
    request.headers.get("x-real-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown"
  );
}

/** Returns the cached Scan for a domain, used by permalinks. */
export async function GET(request: Request) {
  const raw = new URL(request.url).searchParams.get("domain") ?? "";
  let domain: string;
  try {
    domain = normalizeTargetDomain(raw);
  } catch (err) {
    return Response.json({ error: (err as Error).message }, { status: 400 });
  }
  const scan = await getCachedScan(domain);
  if (!scan) return Response.json({ error: "Not cached" }, { status: 404 });
  return Response.json(scan, { headers: { "cache-control": "no-store" } });
}

interface ScanRequestBody {
  domain?: string;
  turnstileToken?: string;
  keys?: UserKeys;
}

export async function POST(request: Request) {
  let body: ScanRequestBody;
  try {
    body = (await request.json()) as ScanRequestBody;
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }

  let domain: string;
  try {
    domain = normalizeTargetDomain(String(body.domain ?? ""));
  } catch (err) {
    const message = err instanceof InvalidDomainError ? err.message : "Invalid domain.";
    return Response.json({ error: message }, { status: 400 });
  }

  const ip = clientIp(request);
  if (!(await verifyTurnstile(body.turnstileToken, ip))) {
    return Response.json({ error: "Verification failed. Please try again." }, { status: 403 });
  }

  const limit = await checkScanRateLimit(ip);
  if (!limit.allowed) {
    const minutes = Math.max(1, Math.ceil((limit.resetAt - Date.now()) / 60_000));
    return Response.json(
      { error: `Rate limit reached. Try again in about ${minutes} minute(s).` },
      { status: 429 },
    );
  }

  const keys = sanitizeKeys(body.keys);
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: ScanEvent) =>
        controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      try {
        await runScan(domain, keys, send, request.signal);
      } catch {
        send({ type: "error", message: "The scan failed unexpectedly." });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-store",
      "x-accel-buffering": "no",
    },
  });
}

function sanitizeKeys(keys: UserKeys | undefined): UserKeys {
  const out: UserKeys = {};
  for (const p of USER_KEY_PROVIDERS) {
    const k = keys?.[p.id as keyof UserKeys];
    if (typeof k === "string" && k.trim() && k.length < 512) out[p.id as keyof UserKeys] = k.trim();
  }
  return out;
}

async function runScan(
  domain: string,
  keys: UserKeys,
  send: (e: ScanEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const providersUsed: ProviderId[] = [hackertarget.id];
  let cached = await getCachedScan(domain);

  // Free, shareable part of the Scan: extraction plus free-provider lookups.
  if (cached) {
    send({ type: "status", message: "Using results cached in the last 24 hours." });
    send({ type: "extraction", extraction: cached.extraction });
    for (const result of cached.lookups) send({ type: "lookup", result: { ...result, cached: true } });
  } else {
    const extraction = await extractTrackingIds(domain, {
      onStatus: (message) => send({ type: "status", message }),
    });
    send({ type: "extraction", extraction });

    const ids = extraction.trackingIds.map((t) => t.id).filter((id) => hackertarget.supports(id));
    if (ids.length) send({ type: "status", message: "Looking up Related Domains…" });

    const lookups: LookupResult[] = [];
    let quotaHit = false;
    await mapLimit(ids, 3, async (id) => {
      let result: LookupResult | null = await getCachedLookup(hackertarget.id, id);
      if (result) {
        result = { ...result, cached: true };
      } else if (quotaHit) {
        result = {
          provider: hackertarget.id,
          trackingId: id,
          status: "quota",
          domains: [],
          message: "Free daily quota exhausted",
        };
      } else {
        result = await hackertarget.lookup(id, { signal });
        if (result.status === "quota") quotaHit = true;
        await setCachedLookup(result);
      }
      lookups.push(result);
      send({ type: "lookup", result });
    });

    const homepageLoaded = extraction.pages[0]?.status != null;
    const complete = lookups.every((l) => l.status === "ok");
    if (homepageLoaded && complete) {
      cached = {
        extraction,
        lookups: lookups.map((l) => ({ ...l, cached: undefined })),
        providers: [hackertarget.id],
        scannedAt: new Date().toISOString(),
      } satisfies CachedScan;
      await setCachedScan(domain, cached);
    }
    cached = cached ?? { extraction, lookups, providers: [hackertarget.id], scannedAt: "" };
  }

  // Lookups with the user's own keys: streamed to this user only, never cached.
  const ids = cached.extraction.trackingIds.map((t) => t.id);
  const keyed = USER_KEY_PROVIDERS.filter((p) => keys[p.id as keyof UserKeys]);
  if (keyed.length && ids.length) {
    send({ type: "status", message: `Querying ${keyed.map((p) => p.name).join(", ")}…` });
    await Promise.all(
      keyed.map(async (provider) => {
        providersUsed.push(provider.id);
        const key = keys[provider.id as keyof UserKeys];
        await mapLimit(
          ids.filter((id) => provider.supports(id)),
          2,
          async (id) => {
            send({ type: "lookup", result: await PROVIDERS[provider.id].lookup(id, { key, signal }) });
          },
        );
      }),
    );
  }

  send({ type: "done", providers: providersUsed });
}

async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]);
  });
  await Promise.all(workers);
}
