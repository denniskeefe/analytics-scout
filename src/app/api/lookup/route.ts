import { refuseAbuse } from "@/lib/protection";
import { USER_KEY_PROVIDERS } from "@/lib/providers";
import { mapLimit, streamEvents } from "@/lib/stream";
import { MAX_TRACKING_IDS, isTrackingId } from "@/lib/tracking-ids";
import type { UserKeys } from "@/lib/types";

export const maxDuration = 60;

interface LookupRequestBody {
  trackingIds?: unknown;
  turnstileToken?: unknown;
  keys?: Record<string, unknown> | null;
}

/**
 * Looks up Tracking IDs with the user's own API keys. Separate from a Scan so that keys
 * are sent, and credits spent, only when the user asks. Results are never cached.
 */
export async function POST(request: Request) {
  let body: LookupRequestBody | null;
  try {
    body = (await request.json()) as LookupRequestBody | null;
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }

  const requested = body?.trackingIds;
  if (
    !Array.isArray(requested) ||
    requested.length === 0 ||
    requested.length > MAX_TRACKING_IDS ||
    !requested.every((id): id is string => typeof id === "string" && isTrackingId(id))
  ) {
    return Response.json(
      { error: `Send between 1 and ${MAX_TRACKING_IDS} valid Tracking IDs.` },
      { status: 400 },
    );
  }
  const ids = [...new Set(requested)];

  const keys = sanitizeKeys(body?.keys);
  const providers = USER_KEY_PROVIDERS.filter((p) => keys[p.id as keyof UserKeys]);
  if (!providers.length) {
    return Response.json({ error: "Add at least one API key first." }, { status: 400 });
  }

  const refusal = await refuseAbuse(request, body?.turnstileToken, "lookup");
  if (refusal) return refusal;

  return streamEvents(async (send) => {
    send({ type: "status", message: `Querying ${providers.map((p) => p.name).join(", ")}…` });
    await Promise.all(
      providers.map((provider) =>
        mapLimit(
          ids.filter((id) => provider.supports(id)),
          2,
          async (id) => {
            const key = keys[provider.id as keyof UserKeys];
            send({
              type: "lookup",
              result: await provider.lookup(id, { key, signal: request.signal }),
            });
          },
        ),
      ),
    );
    send({ type: "done", providers: providers.map((p) => p.id) });
  });
}

function sanitizeKeys(keys: Record<string, unknown> | null | undefined): UserKeys {
  const out: UserKeys = {};
  for (const p of USER_KEY_PROVIDERS) {
    const k = keys?.[p.id];
    if (typeof k === "string" && k.trim() && k.length < 512) out[p.id as keyof UserKeys] = k.trim();
  }
  return out;
}
