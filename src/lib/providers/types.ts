import type { LookupResult, ProviderId } from "../types";

/** An external data source that, given a Tracking ID, returns domains known to use it. */
export interface LookupProvider {
  id: ProviderId;
  name: string;
  /** Free providers run server-side for everyone; others need the user's own key. */
  requiresUserKey: boolean;
  supports(trackingId: string): boolean;
  lookup(trackingId: string, opts: { key?: string; signal?: AbortSignal }): Promise<LookupResult>;
}
