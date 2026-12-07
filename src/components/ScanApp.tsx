"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { normalizeTargetDomain } from "@/lib/domain";
import { hackertargetUrl, parseHackertarget } from "@/lib/providers/hackertarget-parse";
import type {
  CachedScan,
  Extraction,
  LookupResult,
  ScanEvent,
} from "@/lib/types";
import { KeysPanel, useUserKeys } from "./KeysPanel";
import { PROVIDER_NAMES, buildCsv, describeLookups } from "@/lib/results";
import { Results } from "./Results";
import { TURNSTILE_SITE_KEY, Turnstile, type TurnstileHandle } from "./Turnstile";

type Phase = "idle" | "running" | "done";

/** Whether a permalink's cached Scan has been found. */
type Permalink = "none" | "loading" | "missing" | "failed";

function domainError(raw: string): string {
  try {
    normalizeTargetDomain(raw);
    return "";
  } catch (err) {
    return (err as Error).message;
  }
}

/** Reads a newline-delimited JSON response, or throws the error the server sent. */
async function readEvents(res: Response, handle: (event: ScanEvent) => void) {
  if (!res.ok || !res.body) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Request failed (HTTP ${res.status}).`);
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
}

const lookupKey = (r: Pick<LookupResult, "provider" | "trackingId">) =>
  `${r.provider}:${r.trackingId}`;

export function ScanApp({ initialDomain = "" }: { initialDomain?: string }) {
  const [input, setInput] = useState(initialDomain);
  const keys = useUserKeys();
  const [token, setToken] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [status, setStatus] = useState("");
  const initialError = initialDomain ? domainError(initialDomain) : "";
  const [error, setError] = useState(initialError);
  const [permalink, setPermalink] = useState<Permalink>(
    initialDomain && !initialError ? "loading" : "none",
  );
  const [keysOpen, setKeysOpen] = useState(false);
  const [checkingKeys, setCheckingKeys] = useState(false);
  const [keysError, setKeysError] = useState("");
  const [waitingFor, setWaitingFor] = useState<"scan" | "lookup" | null>(null);
  const [extraction, setExtraction] = useState<Extraction | null>(null);
  const [lookups, setLookups] = useState<Map<string, LookupResult>>(new Map());
  const [scannedAt, setScannedAt] = useState<string | null>(null);
  const turnstile = useRef<TurnstileHandle>(null);
  const verification = useRef<HTMLDivElement>(null);
  const pending = useRef<((token: string) => void) | null>(null);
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
        if (!res.ok && res.status !== 429) throw new Error(`HTTP ${res.status}`);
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
    setPermalink("none");
    setCheckingKeys(false);
    setKeysError("");
  };

  /**
   * Runs an action that needs a Turnstile token. Tokens are single-use, so one is often
   * not ready; the action then waits and starts when the user completes the check.
   */
  const withToken = (kind: "scan" | "lookup", action: (token: string | null) => void) => {
    pending.current = null;
    setWaitingFor(null);
    if (!TURNSTILE_SITE_KEY || token) {
      action(token);
      return;
    }
    pending.current = action;
    setWaitingFor(kind);
    verification.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const handleToken = (next: string | null) => {
    setToken(next);
    const action = pending.current;
    if (!next || !action) return;
    pending.current = null;
    setWaitingFor(null);
    // Deferred because the action resets the widget, which is still in its callback.
    setTimeout(() => action(next), 0);
  };

  const showCached = useCallback(
    (scan: CachedScan) => {
      setExtraction(scan.extraction);
      setLookups(new Map(scan.lookups.map((l) => [lookupKey(l), { ...l, cached: true }])));
      setScannedAt(scan.scannedAt);
      setPermalink("none");
      setPhase("done");
    },
    [],
  );

  // Permalinks: show the cached Scan, if there is one, without running a new one.
  useEffect(() => {
    if (!initialDomain || initialError) return;
    let cancelled = false;
    fetch(`/api/scan?domain=${encodeURIComponent(initialDomain)}`)
      .then((res) => {
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<CachedScan>;
      })
      .then((scan) => {
        // A Scan started in the meantime takes precedence over the cached one.
        if (cancelled || abort.current) return;
        if (scan) showCached(scan);
        else setPermalink("missing");
      })
      .catch(() => {
        if (!cancelled && !abort.current) setPermalink("failed");
      });
    return () => {
      cancelled = true;
    };
  }, [initialDomain, initialError, showCached]);

  const requestScan = (raw: string) => {
    let domain: string;
    try {
      domain = normalizeTargetDomain(raw);
    } catch (err) {
      setError((err as Error).message);
      return;
    }
    setError("");
    withToken("scan", (usedToken) => void runScan(domain, usedToken));
  };

  const runScan = async (domain: string, usedToken: string | null) => {
    reset();
    setInput(domain);
    setPhase("running");
    window.history.replaceState(null, "", `/scan/${encodeURIComponent(domain)}`);

    const controller = new AbortController();
    abort.current = controller;
    turnstile.current?.reset();

    try {
      const res = await fetch("/api/scan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ domain, turnstileToken: usedToken }),
        signal: controller.signal,
      });
      await readEvents(res, handle);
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
      case "error":
        setError(event.message);
        break;
    }
  };

  const keyedProviders = (["dnslytics", "netlas", "shodan"] as const).filter((id) => keys[id]);

  const checkWithKeys = async (trackingIds: string[], usedToken: string | null) => {
    const controller = new AbortController();
    abort.current = controller;
    setKeysError("");
    setCheckingKeys(true);
    turnstile.current?.reset();
    try {
      const res = await fetch("/api/lookup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          trackingIds,
          turnstileToken: usedToken,
          keys,
        }),
        signal: controller.signal,
      });
      await readEvents(res, (event) => {
        if (event.type === "error") setKeysError(event.message);
        else handle(event);
      });
    } catch (err) {
      if ((err as Error).name !== "AbortError") setKeysError((err as Error).message);
    } finally {
      if (abort.current === controller) {
        setCheckingKeys(false);
        setStatus("");
      }
    }
  };

  const openKeys = () => {
    setKeysOpen(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const scanAnother = (domain: string) => {
    setInput(domain);
    window.scrollTo({ top: 0, behavior: "smooth" });
    requestScan(domain);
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
          requestScan(input);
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
        <div ref={verification} className="space-y-2">
          <Turnstile ref={turnstile} onToken={handleToken} />
          {waitingFor && (
            <p role="status" className="text-sm text-warn">
              Complete the check above and your {waitingFor} will start automatically.
            </p>
          )}
        </div>
        <KeysPanel open={keysOpen} onOpenChange={setKeysOpen} />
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

      {permalink === "loading" && (
        <p className="text-sm text-muted">Checking for a saved result…</p>
      )}
      {(permalink === "missing" || permalink === "failed") && (
        <p className="rounded-lg border border-border bg-surface p-4 text-sm">
          {permalink === "missing"
            ? `There is no saved result for ${initialDomain}. Results are kept for 24 hours.`
            : `The saved result for ${initialDomain} couldn't be loaded.`}{" "}
          Press Scan to run a new one.
        </p>
      )}

      {extraction && (
        <div className="space-y-3">
          {scannedAt && (
            <p className="text-sm text-muted">
              Saved result from {new Date(scannedAt).toLocaleString()}
            </p>
          )}
          <Results
            extraction={extraction}
            lookups={lookupList}
            running={phase === "running"}
            onScan={scanAnother}
            actions={
              phase === "done" && (
                <span className="flex gap-4 text-sm">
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
              )
            }
            keyedLookup={
              keyedProviders.length ? (
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      const ids = extraction.trackingIds.map((t) => t.id);
                      withToken("lookup", (usedToken) => void checkWithKeys(ids, usedToken));
                    }}
                    disabled={checkingKeys}
                    className="rounded-md bg-accent px-4 py-2 font-medium text-white disabled:opacity-50 dark:text-black"
                  >
                    {checkingKeys
                      ? "Checking…"
                      : `Check with ${keyedProviders.map((p) => PROVIDER_NAMES[p]).join(", ")}`}
                  </button>
                  <span className="text-muted">
                    Uses up to {extraction.trackingIds.length} queries on each account.
                  </span>
                  <div aria-live="polite" className="w-full space-y-1">
                    {keysError && <p className="text-danger">{keysError}</p>}
                    {!checkingKeys &&
                      describeLookups(lookupList, keyedProviders).map((line) => (
                        <p key={line}>{line}</p>
                      ))}
                  </div>
                </div>
              ) : (
                <button type="button" onClick={openKeys} className="text-accent hover:underline">
                  Add API keys
                </button>
              )
            }
          />
        </div>
      )}
    </div>
  );
}
