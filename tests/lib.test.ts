import { afterEach, describe, expect, it, vi } from "vitest";
import { InvalidDomainError, normalizeTargetDomain, registrableDomain } from "../src/lib/domain";
import { pickInternalLinks } from "../src/lib/extract";
import { parseHackertarget } from "../src/lib/providers/hackertarget-parse";
import { missingProtections } from "../src/lib/protection";
import { describeHttpError } from "../src/lib/providers";
import { summarizeScan, buildCsv, describeLookups } from "../src/lib/results";
import { isPublicAddress } from "../src/lib/safe-fetch";
import { findTrackingIds, isTrackingId } from "../src/lib/tracking-ids";

describe("normalizeTargetDomain", () => {
  it("reduces URLs to a lowercase hostname and keeps subdomains", () => {
    expect(normalizeTargetDomain("https://www.Example.com/pricing?x=1")).toBe("www.example.com");
    expect(normalizeTargetDomain("shop.example.co.uk")).toBe("shop.example.co.uk");
    expect(normalizeTargetDomain("  example.com.  ")).toBe("example.com");
  });

  it.each(["", "localhost", "127.0.0.1", "[::1]", "intranet", "foo.internal", "ftp://example.com", "a.local"])(
    "rejects %s",
    (input) => {
      expect(() => normalizeTargetDomain(input)).toThrow(InvalidDomainError);
    },
  );
});

describe("isPublicAddress", () => {
  it.each(["10.0.0.1", "127.0.0.1", "169.254.169.254", "192.168.1.1", "::1", "fc00::1", "::ffff:127.0.0.1", "100.64.0.1", "0.0.0.0"])(
    "blocks %s",
    (ip) => expect(isPublicAddress(ip)).toBe(false),
  );
  it.each(["8.8.8.8", "2606:4700:4700::1111"])("allows %s", (ip) =>
    expect(isPublicAddress(ip)).toBe(true),
  );
});

describe("findTrackingIds", () => {
  it("finds the Google family and ignores look-alikes", () => {
    const html = `
      gtag('config', 'G-ABC123XYZ9'); ga('create', 'UA-1234567-2');
      <script src="https://www.googletagmanager.com/gtm.js?id=GTM-P24PF4B"></script>
      gtag('config','AW-123456789'); data-ad-client="ca-pub-1234567890123456"
      GT-K8Z2PQ4M DC-1234567 G-SHOCKWATCH xUA-1234567-1 GTM-ABCDEFG`;
    const ids = Object.fromEntries(findTrackingIds(html).map((m) => [m.id, m.kind]));
    expect(ids).toEqual({
      "UA-1234567-2": "universal-analytics",
      "G-ABC123XYZ9": "ga4",
      "GT-K8Z2PQ4M": "google-tag",
      "GTM-P24PF4B": "tag-manager",
      "AW-123456789": "google-ads",
      "DC-1234567": "floodlight",
      "ca-pub-1234567890123456": "adsense",
    });
  });
});

describe("parseHackertarget", () => {
  it("parses tab-separated results", () => {
    expect(parseHackertarget("b.example.org\tgtm\na.example.com\tgtm\n")).toEqual({
      status: "ok",
      domains: ["a.example.com", "b.example.org"],
    });
  });
  it("detects quota and errors", () => {
    expect(parseHackertarget("API count exceeded - Increase Quota with Membership").status).toBe("quota");
    expect(parseHackertarget("error check your search parameter").status).toBe("error");
  });
});

describe("pickInternalLinks", () => {
  it("prefers priority paths, stays on the same site and skips assets", () => {
    const html = `
      <a href="/blog/post">Blog</a><a href="https://other.com/contact">x</a>
      <a href="/contact">Contact</a><a href="/file.pdf">pdf</a>
      <a href="https://shop.example.com/cart">Cart</a><a href="mailto:a@b.c">m</a>
      <a href="/">Home</a>`;
    expect(pickInternalLinks(html, new URL("https://www.example.com/"))).toEqual([
      "https://www.example.com/contact",
      "https://shop.example.com/cart",
      "https://www.example.com/blog/post",
    ]);
  });
});

describe("hosted domains", () => {
  it.each(["foo.github.io", "shop.myshopify.com", "x.blogspot.com", "app.vercel.app", "github.io"])(
    "accepts %s",
    (d) => expect(normalizeTargetDomain(d)).toBe(d),
  );
  it("treats different tenants of a shared host as different sites", () => {
    expect(registrableDomain("a.github.io")).not.toBe(registrableDomain("b.github.io"));
    expect(registrableDomain("github.io")).not.toBe(registrableDomain("vercel.app"));
    expect(registrableDomain("www.example.com")).toBe(registrableDomain("example.com"));
  });
});

