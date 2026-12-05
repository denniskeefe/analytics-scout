"use client";

import { useMemo } from "react";
import { registrableDomain } from "@/lib/domain";
import { TRACKING_ID_LABELS } from "@/lib/tracking-ids";
import type { Extraction, FoundTrackingId, LookupResult, ProviderId } from "@/lib/types";

export const PROVIDER_NAMES: Record<ProviderId, string> = {
  hackertarget: "HackerTarget",
  dnslytics: "DNSlytics",
  netlas: "Netlas",
  shodan: "Shodan",
};

interface RelatedDomain {
  domain: string;
  providers: ProviderId[];
}

interface Grouped {
  trackingId: FoundTrackingId;
  results: LookupResult[];
  related: RelatedDomain[];
}

function group(extraction: Extraction, lookups: LookupResult[]): Grouped[] {
  return extraction.trackingIds.map((trackingId) => {
    const results = lookups.filter((l) => l.trackingId === trackingId.id);
    const byDomain = new Map<string, Set<ProviderId>>();
    for (const r of results)
      for (const d of r.domains) byDomain.set(d, (byDomain.get(d) ?? new Set()).add(r.provider));
    const related = [...byDomain]
      .map(([domain, providers]) => ({ domain, providers: [...providers] }))
      .sort((a, b) => b.providers.length - a.providers.length || a.domain.localeCompare(b.domain));
    return { trackingId, results, related };
  });
}

export function buildCsv(extraction: Extraction, lookups: LookupResult[]): string {
  const rows = [["tracking_id", "type", "related_domain", "reported_by"]];
  for (const g of group(extraction, lookups)) {
    if (!g.related.length) rows.push([g.trackingId.id, TRACKING_ID_LABELS[g.trackingId.kind], "", ""]);
    for (const r of g.related)
      rows.push([
        g.trackingId.id,
        TRACKING_ID_LABELS[g.trackingId.kind],
        r.domain,
        r.providers.map((p) => PROVIDER_NAMES[p]).join("; "),
      ]);
  }
  return rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(",")).join("\n");
}

export function Results({
  extraction,
  lookups,
  providersQueried,
  done,
  onScan,
}: {
  extraction: Extraction;
  lookups: LookupResult[];
  providersQueried: ProviderId[];
  done: boolean;
  onScan: (domain: string) => void;
}) {
  const groups = useMemo(() => group(extraction, lookups), [extraction, lookups]);

  // Related Domains that share more than one Tracking ID with the Target Domain.
  const multiId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const g of groups) for (const r of g.related) counts.set(r.domain, (counts.get(r.domain) ?? 0) + 1);
    return new Set([...counts].filter(([, n]) => n > 1).map(([d]) => d));
  }, [groups]);

  const ownSites = new Set(
    [extraction.targetDomain, extraction.finalDomain]
      .filter((d): d is string => !!d)
      .map((d) => registrableDomain(d)),
  );

  const homepage = extraction.pages[0];
  const redirected =
    extraction.finalDomain && extraction.finalDomain !== extraction.targetDomain;

  return (
    <div className="space-y-6">
      <section className="rounded-lg border border-border bg-surface p-4 text-sm">
        <div className="flex flex-wrap gap-x-6 gap-y-1">
          <span>
            <span className="text-muted">Target Domain </span>
            <span className="font-mono">{extraction.targetDomain}</span>
          </span>
          {redirected && (
            <span>
              <span className="text-muted">Redirects to </span>
              <span className="font-mono">{extraction.finalDomain}</span>
            </span>
          )}
          <span className="text-muted">
            {extraction.pages.filter((p) => p.status != null).length} of {extraction.pages.length}{" "}
            page(s) fetched
          </span>
        </div>
        {extraction.redirectChain.length > 1 && (
          <ol className="mt-2 space-y-0.5 font-mono text-xs text-muted">
            {extraction.redirectChain.map((u, i) => (
              <li key={i}>
                {i > 0 && "→ "}
                {u}
              </li>
            ))}
          </ol>
        )}
        {homepage?.status == null && (
          <p className="mt-2 text-danger">
            Couldn&apos;t load the site{homepage?.error ? `: ${homepage.error}` : "."}
          </p>
        )}
      </section>

      {extraction.trackingIds.length === 0 && homepage?.status != null && (
        <p className="rounded-lg border border-border bg-surface p-4 text-sm text-muted">
          No Google Tracking IDs were found in the pages fetched. Some sites only load their Tags
          after cookie consent or through JavaScript this tool doesn&apos;t run.
        </p>
      )}

      {groups.map((g) => (
        <TrackingIdCard
          key={g.trackingId.id}
          group={g}
          done={done}
          providersQueried={providersQueried}
          multiId={multiId}
          ownSites={ownSites}
          onScan={onScan}
        />
      ))}
    </div>
  );
}

