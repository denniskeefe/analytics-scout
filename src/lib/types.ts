import type { TrackingIdKind } from "./tracking-ids";

export type ProviderId = "hackertarget" | "dnslytics" | "netlas" | "shodan";

/** Where a Tracking ID was seen: directly in a page's HTML, or inside a Container. */
export type Sighting =
  | { via: "page"; url: string }
  | { via: "container"; containerId: string; url: string };

export interface FoundTrackingId {
  id: string;
  kind: TrackingIdKind;
  sightings: Sighting[];
}

export interface PageFetch {
  url: string;
  status: number | null;
  error?: string;
}

export interface Extraction {
  targetDomain: string;
  /** The redirect chain for the first page, ending with the final URL. */
  redirectChain: string[];
  finalDomain: string | null;
  pages: PageFetch[];
  trackingIds: FoundTrackingId[];
  /** Distinct Tracking IDs left out because the page had more than the limit. */
  omittedTrackingIds: number;
  /** Containers whose contents were not read because there were more than the limit. */
  unreadContainers: number;
}

export type LookupStatus = "ok" | "quota" | "error" | "unsupported";

export interface LookupResult {
  provider: ProviderId;
  trackingId: string;
  status: LookupStatus;
  domains: string[];
  message?: string;
  /** True when the result came from the shared cache. */
  cached?: boolean;
}

/** Events streamed from /api/scan as newline-delimited JSON. */
export type ScanEvent =
  | { type: "status"; message: string }
  | { type: "extraction"; extraction: Extraction }
  | { type: "lookup"; result: LookupResult }
  | { type: "done"; providers: ProviderId[] }
  | { type: "error"; message: string };

/** The shareable, cacheable part of a Scan: only free, server-side provider results. */
export interface CachedScan {
  extraction: Extraction;
  lookups: LookupResult[];
  providers: ProviderId[];
  scannedAt: string;
}

export type UserKeys = Partial<Record<Exclude<ProviderId, "hackertarget">, string>>;
