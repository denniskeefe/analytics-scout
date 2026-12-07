export type TrackingIdKind =
  | "universal-analytics"
  | "ga4"
  | "google-tag"
  | "tag-manager"
  | "google-ads"
  | "floodlight"
  | "adsense";

export const TRACKING_ID_LABELS: Record<TrackingIdKind, string> = {
  "universal-analytics": "Universal Analytics",
  ga4: "Google Analytics 4",
  "google-tag": "Google tag",
  "tag-manager": "Tag Manager Container",
  "google-ads": "Google Ads",
  floodlight: "Floodlight",
  adsense: "AdSense",
};

const B = "(?<![A-Za-z0-9_-])";
const E = "(?![A-Za-z0-9_])";

const PATTERNS: { kind: TrackingIdKind; re: RegExp; valid?: (id: string) => boolean }[] = [
  { kind: "universal-analytics", re: new RegExp(`${B}UA-\\d{4,10}-\\d{1,4}${E}`, "g") },
  // GA4 / Google tag IDs are uppercase alphanumerics; requiring a digit avoids
  // matching ordinary words such as "G-SHOCK".
  { kind: "ga4", re: new RegExp(`${B}G-[A-Z0-9]{8,12}${E}`, "g"), valid: hasDigit },
  { kind: "google-tag", re: new RegExp(`${B}GT-[A-Z0-9]{6,12}${E}`, "g"), valid: hasDigit },
  { kind: "tag-manager", re: new RegExp(`${B}GTM-[A-Z0-9]{4,10}${E}`, "g"), valid: hasDigit },
  { kind: "google-ads", re: new RegExp(`${B}AW-\\d{6,12}${E}`, "g") },
  { kind: "floodlight", re: new RegExp(`${B}DC-\\d{5,10}${E}`, "g") },
  { kind: "adsense", re: new RegExp(`${B}ca-pub-\\d{10,20}${E}`, "g") },
];

/**
 * Container IDs made only of letters look like ordinary words, so they are accepted
 * only where the surrounding code shows that they are Container IDs.
 */
const CONTAINER_CONTEXT = new RegExp(
  `(?:(?:gtm\\.js|ns\\.html)\\?id=|["']dataLayer["']\\s*,\\s*["']|\\b(?:gtm_?id|container_?id)["']?\\s*[:=]\\s*["'])(GTM-[A-Z0-9]{4,10})${E}`,
  "gi",
);

/** The most Tracking IDs one Scan reports and looks up. */
export const MAX_TRACKING_IDS = 25;

function hasDigit(id: string): boolean {
  return /\d/.test(id.slice(id.indexOf("-") + 1));
}

export interface TrackingIdMatch {
  id: string;
  kind: TrackingIdKind;
}

/** Finds every distinct Tracking ID in a block of HTML or JavaScript. */
export function findTrackingIds(text: string): TrackingIdMatch[] {
  const found = new Map<string, TrackingIdKind>();
  for (const { kind, re, valid } of PATTERNS) {
    for (const m of text.matchAll(re)) {
      if (valid && !valid(m[0])) continue;
      if (!found.has(m[0])) found.set(m[0], kind);
    }
  }
  for (const [, id] of text.matchAll(CONTAINER_CONTEXT)) {
    if (id === id.toUpperCase() && !found.has(id)) found.set(id, "tag-manager");
  }
  return [...found].map(([id, kind]) => ({ id, kind }));
}

/** True when the whole string is a well-formed Tracking ID. */
export function isTrackingId(id: string): boolean {
  return (
    /^GTM-[A-Z0-9]{4,10}$/.test(id) || (id.length <= 30 && findTrackingIds(id).some((m) => m.id === id))
  );
}