function TrackingIdCard({
  group: { trackingId, results, related },
  done,
  providersQueried,
  multiId,
  ownSites,
  onScan,
}: {
  group: Grouped;
  done: boolean;
  providersQueried: ProviderId[];
  multiId: Set<string>;
  ownSites: Set<string | null>;
  onScan: (domain: string) => void;
}) {
  const asked = results.map((r) => r.provider);
  const notAsked = providersQueried.filter((p) => !asked.includes(p));
  const problems = results.filter((r) => r.status !== "ok");
  const pending = !done && results.length === 0;

  return (
    <section className="rounded-lg border border-border bg-surface">
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="font-mono text-base font-semibold">{trackingId.id}</h2>
        <span className="text-xs text-muted">{TRACKING_ID_LABELS[trackingId.kind]}</span>
      </header>

      <div className="space-y-3 px-4 py-3 text-sm">
        <details>
          <summary className="cursor-pointer text-muted">
            Found in {trackingId.sightings.length} place(s)
          </summary>
          <ul className="mt-2 space-y-1 text-xs">
            {trackingId.sightings.map((s, i) => (
              <li key={i} className="font-mono break-all">
                {s.via === "container" ? `inside Container ${s.containerId}` : s.url}
              </li>
            ))}
          </ul>
        </details>

        {problems.map((r) => (
          <p key={r.provider} className="rounded-md bg-warn-soft px-3 py-2 text-xs text-warn">
            {PROVIDER_NAMES[r.provider]}: {r.message ?? r.status}
          </p>
        ))}

        {pending && <p className="text-muted">Looking up…</p>}

        {related.length > 0 ? (
          <ul className="divide-y divide-border">
            {related.map((r) => {
              const own = ownSites.has(registrableDomain(r.domain));
              const strong = multiId.has(r.domain);
              return (
                <li key={r.domain} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <span className="font-mono">{r.domain}</span>
                  {strong && (
                    <span className="rounded bg-accent-soft px-1.5 py-0.5 text-xs text-accent">
                      shares several IDs
                    </span>
                  )}
                  {own && <span className="text-xs text-muted">same site</span>}
                  <span className="text-xs text-muted">
                    {r.providers.map((p) => PROVIDER_NAMES[p]).join(", ")}
                  </span>
                  {!own && (
                    <button
                      type="button"
                      onClick={() => onScan(r.domain)}
                      className="ml-auto text-xs text-accent hover:underline"
                    >
                      Scan this domain
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          !pending &&
          (done || results.length > 0) && (
            <p className="text-muted">
              {asked.length
                ? `No Related Domains found by ${asked.map((p) => PROVIDER_NAMES[p]).join(", ")}. `
                : "No provider checked this type of Tracking ID. "}
              That doesn&apos;t mean the ID is unique to this site; coverage is limited
              {trackingId.kind === "ga4" ? ", especially for GA4 IDs" : ""}. Adding your own API
              keys queries more providers.
            </p>
          )
        )}

        {done && notAsked.length > 0 && related.length > 0 && (
          <p className="text-xs text-muted">
            Not checked by {notAsked.map((p) => PROVIDER_NAMES[p]).join(", ")}.
          </p>
        )}
      </div>
    </section>
  );
}
