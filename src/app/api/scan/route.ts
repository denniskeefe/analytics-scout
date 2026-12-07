import { InvalidDomainError, normalizeTargetDomain } from "@/lib/domain";
import { extractTrackingIds } from "@/lib/extract";
import { refuseAbuse } from "@/lib/protection";
import { hackertarget } from "@/lib/providers";
import { getCachedLookup, getCachedScan, setCachedLookup, setCachedScan } from "@/lib/store";
import { mapLimit, streamEvents } from "@/lib/stream";
import type { LookupResult, ScanEvent } from "@/lib/types";

export const maxDuration = 60;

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
  domain?: unknown;
  turnstileToken?: unknown;
}

/** Runs a Scan using only the free, server-side Lookup Provider. */
export async function POST(request: Request) {
  let body: ScanRequestBody | null;
  try {
    body = (await request.json()) as ScanRequestBody | null;
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }

  let domain: string;
  try {
    domain = normalizeTargetDomain(String(body?.domain ?? ""));
  } catch (err) {
    const message = err instanceof InvalidDomainError ? err.message : "Invalid domain.";
    return Response.json({ error: message }, { status: 400 });
  }

  const refusal = await refuseAbuse(request, body?.turnstileToken, "scan");
  if (refusal) return refusal;

  return streamEvents((send) => runScan(domain, send, request.signal));
}

async function runScan(
  domain: string,
  send: (e: ScanEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const cached = await getCachedScan(domain);
  if (cached) {
    send({ type: "status", message: "Using results cached in the last 24 hours." });
    send({ type: "extraction", extraction: cached.extraction });
    for (const result of cached.lookups) send({ type: "lookup", result: { ...result, cached: true } });
    send({ type: "done", providers: cached.providers });
    return;
  }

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
  if (homepageLoaded && lookups.every((l) => l.status === "ok")) {
    await setCachedScan(domain, {
      extraction,
      lookups: lookups.map((l) => ({ ...l, cached: undefined })),
      providers: [hackertarget.id],
      scannedAt: new Date().toISOString(),
    });
  }

  send({ type: "done", providers: [hackertarget.id] });
}