describe("letters-only Container IDs", () => {
  it.each([
    `<script src="https://www.googletagmanager.com/gtm.js?id=GTM-ABCDEFG"></script>`,
    `<iframe src="https://www.googletagmanager.com/ns.html?id=GTM-ABCDEFG"></iframe>`,
    `(window,document,'script','dataLayer','GTM-ABCDEFG');`,
    `{"gtmId":"GTM-ABCDEFG"}`,
  ])("finds the ID in %s", (html) => {
    expect(findTrackingIds(html)).toEqual([{ id: "GTM-ABCDEFG", kind: "tag-manager" }]);
  });
  it("ignores ordinary words", () => {
    expect(findTrackingIds("Our GTM-STRATEGY for 'GTM-TEAMS'")).toEqual([]);
  });
});

describe("isTrackingId", () => {
  it("accepts whole IDs only", () => {
    expect(isTrackingId("UA-1234567-2")).toBe(true);
    expect(isTrackingId("GTM-ABCDEFG")).toBe(true);
    expect(isTrackingId('UA-1234567-2" OR port:22')).toBe(false);
    expect(isTrackingId("example.com")).toBe(false);
  });
});

describe("hostile pages", () => {
  const base = new URL("https://example.com/");
  it.each([
    ["unclosed tags", "<a "],
    ["unclosed hrefs", "<a href='"],
    ["repeated attributes", "<a x href "],
    ["spaces", "<a href          "],
  ])("handles 2 MB of %s quickly", (_, unit) => {
    const html = unit.repeat(2_000_000 / unit.length);
    const start = performance.now();
    pickInternalLinks(html, base);
    findTrackingIds(html);
    expect(performance.now() - start).toBeLessThan(1_000);
  });
  it("reads unquoted hrefs and ignores data-href", () => {
    expect(pickInternalLinks(`<a class=x href=/a>A</a><a data-href="/b">B</a>`, base)).toEqual([
      "https://example.com/a",
    ]);
  });
});

describe("HackerTarget responses", () => {
  it("separates an empty result from a broken response", () => {
    expect(parseHackertarget("no results found")).toEqual({ status: "ok", domains: [] });
    expect(parseHackertarget("<html>502 Bad Gateway</html>").status).toBe("error");
    expect(parseHackertarget("").status).toBe("error");
  });
});

describe("missingProtections", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("requires Turnstile and Redis in production only", () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "");
    vi.stubEnv("VERCEL_ENV", "production");
    expect(missingProtections()).toEqual(["Turnstile", "Upstash Redis"]);
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(missingProtections()).toEqual([]);
  });
});

describe("summarizeScan", () => {
  const extraction = {
    targetDomain: "example.com",
    redirectChain: [],
    finalDomain: "www.example.com",
    pages: [{ url: "https://www.example.com/", status: 200 }],
    trackingIds: [
      { id: "AW-123456789", kind: "google-ads" as const, sightings: [] },
      { id: "G-ABC123XYZ9", kind: "ga4" as const, sightings: [] },
      { id: "UA-1234567-2", kind: "universal-analytics" as const, sightings: [] },
    ],
    omittedTrackingIds: 0,
    unreadContainers: 0,
  };
  const lookup = (trackingId: string, domains: string[]) => ({
    provider: "hackertarget" as const,
    trackingId,
    status: "ok" as const,
    domains,
  });
  const lookups = [
    lookup("G-ABC123XYZ9", ["a.org", "both.org", "shop.example.com"]),
    lookup("UA-1234567-2", ["both.org"]),
  ];

  it("ranks domains by shared IDs and separates the target's own site", () => {
    const s = summarizeScan(extraction, lookups);
    expect(s.related.map((r) => [r.domain, r.trackingIds.length])).toEqual([
      ["both.org", 2],
      ["a.org", 1],
    ]);
    expect(s.sameSite.map((r) => r.domain)).toEqual(["shop.example.com"]);
    expect(s.trackingIds.map((t) => t.relatedCount)).toEqual([2, 1, 0]);
    expect(s.unsupported.map((t) => t.id)).toEqual(["AW-123456789"]);
  });

  it("exports one row per ID and domain", () => {
    expect(buildCsv(extraction, lookups).split("\n")).toHaveLength(6);
  });
});

describe("keyed lookup outcomes", () => {
  const r = (trackingId: string, status: "ok" | "error", domains: string[], message?: string) => ({
    provider: "shodan" as const,
    trackingId,
    status,
    domains,
    message,
  });
  it("says what was found or why lookups failed", () => {
    const say = (...lookups: ReturnType<typeof r>[]) => describeLookups(lookups, ["shodan", "netlas"]);
    expect(say(r("a", "ok", []))).toEqual(["Shodan: no domains found."]);
    expect(say(r("a", "ok", ["x.org"]), r("b", "error", [], "Timed out"))).toEqual([
      "Shodan: 1 domain found. 1 of 2 lookups failed: Timed out.",
    ]);
    expect(say(r("a", "error", [], "HTTP 500"), r("b", "error", [], "HTTP 500"))).toEqual([
      "Shodan: every lookup failed. HTTP 500.",
    ]);
  });
  it("recognizes rejected keys", () => {
    const netlas = '{"detail":"Request had invalid authorization credentials: API key not found"}';
    expect(describeHttpError(400, netlas)).toBe("The API key was rejected");
    expect(describeHttpError(400, "bad query")).toBe("HTTP 400");
    expect(describeHttpError(403, "")).toContain("plan");
  });
});
