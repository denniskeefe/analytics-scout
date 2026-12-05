"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { normalizeTargetDomain } from "@/lib/domain";
import { hackertargetUrl, parseHackertarget } from "@/lib/providers/hackertarget-parse";
import type {
  CachedScan,
  Extraction,
  LookupResult,
  ProviderId,
  ScanEvent,
} from "@/lib/types";
import { KeysPanel, useUserKeys } from "./KeysPanel";
import { Results, buildCsv } from "./Results";
import { TURNSTILE_SITE_KEY, Turnstile, type TurnstileHandle } from "./Turnstile";

type Phase = "idle" | "running" | "done";

const lookupKey = (r: Pick<LookupResult, "provider" | "trackingId">) =>
  `${r.provider}:${r.trackingId}`;

export function ScanApp({ initialDomain = "" }: { initialDomain?: string }) {
  const [input, setInput] = useState(initialDomain);
  const keys = useUserKeys();
  const [token, setToken] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [extraction, setExtraction] = useState<Extraction | null>(null);
  const [lookups, setLookups] = useState<Map<string, LookupResult>>(new Map());
  const [providers, setProviders] = useState<ProviderId[]>(["hackertarget"]);
  const [scannedAt, setScannedAt] = useState<string | null>(null);
  const turnstile = useRef<TurnstileHandle>(null);
  const abort = useRef<AbortController | null>(null);

  const putLookup = useCallback((r: LookupResult) => {
    setLookups((prev) => new Map(prev).set(lookupKey(r), r));
  }, []);

  /**
   * When the server's free HackerTarget quota is used up, query HackerTarget from
   * this browser instead, which uses the visitor's own daily allowance. These
   * results are shown only here and never sent back to the shared cache.
   */
  const browserFallback = useCallback(
    async (r: LookupResult) => {
      try {
        const res = await fetch(hackertargetUrl(r.trackingId));
        const parsed = parseHackertarget(await res.text());
        putLookup({
          ...r,
          ...parsed,
          message:
            parsed.status === "quota"
              ? "Free daily quota exhausted for both our server and your network. Try tomorrow or add your own keys."
              : parsed.message,
        });
      } catch {
        putLookup({ ...r, status: "error", message: "Lookup from your browser failed" });
      }
    },
    [putLookup],
  );

  const reset = () => {
    abort.current?.abort();
    setError("");
    setStatus("");
    setExtraction(null);
    setLookups(new Map());
    setScannedAt(null);
  };

  const showCached = useCallback(
    (scan: CachedScan) => {
      setExtraction(scan.extraction);
      setLookups(new Map(scan.lookups.map((l) => [lookupKey(l), { ...l, cached: true }])));
      setProviders(scan.providers);
      setScannedAt(scan.scannedAt);
      setPhase("done");
    },
    [],
  );

  // Permalinks: show the cached Scan, if there is one, without running a new one.
  useEffect(() => {
    if (!initialDomain) return;
    let cancelled = false;
    fetch(`/api/scan?domain=${encodeURIComponent(initialDomain)}`)
      .then((res) => (res.ok ? (res.json() as Promise<CachedScan>) : null))
      .then((scan) => {
        if (scan && !cancelled) showCached(scan);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [initialDomain, showCached]);

  const runScan = async (raw: string) => {
    let domain: string;
    try {
      domain = normalizeTargetDomain(raw);
    } catch (err) {
      setError((err as Error).message);
      return;
    }
    if (TURNSTILE_SITE_KEY && !token) {
      setError("Please complete the verification first.");
      return;
    }

    reset();
    setInput(domain);
    setPhase("running");
    window.history.replaceState(null, "", `/scan/${encodeURIComponent(domain)}`);

    const controller = new AbortController();
    abort.current = controller;
    const usedToken = token;
    turnstile.current?.reset();

    try {
      const res = await fetch("/api/scan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ domain, turnstileToken: usedToken, keys }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `Scan failed (HTTP ${res.status}).`);
      }

      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) if (line.trim()) handle(JSON.parse(line) as ScanEvent);
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") setError((err as Error).message);
    } finally {
      if (abort.current === controller) {
        setPhase("done");
        setStatus("");
      }
    }
  };

  const handle = (event: ScanEvent) => {
    switch (event.type) {
      case "status":
        setStatus(event.message);
        break;
      case "extraction":
        setExtraction(event.extraction);
        break;
      case "lookup":
        putLookup(event.result);
        if (event.result.provider === "hackertarget" && event.result.status === "quota") {
          void browserFallback(event.result);
        }
        break;
      case "done":
        setProviders(event.providers);
        break;
      case "error":
        setError(event.message);
        break;
    }
  };

  const scanAnother = (domain: string) => {
    setInput(domain);
    window.scrollTo({ top: 0, behavior: "smooth" });
    if (!TURNSTILE_SITE_KEY || token) void runScan(domain);
    else setError("Complete the verification, then press Scan.");
  };

  const lookupList = [...lookups.values()];

  const download = (name: string, type: string, content: string) => {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-8">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void runScan(input);
        }}
        className="space-y-4"
      >
        <label htmlFor="domain" className="block text-sm font-medium">
          Domain to scan
        </label>
        <div className="flex gap-2">
          <input
            id="domain"
            name="domain"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="example.com"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            className="min-w-0 flex-1 rounded-md border border-border bg-surface px-3 py-2.5 font-mono outline-none focus:border-accent"
          />
          <button
            type="submit"
            disabled={phase === "running"}
            className="rounded-md bg-accent px-5 py-2.5 font-medium text-white disabled:opacity-50 dark:text-black"
          >
            {phase === "running" ? "Scanning…" : "Scan"}
          </button>
        </div>
        <Turnstile ref={turnstile} onToken={setToken} />
        <KeysPanel />
      </form>

      {error && (
        <p role="alert" className="rounded-md border border-danger/40 px-4 py-3 text-sm text-danger">
          {error}
        </p>
      )}

      {phase === "running" && status && (
        <p aria-live="polite" className="text-sm text-muted">
          {status}
        </p>
      )}

      {extraction && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
            <span className="text-muted">
              {scannedAt ? `Cached result from ${new Date(scannedAt).toLocaleString()}` : ""}
            </span>
            {phase === "done" && (
              <span className="flex gap-4">
                <button
                  type="button"
                  className="text-accent hover:underline"
                  onClick={() =>
                    download(
                      `${extraction.targetDomain}-analytics-scout.csv`,
                      "text/csv",
                      buildCsv(extraction, lookupList),
                    )
                  }
                >
                  Export CSV
                </button>
                <button
                  type="button"
                  className="text-accent hover:underline"
                  onClick={() =>
                    download(
                      `${extraction.targetDomain}-analytics-scout.json`,
                      "application/json",
                      JSON.stringify({ extraction, lookups: lookupList }, null, 2),
                    )
                  }
                >
                  Export JSON
                </button>
              </span>
            )}
          </div>
          <Results
            extraction={extraction}
            lookups={lookupList}
            providersQueried={providers}
            done={phase === "done"}
            onScan={scanAnother}
          />
        </>
      )}
    </div>
  );
}
