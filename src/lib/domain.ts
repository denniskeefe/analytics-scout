import { parse } from "tldts";

export class InvalidDomainError extends Error {}

/**
 * Reduces user input (a URL or hostname) to a lowercase hostname, keeping any
 * subdomain. Rejects anything that is not a public, ICANN-registered domain name.
 */
export function normalizeTargetDomain(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) throw new InvalidDomainError("Enter a domain.");

  let hostname: string;
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
      ? trimmed
      : `http://${trimmed}`;
    const url = new URL(withScheme);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new InvalidDomainError("Only http and https URLs are supported.");
    }
    hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  } catch (err) {
    if (err instanceof InvalidDomainError) throw err;
    throw new InvalidDomainError("That doesn't look like a domain.");
  }

  assertPublicHostname(hostname);
  return hostname;
}

/** Throws unless the hostname is a domain name under a public ICANN suffix. */
export function assertPublicHostname(hostname: string): void {
  const info = parse(hostname);
  if (info.isIp) {
    throw new InvalidDomainError("IP addresses are not supported; enter a domain.");
  }
  if (!info.domain || !info.isIcann || hostname.length > 253) {
    throw new InvalidDomainError("Enter a public domain name, e.g. example.com.");
  }
}

/**
 * The registrable domain (eTLD+1), used to decide whether two hostnames are the same
 * site. Shared hosting suffixes count as suffixes, so a.github.io and b.github.io are
 * different sites. A bare suffix such as github.io is its own site.
 */
export function registrableDomain(hostname: string): string {
  return parse(hostname, { allowPrivateDomains: true }).domain ?? hostname;
}
