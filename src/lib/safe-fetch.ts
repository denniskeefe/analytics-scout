import dns from "node:dns";
import ipaddr from "ipaddr.js";
import { Agent, fetch } from "undici";
import { assertPublicHostname } from "./domain";

export class BlockedRequestError extends Error {}

const USER_AGENT =
  "Mozilla/5.0 (compatible; AnalyticsScout/1.0; +https://github.com/denniskeefe/analytics-scout)";

/** True only for globally routable unicast addresses. */
export function isPublicAddress(address: string): boolean {
  if (!ipaddr.isValid(address)) return false;
  let parsed = ipaddr.parse(address);
  if (parsed.kind() === "ipv6" && (parsed as ipaddr.IPv6).isIPv4MappedAddress()) {
    parsed = (parsed as ipaddr.IPv6).toIPv4Address();
  }
  return parsed.range() === "unicast";
}

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | dns.LookupAddress[],
  family?: number,
) => void;

/**
 * DNS lookup used for every outbound connection. Resolving and validating here,
 * at connect time, means a hostname cannot pass validation and then be re-resolved
 * to a private address (DNS rebinding).
 */
function guardedLookup(
  hostname: string,
  options: dns.LookupOptions,
  callback: LookupCallback,
): void {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, []);
    const list = addresses as dns.LookupAddress[];
    const allowed = list.filter((a) => isPublicAddress(a.address));
    if (allowed.length === 0 || allowed.length !== list.length) {
      const blocked = new BlockedRequestError(
        `Refusing to connect to ${hostname}: it resolves to a non-public address.`,
      ) as NodeJS.ErrnoException;
      blocked.code = "EBLOCKED";
      return callback(blocked, []);
    }
    if (options.all) return callback(null, allowed);
    callback(null, allowed[0].address, allowed[0].family);
  });
}

const agent = new Agent({
  connect: { lookup: guardedLookup as never, timeout: 5_000 },
  headersTimeout: 8_000,
  bodyTimeout: 8_000,
});

function assertAllowedUrl(url: URL): void {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new BlockedRequestError(`Blocked non-HTTP URL: ${url.protocol}`);
  }
  const port = url.port || (url.protocol === "https:" ? "443" : "80");
  if (port !== "80" && port !== "443") {
    throw new BlockedRequestError(`Blocked port ${port}; only 80 and 443 are allowed.`);
  }
  if (url.username || url.password) {
    throw new BlockedRequestError("Blocked URL with credentials.");
  }
  try {
    assertPublicHostname(url.hostname);
  } catch {
    throw new BlockedRequestError(`Blocked non-public host: ${url.hostname}`);
  }
}

export interface SafeFetchResult {
  /** Every URL requested, in order, ending with the final one. */
  chain: string[];
  finalUrl: string;
  status: number;
  contentType: string;
  body: string;
}

export interface SafeFetchOptions {
  maxRedirects?: number;
  maxBytes?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/**
 * Fetches a public web page, following redirects manually so that every hop is
 * validated. Reads at most `maxBytes` of the body.
 */
export async function safeFetch(
  startUrl: string,
  { maxRedirects = 5, maxBytes = 2_000_000, timeoutMs = 8_000, signal }: SafeFetchOptions = {},
): Promise<SafeFetchResult> {
  const chain: string[] = [];
  let url = new URL(startUrl);
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    assertAllowedUrl(url);
    chain.push(url.toString());

    const res = await fetch(url, {
      dispatcher: agent,
      redirect: "manual",
      signal: combined,
      headers: {
        "user-agent": USER_AGENT,
        accept: "text/html,application/xhtml+xml,application/javascript;q=0.9,*/*;q=0.5",
      },
    });

    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      await res.body?.cancel();
      url = new URL(res.headers.get("location")!, url);
      continue;
    }

    const body = await readLimited(res.body as ReadableStream<Uint8Array> | null, maxBytes);
    return {
      chain,
      finalUrl: url.toString(),
      status: res.status,
      contentType: res.headers.get("content-type") ?? "",
      body,
    };
  }

  throw new BlockedRequestError(`Too many redirects (more than ${maxRedirects}).`);
}

async function readLimited(
  stream: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<string> {
  if (!stream) return "";
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await reader.cancel().catch(() => {});
  const buf = Buffer.concat(chunks.map((c) => Buffer.from(c)));
  return buf.subarray(0, maxBytes).toString("utf8");
}
