"use client";

import { useMemo, useSyncExternalStore } from "react";
import type { UserKeys } from "@/lib/types";

const STORAGE_KEY = "analytics-scout:keys";

const FIELDS: { id: keyof UserKeys; name: string; href: string; note: string }[] = [
  {
    id: "dnslytics",
    name: "DNSlytics",
    href: "https://dnslytics.com/api",
    note: "Reverse Analytics and AdSense lookups (Premium credits).",
  },
  {
    id: "netlas",
    name: "Netlas",
    href: "https://app.netlas.io/",
    note: "Searches page bodies. Free personal key available.",
  },
  {
    id: "shodan",
    name: "Shodan",
    href: "https://account.shodan.io/",
    note: "Searches page HTML. Uses query credits.",
  },
];

const CHANGE_EVENT = "analytics-scout:keys-changed";

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

/**
 * Keys are kept in sessionStorage, which the browser clears when the tab closes, unless
 * the user chooses to remember them on this device, which moves them to localStorage.
 */
function readRaw(): string {
  return (
    window.localStorage.getItem(STORAGE_KEY) ?? window.sessionStorage.getItem(STORAGE_KEY) ?? "{}"
  );
}

function isRemembered(): boolean {
  return window.localStorage.getItem(STORAGE_KEY) !== null;
}

function writeRaw(raw: string | null, remember: boolean) {
  window.localStorage.removeItem(STORAGE_KEY);
  window.sessionStorage.removeItem(STORAGE_KEY);
  if (raw !== null) {
    (remember ? window.localStorage : window.sessionStorage).setItem(STORAGE_KEY, raw);
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** The user's own API keys, kept in this browser. */
export function useUserKeys(): UserKeys {
  const raw = useSyncExternalStore(subscribe, readRaw, () => "{}");
  return useMemo(() => {
    try {
      return JSON.parse(raw) as UserKeys;
    } catch {
      return {};
    }
  }, [raw]);
}

export function KeysPanel({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const keys = useUserKeys();
  const remembered = useSyncExternalStore(subscribe, isRemembered, () => false);
  const count = Object.values(keys).filter(Boolean).length;

  const update = (id: keyof UserKeys, value: string) =>
    writeRaw(JSON.stringify({ ...keys, [id]: value.trim() || undefined }), remembered);

  const forget = () => writeRaw(null, false);

  return (
    <div className="rounded-lg border border-border bg-surface">
      <button
        type="button"
        onClick={() => onOpenChange(!open)}
        aria-expanded={open}
        className="flex w-full items-center justify-between px-4 py-3 text-left text-sm"
      >
        <span>
          <span className="font-medium">Your own API keys</span>{" "}
          <span className="text-muted">
            {count ? `· ${count} added` : "· optional, for better coverage"}
          </span>
        </span>
        <span className="text-muted">{open ? "Hide" : "Show"}</span>
      </button>
      {open && (
        <div className="space-y-4 border-t border-border px-4 py-4">
          <p className="text-sm text-muted">
            Keys are kept in this browser until you close the tab, unless you choose to remember
            them. They are sent to our server only when you check a scan&apos;s IDs with them, are
            never logged or stored there, and their results are never cached or shown to anyone
            else.
          </p>
          {FIELDS.map((f) => (
            <label key={f.id} className="block text-sm">
              <span className="flex items-baseline justify-between gap-3">
                <span className="font-medium">{f.name}</span>
                <a href={f.href} target="_blank" rel="noreferrer" className="text-xs text-accent">
                  Get a key
                </a>
              </span>
              <span className="mb-1 block text-xs text-muted">{f.note}</span>
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={keys[f.id] ?? ""}
                onChange={(e) => update(f.id, e.target.value)}
                className="w-full rounded-md border border-border bg-background px-3 py-2 font-mono text-sm outline-none focus:border-accent"
              />
            </label>
          ))}
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={remembered}
              onChange={(e) => writeRaw(readRaw(), e.target.checked)}
            />
            Remember keys on this device
          </label>
          <button
            type="button"
            onClick={forget}
            disabled={!count}
            className="text-sm text-danger disabled:opacity-40"
          >
            Forget all keys
          </button>
        </div>
      )}
    </div>
  );
}
