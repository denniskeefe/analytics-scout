import { checkRateLimit, isStoreConfigured, type RateLimitKind } from "./store";
import { isTurnstileConfigured, verifyTurnstile } from "./turnstile";

function clientIp(request: Request): string {
  return (
    request.headers.get("x-real-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown"
  );
}

/** Names the abuse protections that production requires but that are not configured. */
export function missingProtections(): string[] {
  if (process.env.VERCEL_ENV !== "production") return [];
  const missing: string[] = [];
  if (!isTurnstileConfigured()) missing.push("Turnstile");
  if (!isStoreConfigured()) missing.push("Upstash Redis");
  return missing;
}

/**
 * Runs the checks every expensive endpoint needs. Returns the response to send when
 * the request is refused, or null when it may proceed.
 */
export async function refuseAbuse(
  request: Request,
  turnstileToken: unknown,
  kind: RateLimitKind,
): Promise<Response | null> {
  const missing = missingProtections();
  if (missing.length) {
    console.error(`Refusing requests: ${missing.join(" and ")} not configured in production.`);
    return Response.json(
      { error: "Scanning is unavailable because the server is not fully configured." },
      { status: 503 },
    );
  }

  const ip = clientIp(request);
  const token = typeof turnstileToken === "string" ? turnstileToken : undefined;
  if (!(await verifyTurnstile(token, ip))) {
    return Response.json({ error: "Verification failed. Please try again." }, { status: 403 });
  }

  let limit: Awaited<ReturnType<typeof checkRateLimit>>;
  try {
    limit = await checkRateLimit(kind, ip);
  } catch {
    return Response.json(
      { error: "Scanning is temporarily unavailable. Please try again later." },
      { status: 503 },
    );
  }
  if (!limit.allowed) {
    const minutes = Math.max(1, Math.ceil((limit.resetAt - Date.now()) / 60_000));
    return Response.json(
      { error: `Rate limit reached. Try again in about ${minutes} minute(s).` },
      { status: 429 },
    );
  }
  return null;
}
