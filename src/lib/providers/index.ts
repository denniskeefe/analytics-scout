import type { LookupResult, ProviderId } from "../types";
import {
  hackertargetSupports,
  hackertargetUrl,
  looksLikeHostname,
  parseHackertarget,
} from "./hackertarget-parse";
import type { LookupProvider } from "./types";

const TIMEOUT_MS = 12_000;

function result(
  provider: ProviderId,
  trackingId: string,
  partial: Omit<LookupResult, "provider" | "trackingId">,
): LookupResult {
  return { provider, trackingId, ...partial };
}

function withTimeout(signal?: AbortSignal): AbortSignal {
  const t = AbortSignal.timeout(TIMEOUT_MS);
  return signal ? AbortSignal.any([signal, t]) : t;
}

function statusFromHttp(status: number): "quota" | "error" {
  return status === 402 || status === 429 ? "quota" : "error";
}

function uniqueHosts(values: Iterable<unknown>): string[] {
  const out = new Set<string>();
  for (const v of values) {
    if (typeof v !== "string") continue;
    const host = v.trim().toLowerCase().replace(/^\*\./, "").replace(/\.$/, "");
    if (looksLikeHostname(host)) out.add(host);
  }
  return [...out].sort();
}

/** Collects every string value in a JSON document; used for loosely specified APIs. */
function* allStrings(value: unknown): Generator<string> {
  if (typeof value === "string") yield value;
  else if (Array.isArray(value)) for (const v of value) yield* allStrings(v);
  else if (value && typeof value === "object")
    for (const v of Object.values(value)) yield* allStrings(v);
}

export const hackertarget: LookupProvider = {
  id: "hackertarget",
  name: "HackerTarget",
  requiresUserKey: false,
  supports: hackertargetSupports,
  async lookup(trackingId, { signal }) {
    try {
      const res = await fetch(hackertargetUrl(trackingId), { signal: withTimeout(signal) });
      if (res.status === 429) {
        return result("hackertarget", trackingId, {
          status: "quota",
          domains: [],
          message: "Free daily quota exhausted",
        });
      }
      if (!res.ok) {
        return result("hackertarget", trackingId, {
          status: "error",
          domains: [],
          message: `HTTP ${res.status}`,
        });
      }
      return result("hackertarget", trackingId, parseHackertarget(await res.text()));
    } catch (err) {
      return result("hackertarget", trackingId, { status: "error", domains: [], message: errMsg(err) });
    }
  },
};

export const dnslytics: LookupProvider = {
  id: "dnslytics",
  name: "DNSlytics",
  requiresUserKey: true,
  supports: () => true,
  async lookup(trackingId, { key, signal }) {
    const endpoint = trackingId.startsWith("ca-pub-") ? "reverseadsense" : "reverseganalytics";
    const url = `https://api.dnslytics.net/v1/${endpoint}/${encodeURIComponent(trackingId)}?apikey=${encodeURIComponent(key ?? "")}`;
    return jsonLookup("dnslytics", trackingId, url, {}, signal, (json) =>
      uniqueHosts(allStrings(json)),
    );
  },
};

export const netlas: LookupProvider = {
  id: "netlas",
  name: "Netlas",
  requiresUserKey: true,
  supports: () => true,
  async lookup(trackingId, { key, signal }) {
    const q = encodeURIComponent(`http.body:"${trackingId}"`);
    const url = `https://app.netlas.io/api/responses/?q=${q}&start=0`;
    return jsonLookup("netlas", trackingId, url, { authorization: `Bearer ${key ?? ""}` }, signal, (json) => {
      const items = (json as { items?: { data?: { host?: string; domain?: string[] } }[] }).items ?? [];
      return uniqueHosts(items.flatMap((i) => [i.data?.host, ...(i.data?.domain ?? [])]));
    });
  },
};

export const shodan: LookupProvider = {
  id: "shodan",
  name: "Shodan",
  requiresUserKey: true,
  supports: () => true,
  async lookup(trackingId, { key, signal }) {
    const q = encodeURIComponent(`http.html:"${trackingId}"`);
    const url = `https://api.shodan.io/shodan/host/search?key=${encodeURIComponent(key ?? "")}&query=${q}&minify=true`;
    return jsonLookup("shodan", trackingId, url, {}, signal, (json) => {
      const matches = (json as { matches?: { hostnames?: string[]; domains?: string[] }[] }).matches ?? [];
      return uniqueHosts(matches.flatMap((m) => [...(m.hostnames ?? []), ...(m.domains ?? [])]));
    });
  },
};

async function jsonLookup(
  provider: ProviderId,
  trackingId: string,
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal | undefined,
  pick: (json: unknown) => string[],
): Promise<LookupResult> {
  try {
    const res = await fetch(url, { headers, signal: withTimeout(signal) });
    if (!res.ok) {
      return result(provider, trackingId, {
        status: statusFromHttp(res.status),
        domains: [],
        message: describeHttpError(res.status, await res.text()),
      });
    }
    return result(provider, trackingId, { status: "ok", domains: pick(await res.json()) });
  } catch (err) {
    return result(provider, trackingId, { status: "error", domains: [], message: errMsg(err) });
  }
}

export function describeHttpError(status: number, body: string): string {
  // Netlas reports an unknown key as 400 rather than 401.
  if (status === 401 || (status === 400 && /invalid authorization/i.test(body))) {
    return "The API key was rejected";
  }
  if (status === 403) return "The API key was rejected, or its plan doesn't include this search";
  if (status === 402 || status === 429) return "The account's query limit was reached";
  return `HTTP ${status}`;
}

function errMsg(err: unknown): string {
  if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
    return "Timed out";
  }
  return "Request failed";
}

export const PROVIDERS: Record<ProviderId, LookupProvider> = {
  hackertarget,
  dnslytics,
  netlas,
  shodan,
};

export const USER_KEY_PROVIDERS = [dnslytics, netlas, shodan];
