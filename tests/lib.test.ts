import { describe, expect, it } from "vitest";
import { InvalidDomainError, normalizeTargetDomain } from "../src/lib/domain";
import { pickInternalLinks } from "../src/lib/extract";
import { parseHackertarget } from "../src/lib/providers/hackertarget-parse";
import { isPublicAddress } from "../src/lib/safe-fetch";
import { findTrackingIds } from "../src/lib/tracking-ids";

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
