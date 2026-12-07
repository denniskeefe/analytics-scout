"use client";

import { useMemo, useState, type ReactNode } from "react";
import { hackertargetSupports } from "@/lib/providers/hackertarget-parse";
import {
  PROVIDER_NAMES,
  summarizeScan,
  type RelatedDomain,
  type TrackingIdSummary,
} from "@/lib/results";
import { TRACKING_ID_LABELS } from "@/lib/tracking-ids";
import type { Extraction, LookupResult } from "@/lib/types";

const DOMAINS_SHOWN = 50;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function Results({
  extraction,
  lookups,
  running,
  actions,
  keyedLookup,
  onScan,
}: {
  extraction: Extraction;
  lookups: LookupResult[];
  /** True while the Scan itself is still looking up Related Domains. */
  running: boolean;
  actions: ReactNode;
  /** Offers lookups with the user's own API keys. */
  keyedLookup: ReactNode;
  onScan: (domain: string) => void;
}) {
  const summary = useMemo(() => summarizeScan(extraction, lookups), [extraction, lookups]);
  const { related, sameSite, trackingIds, unsupported } = summary;
  const homepage = extraction.pages[0];
  const loaded = homepage?.status != null;

  if (!loaded) {
    return (
      <p role="alert" className="rounded-lg border border-danger/40 p-4 text-sm text-danger">
        Couldn&apos;t load {extraction.targetDomain}
        {homepage?.error ? `: ${homepage.error}` : "."}
      </p>
    );
  }

  const unsupportedKinds = [...new Set(unsupported.map((t) => TRACKING_ID_LABELS[t.kind]))];

  return (
    <div className="space-y-6">
      <section className="space-y-3 rounded-lg border border-border bg-surface p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 className="text-lg font-semibold">
            {plural(trackingIds.length, "Tracking ID")} found,{" "}
            {running ? "looking up Related Domains…" : plural(related.length, "Related Domain")}
          </h2>
          {actions}
        </div>
        <ScanDetails extraction={extraction} />
        {trackingIds.length === 0 && (
          <p className="text-sm text-muted">
            No Google Tracking IDs were found in the pages fetched. Some sites only load their Tags
            after cookie consent or through JavaScript this tool doesn&apos;t run.
          </p>
        )}
        {extraction.omittedTrackingIds > 0 && (
          <p className="text-sm text-warn">
            This site has an unusually large number of Tracking IDs.{" "}
            {plural(extraction.omittedTrackingIds, "more ID was", "more IDs were")} left out.
          </p>
        )}
        {extraction.unreadContainers > 0 && (
          <p className="text-sm text-warn">
            {plural(extraction.unreadContainers, "Container was", "Containers were")} not read
            because the site has too many.
          </p>
        )}
      </section>

      {trackingIds.length > 0 && (
        <>
          <section className="space-y-3">
            <h2 className="font-semibold">Related Domains</h2>
            {related.length > 0 ? (
              <DomainList domains={related} onScan={onScan} />
            ) : (
              <p className="text-sm text-muted">
                {running
                  ? "Looking up…"
                  : "None found. That doesn't mean these IDs are unique to this site, because provider coverage is limited."}
              </p>
            )}
            {sameSite.length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer text-muted">
                  {plural(sameSite.length, "hostname")} on the same site
                </summary>
                <div className="mt-2">
                  <DomainList domains={sameSite} />
                </div>
              </details>
            )}
          </section>

          {!running && (
            <section className="space-y-3 rounded-lg border border-border bg-surface p-4 text-sm">
              <p>
                {unsupported.length > 0
                  ? `The free provider can't check ${unsupported.length} of these ${trackingIds.length} IDs (${unsupportedKinds.join(", ")}). Your own API keys can cover more.`
                  : "Your own API keys can check these IDs with more providers."}
              </p>
              {keyedLookup}
            </section>
          )}

          <section className="space-y-3">
            <h2 className="font-semibold">Tracking IDs</h2>
            <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
              {trackingIds.map((t) => (
                <TrackingIdRow key={t.trackingId.id} summary={t} running={running} />
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}

function ScanDetails({ extraction }: { extraction: Extraction }) {
  const { targetDomain, finalDomain, pages, redirectChain } = extraction;
  const fetched = pages.filter((p) => p.status != null).length;
  return (
    <details className="text-sm text-muted">
      <summary className="cursor-pointer break-words">
        <span className="font-mono">{targetDomain}</span>
        {finalDomain && finalDomain !== targetDomain && (
          <>
            {" "}
            → <span className="font-mono">{finalDomain}</span>
          </>
        )}
        {" · "}
        {fetched} of {plural(pages.length, "page")} fetched
      </summary>
      <ul className="mt-2 space-y-1 font-mono text-xs break-all">
        {redirectChain.slice(0, -1).map((url, i) => (
          <li key={`redirect-${i}`}>{url} (redirected)</li>
        ))}
        {pages.map((p, i) => (
          <li key={`page-${i}`}>
            {p.url} ({p.status ?? p.error ?? "failed"})
          </li>
        ))}
      </ul>
    </details>
  );
}

function DomainList({
  domains,
  onScan,
}: {
  domains: RelatedDomain[];
  onScan?: (domain: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? domains : domains.slice(0, DOMAINS_SHOWN);
  return (
    <>
      <ul className="divide-y divide-border rounded-lg border border-border bg-surface text-sm">
        {shown.map((r) => (
          <li key={r.domain} className="flex items-start justify-between gap-4 px-4 py-3">
            <div className="min-w-0 space-y-1">
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-mono break-all">{r.domain}</span>
                {r.trackingIds.length > 1 && (
                  <span className="rounded bg-accent-soft px-1.5 py-0.5 text-xs text-accent">
                    shares {r.trackingIds.length} IDs
                  </span>
                )}
              </p>
              <p className="text-xs break-words text-muted">
                <span className="font-mono">{r.trackingIds.join(", ")}</span> · reported by{" "}
                {r.providers.map((p) => PROVIDER_NAMES[p]).join(", ")}
              </p>
            </div>
            {onScan && (
              <button
                type="button"
                onClick={() => onScan(r.domain)}
                aria-label={`Scan ${r.domain}`}
                className="shrink-0 py-0.5 text-accent hover:underline"
              >
                Scan
              </button>
            )}
          </li>
        ))}
      </ul>
      {shown.length < domains.length && (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="mt-3 text-sm text-accent hover:underline"
        >
          Show all {domains.length}
        </button>
      )}
    </>
  );
}

function TrackingIdRow({
  summary: { trackingId, results, relatedCount },
  running,
}: {
  summary: TrackingIdSummary;
  running: boolean;
}) {
  const problems = results.filter((r) => r.status !== "ok");
  const checked = results.some((r) => r.status === "ok");

  let outcome: string;
  if (relatedCount > 0) outcome = `${relatedCount} related`;
  else if (checked) outcome = "None found";
  else if (problems.length) outcome = "Lookup failed";
  else if (running && hackertargetSupports(trackingId.id)) outcome = "Looking up…";
  else outcome = "Not checked";

  return (
    <li className="space-y-1 px-4 py-3 text-sm">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <span className="font-mono font-medium">{trackingId.id}</span>
        <span className="text-xs text-muted">{TRACKING_ID_LABELS[trackingId.kind]}</span>
        <span className={`ml-auto text-xs ${relatedCount > 0 ? "text-accent" : "text-muted"}`}>
          {outcome}
        </span>
      </div>
      {problems.map((r) => (
        <p key={r.provider} className="text-xs text-warn">
          {PROVIDER_NAMES[r.provider]}: {r.message ?? r.status}
        </p>
      ))}
      <details className="text-xs text-muted">
        <summary className="cursor-pointer">
          Found in {plural(trackingId.sightings.length, "place")}
        </summary>
        <ul className="mt-1 space-y-1 font-mono break-all">
          {trackingId.sightings.map((s, i) => (
            <li key={i}>{s.via === "container" ? `inside Container ${s.containerId}` : s.url}</li>
          ))}
        </ul>
      </details>
    </li>
  );
}
