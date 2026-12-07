import { registrableDomain } from "./domain";
import { safeFetch, type SafeFetchResult } from "./safe-fetch";
import { MAX_TRACKING_IDS, findTrackingIds } from "./tracking-ids";
import type { Extraction, FoundTrackingId, PageFetch, Sighting } from "./types";

const MAX_EXTRA_PAGES = 5;
const MAX_CONTAINERS = 5;
const MAX_LINKS_EXAMINED = 1_000;
const MAX_URL_LENGTH = 2_048;
const PRIORITY_PATHS =
  /\/(about|contact|checkout|cart|basket|pricing|plans|signup|sign-up|register|login|shop|store|donate|subscribe)\b/i;
const SKIP_EXTENSIONS =
  /\.(pdf|jpe?g|png|gif|webp|svg|ico|css|js|mjs|json|xml|zip|gz|mp4|mp3|webm|woff2?|ttf|eot)(\?|#|$)/i;

export interface ExtractOptions {
  /** Overall time budget for the extraction phase. */
  budgetMs?: number;
  onStatus?: (message: string) => void;
}

/**
 * Finds the Tracking IDs used by a Target Domain: fetches the homepage (following
 * redirects), up to five internal pages, and every Tag Manager Container found.
 */
export async function extractTrackingIds(
  targetDomain: string,
  { budgetMs = 15_000, onStatus }: ExtractOptions = {},
): Promise<Extraction> {
  const signal = AbortSignal.timeout(budgetMs);
  const ids = new Map<string, FoundTrackingId>();
  const omitted = new Set<string>();
  const pages: PageFetch[] = [];

  const record = (text: string, sighting: Sighting, exclude?: string) => {
    for (const { id, kind } of findTrackingIds(text)) {
      if (id === exclude) continue;
      if (!ids.has(id) && ids.size >= MAX_TRACKING_IDS) {
        omitted.add(id);
        continue;
      }
      const entry = ids.get(id) ?? { id, kind, sightings: [] };
      if (!entry.sightings.some((s) => sameSighting(s, sighting))) entry.sightings.push(sighting);
      ids.set(id, entry);
    }
  };

  onStatus?.(`Fetching ${targetDomain}…`);
  const home = await fetchHomepage(targetDomain, signal);
  pages.push(home.page);

  let redirectChain: string[] = [];
  let finalDomain: string | null = null;

  if (home.result) {
    redirectChain = home.result.chain;
    const finalUrl = new URL(home.result.finalUrl);
    finalDomain = finalUrl.hostname;
    record(home.result.body, { via: "page", url: home.result.finalUrl });

    const links = pickInternalLinks(home.result.body, finalUrl);
    if (links.length) onStatus?.(`Fetching ${links.length} more page(s)…`);
    const extra = await Promise.all(
      links.map(async (url) => {
        try {
          const r = await safeFetch(url, { signal, maxRedirects: 3 });
          record(r.body, { via: "page", url: r.finalUrl });
          return { url: r.finalUrl, status: r.status } satisfies PageFetch;
        } catch (err) {
          return { url, status: null, error: describeError(err) } satisfies PageFetch;
        }
      }),
    );
    pages.push(...extra);
  }

  const allContainers = [...ids.values()].filter((t) => t.kind === "tag-manager").map((t) => t.id);
  const containers = allContainers.slice(0, MAX_CONTAINERS);
  if (containers.length) onStatus?.(`Reading ${containers.length} Tag Manager Container(s)…`);
  await Promise.all(
    containers.map(async (containerId) => {
      const url = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(containerId)}`;
      try {
        const r = await safeFetch(url, { signal, maxBytes: 4_000_000 });
        if (r.status === 200) record(r.body, { via: "container", containerId, url }, containerId);
      } catch {
        // A Container that cannot be read still counts as found on the page.
      }
    }),
  );

  return {
    targetDomain,
    redirectChain,
    finalDomain,
    pages,
    trackingIds: [...ids.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id)),
    omittedTrackingIds: omitted.size,
    unreadContainers: allContainers.length - containers.length,
  };
}

async function fetchHomepage(
  domain: string,
  signal: AbortSignal,
): Promise<{ page: PageFetch; result?: SafeFetchResult }> {
  let lastError = "";
  for (const scheme of ["https", "http"]) {
    const url = `${scheme}://${domain}/`;
    try {
      const result = await safeFetch(url, { signal });
      return { page: { url: result.finalUrl, status: result.status }, result };
    } catch (err) {
      lastError = describeError(err);
    }
  }
  return { page: { url: `https://${domain}/`, status: null, error: lastError } };
}

/**
 * The href of each link in a page. The HTML is untrusted, so both patterns are written
 * to run in linear time: the first consumes whatever it scans, and the second runs only
 * on a short, bounded string.
 */
function* linkTargets(html: string): Generator<string> {
  let examined = 0;
  for (const [, attributes] of html.matchAll(/<a\s([^>]{1,4096})/gi)) {
    if (++examined > MAX_LINKS_EXAMINED) return;
    const m = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(attributes);
    const href = m?.[1] ?? m?.[2] ?? m?.[3];
    if (href && href.length <= MAX_URL_LENGTH) yield href;
  }
}

export function pickInternalLinks(html: string, base: URL): string[] {
  const site = registrableDomain(base.hostname);
  const seen = new Set<string>([normalizeForDedup(base)]);
  const priority: string[] = [];
  const rest: string[] = [];

  for (const href of linkTargets(html)) {
    let url: URL;
    try {
      url = new URL(decodeEntities(href), base);
    } catch {
      continue;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") continue;
    if (registrableDomain(url.hostname) !== site) continue;
    if (SKIP_EXTENSIONS.test(url.pathname)) continue;
    url.hash = "";
    const key = normalizeForDedup(url);
    if (seen.has(key)) continue;
    seen.add(key);
    (PRIORITY_PATHS.test(url.pathname) ? priority : rest).push(url.toString());
  }

  return [...priority, ...rest].slice(0, MAX_EXTRA_PAGES);
}

function normalizeForDedup(url: URL): string {
  return `${url.hostname}${url.pathname.replace(/\/+$/, "")}`.toLowerCase();
}

function decodeEntities(s: string): string {
  return s.replace(/&amp;/g, "&").replace(/&#x2F;/gi, "/").replace(/&#47;/g, "/");
}

function sameSighting(a: Sighting, b: Sighting): boolean {
  return a.via === b.via && a.url === b.url;
}

export function describeError(err: unknown): string {
  if (err instanceof Error) {
    const cause = (err as { cause?: { message?: string; code?: string } }).cause;
    if (err.name === "TimeoutError" || err.name === "AbortError") return "Timed out";
    return cause?.message ?? err.message;
  }
  return String(err);
}
