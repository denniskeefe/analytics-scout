import { registrableDomain } from "./domain";
import { hackertargetSupports } from "./providers/hackertarget-parse";
import { TRACKING_ID_LABELS, type TrackingIdKind } from "./tracking-ids";
import type { Extraction, FoundTrackingId, LookupResult, ProviderId } from "./types";

export const PROVIDER_NAMES: Record<ProviderId, string> = {
  hackertarget: "HackerTarget",
  dnslytics: "DNSlytics",
  netlas: "Netlas",
  shodan: "Shodan",
};

/** Display order: the kinds that best indicate common ownership come first. */
const KIND_ORDER: TrackingIdKind[] = [
  "universal-analytics",
  "ga4",
  "adsense",
  "tag-manager",
  "google-tag",
  "google-ads",
  "floodlight",
];

export interface RelatedDomain {
  domain: string;
  trackingIds: string[];
  providers: ProviderId[];
}

export interface TrackingIdSummary {
  trackingId: FoundTrackingId;
  results: LookupResult[];
  /** Related Domains that are not part of the Target Domain's own site. */
  relatedCount: number;
}

export interface ScanSummary {
  /** Related Domains on other sites, those sharing the most Tracking IDs first. */
  related: RelatedDomain[];
  /** Hostnames on the Target Domain's own site. */
  sameSite: RelatedDomain[];
  trackingIds: TrackingIdSummary[];
  /** Tracking IDs of kinds that the free Lookup Provider cannot check. */
  unsupported: FoundTrackingId[];
}

export function summarizeScan(extraction: Extraction, lookups: LookupResult[]): ScanSummary {
  const ownSites = new Set(
    [extraction.targetDomain, extraction.finalDomain]
      .filter((d): d is string => !!d)
      .map(registrableDomain),
  );

  const byDomain = new Map<string, { ids: Set<string>; providers: Set<ProviderId> }>();
  const trackingIds = extraction.trackingIds.map((trackingId): TrackingIdSummary => {
    const results = lookups.filter((l) => l.trackingId === trackingId.id);
    const others = new Set<string>();
    for (const r of results) {
      for (const domain of r.domains) {
        const entry = byDomain.get(domain) ?? { ids: new Set(), providers: new Set() };
        entry.ids.add(trackingId.id);
        entry.providers.add(r.provider);
        byDomain.set(domain, entry);
        if (!ownSites.has(registrableDomain(domain))) others.add(domain);
      }
    }
    return { trackingId, results, relatedCount: others.size };
  });

  const all = [...byDomain]
    .map(([domain, e]) => ({ domain, trackingIds: [...e.ids], providers: [...e.providers] }))
    .sort(
      (a, b) =>
        b.trackingIds.length - a.trackingIds.length ||
        b.providers.length - a.providers.length ||
        a.domain.localeCompare(b.domain),
    );
  const isOwn = (r: RelatedDomain) => ownSites.has(registrableDomain(r.domain));

  return {
    related: all.filter((r) => !isOwn(r)),
    sameSite: all.filter(isOwn),
    trackingIds: trackingIds.sort(
      (a, b) =>
        b.relatedCount - a.relatedCount ||
        KIND_ORDER.indexOf(a.trackingId.kind) - KIND_ORDER.indexOf(b.trackingId.kind) ||
        a.trackingId.id.localeCompare(b.trackingId.id),
    ),
    unsupported: extraction.trackingIds.filter((t) => !hackertargetSupports(t.id)),
  };
}

/** One line per provider saying what its lookups found, or why they failed. */
export function describeLookups(lookups: LookupResult[], providers: ProviderId[]): string[] {
  return providers.flatMap((provider) => {
    const results = lookups.filter((l) => l.provider === provider);
    if (!results.length) return [];
    const failed = results.filter((r) => r.status !== "ok");
    const reasons = [...new Set(failed.map((r) => r.message ?? r.status))].join("; ");
    const domains = new Set(results.flatMap((r) => r.domains)).size;
    const name = PROVIDER_NAMES[provider];
    if (failed.length === results.length) return [`${name}: every lookup failed. ${reasons}.`];
    const found = `${name}: ${domains || "no"} ${domains === 1 ? "domain" : "domains"} found`;
    return [
      failed.length
        ? `${found}. ${failed.length} of ${results.length} lookups failed: ${reasons}.`
        : `${found}.`,
    ];
  });
}

export function buildCsv(extraction: Extraction, lookups: LookupResult[]): string {
  const { related, sameSite, trackingIds } = summarizeScan(extraction, lookups);
  const domains = [...related, ...sameSite];
  const rows = [["tracking_id", "type", "related_domain", "reported_by"]];
  for (const { trackingId, results } of trackingIds) {
    const label = TRACKING_ID_LABELS[trackingId.kind];
    const matches = domains.filter((d) => d.trackingIds.includes(trackingId.id));
    if (!matches.length) rows.push([trackingId.id, label, "", ""]);
    for (const { domain } of matches) {
      const reportedBy = results.filter((r) => r.domains.includes(domain));
      rows.push([
        trackingId.id,
        label,
        domain,
        reportedBy.map((r) => PROVIDER_NAMES[r.provider]).join("; "),
      ]);
    }
  }
  return rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(",")).join("\n");
}
