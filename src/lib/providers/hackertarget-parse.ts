import type { LookupStatus } from "../types";

/** HackerTarget's analytics lookup supports these Tracking ID prefixes. */
export const HACKERTARGET_PREFIXES = ["UA-", "G-", "GTM-", "ca-pub-"];

export function hackertargetSupports(trackingId: string): boolean {
  return HACKERTARGET_PREFIXES.some((p) => trackingId.startsWith(p));
}

export function hackertargetUrl(trackingId: string): string {
  return `https://api.hackertarget.com/analyticslookup/?q=${encodeURIComponent(trackingId)}`;
}

const HOSTNAME = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

export function looksLikeHostname(s: string): boolean {
  return HOSTNAME.test(s);
}

/**
 * Parses HackerTarget's plain-text response: one "hostname<TAB>label" line per
 * result, or a one-line message. Anything unrecognized is an error, so that a broken
 * response is never reported or cached as "no Related Domains".
 */
export function parseHackertarget(text: string): {
  status: LookupStatus;
  domains: string[];
  message?: string;
} {
  const trimmed = text.trim();
  if (/api count exceeded|quota/i.test(trimmed)) {
    return { status: "quota", domains: [], message: "Free daily quota exhausted" };
  }
  if (/^error/i.test(trimmed)) {
    return { status: "error", domains: [], message: trimmed.slice(0, 200) };
  }
  const domains = new Set<string>();
  for (const line of trimmed.split(/\r?\n/)) {
    const host = line.split(/[\t,\s]/)[0]?.trim().toLowerCase();
    if (host && looksLikeHostname(host)) domains.add(host);
  }
  if (!domains.size && !/^no (results|records) found/i.test(trimmed)) {
    return { status: "error", domains: [], message: "Unexpected response" };
  }
  return { status: "ok", domains: [...domains].sort() };
}
