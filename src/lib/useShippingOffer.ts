// The delivery offer, on the server clock.
//
// The device clock is not trusted: a shopper whose laptop is an hour out
// would otherwise be told that Same Day has closed, or that it is still
// open. The server sends its own instant with the offer, and the offer is
// anchored the moment it is received: the server instant plus the monotonic
// `performance.now()` reading at receipt. Every deadline after that is
// derived from that anchor alone, so a jump of the device wall clock
// (`Date.now()`) can neither move `now` nor move the re-read schedules. The
// difference between the two clocks is kept only as an informational skew.
//
// The offer is re-read at mount, when the shopper comes back to the tab, and
// at the Kuwait midnight and the configured closing time, so the offer never
// outlives the policy it was read under. Any read that fails — including a
// refetch after a success — fails closed: a stale policy is never offered
// as a price.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { fetchShippingOffer } from "./db";
import { DEFAULT_SHIPPING_POLICY, type ShippingPolicy } from "./shippingPolicy";
import { kuwaitClock, shippingEligibility, type ShippingEligibility } from "./shippingQuote";

export const SHIPPING_OFFER_QUERY_KEY = ["shipping-offer"] as const;

export interface UseShippingOfferOptions {
  /** Set to false to leave the offer alone. */
  enabled?: boolean;
}

/**
 * The cached offer with its monotonic anchor: the server instant in epoch
 * milliseconds and the `performance.now()` reading at the moment the offer
 * was received. `now` is always
 * `serverMs + Math.max(0, perfNow - receivedPerfMs)`, so it moves with the
 * monotonic clock alone. The anchor is taken in the queryFn, at receipt —
 * not when a component later reads the cache — so an offer kept warm in the
 * cache does not age backwards.
 */
export interface AnchoredShippingOffer {
  shippingPolicy: ShippingPolicy;
  serverTime: string;
  serverMs: number;
  receivedPerfMs: number;
}

export interface ShippingOfferState {
  /** The policy on offer, or null while it is still being read — or after any read failure. */
  policy: ShippingPolicy | null;
  /** The server instant the offer was read at, in UTC, or null after a failure. */
  serverTime: string | null;
  /** How far the device clock was from the server clock at receipt, in milliseconds. Informational only: it never moves `now`. */
  skewMs: number;
  /** The current instant, derived from the monotonic anchor. */
  now: Date;
  /** True while the offer is being read for the first time. */
  isPending: boolean;
  /** True when the offer could not be read — including a failed refetch after a success. */
  isError: boolean;
  /** The read error, when the offer could not be read. */
  error: Error | null;
  /** True while any read of the offer is in flight, including a background refetch. */
  isFetching: boolean;
  /** Reads the offer again. */
  refetch: () => void;
}

/**
 * The receipt reading of an offer that reached the cache without an anchor
 * of its own — a direct `queryClient.setQueryData` injection — keyed by the
 * cached object, so a re-render never re-anchors the same cached read and
 * never lets `now` drift.
 */
const fallbackAnchorByData = new WeakMap<object, number>();

/**
 * The anchor of a cached read. A read the queryFn produced carries its own
 * anchor. One injected straight into the cache does not: its instant is
 * parsed here, and its receipt is estimated from when the cache was last
 * updated, then memoized in the WeakMap above. An instant that cannot be
 * parsed has no anchor at all — the caller fails closed.
 */
function anchorFromData(data: unknown, dataUpdatedAt: number): AnchoredShippingOffer | null {
  if (typeof data !== "object" || data === null) return null;
  const d = data as { shippingPolicy?: unknown; serverTime?: unknown; receivedPerfMs?: unknown };
  if (!d.shippingPolicy || typeof d.serverTime !== "string") return null;
  const serverMs = Date.parse(d.serverTime);
  if (!Number.isFinite(serverMs)) return null;
  const policy = d.shippingPolicy as ShippingPolicy;
  if (
    typeof d.receivedPerfMs === "number"
    && Number.isFinite(d.receivedPerfMs)
    && d.receivedPerfMs >= 0
  ) {
    return { shippingPolicy: policy, serverTime: d.serverTime, serverMs, receivedPerfMs: d.receivedPerfMs };
  }
  let received = fallbackAnchorByData.get(data);
  if (received === undefined) {
    received = dataUpdatedAt > 0
      ? Math.max(0, performance.now() - Math.max(0, Date.now() - dataUpdatedAt))
      : performance.now();
    fallbackAnchorByData.set(data, received);
  }
  return { shippingPolicy: policy, serverTime: d.serverTime, serverMs, receivedPerfMs: received };
}

/** The offer from the server, anchored to the monotonic clock on receipt. */
async function fetchAnchoredShippingOffer(): Promise<AnchoredShippingOffer> {
  const offer = await fetchShippingOffer();
  const serverMs = Date.parse(offer.serverTime);
  if (!Number.isFinite(serverMs)) {
    throw new Error("invalid_shipping_offer");
  }
  return {
    ...offer,
    serverMs,
    receivedPerfMs: performance.now(),
  };
}

/**
 * Compares two server instants by their full precision. Returns null when
 * either instant cannot be parsed, so a caller never treats an unreadable
 * clock as an ordering. Equal milliseconds are broken by the fractional
 * digits beyond the millisecond — a sub-millisecond later snapshot still
 * wins.
 */
export function compareServerInstants(a: string, b: string): number | null {
  const aMs = Date.parse(a);
  const bMs = Date.parse(b);
  if (!Number.isFinite(aMs) || !Number.isFinite(bMs)) return null;
  if (aMs !== bMs) return aMs < bMs ? -1 : 1;
  const fraction = (value: string): string => {
    const match = /\.(\d+)(?:Z|[+-]\d{2}:?\d{2})$/.exec(value);
    return match ? match[1] : "";
  };
  const fa = fraction(a);
  const fb = fraction(b);
  const len = Math.max(fa.length, fb.length);
  const pa = fa.padEnd(len, "0");
  const pb = fb.padEnd(len, "0");
  if (pa === pb) return 0;
  return pa < pb ? -1 : 1;
}

/** Milliseconds until the next Kuwait midnight. */
function msToKuwaitMidnight(now: Date): number {
  const clock = kuwaitClock(now);
  return (24 * 3600 - clock.secondsOfDay) * 1000;
}

/** Milliseconds until the next configured closing time in Kuwait. */
function msToCutoff(now: Date, cutoff: string): number {
  const [hours, minutes] = cutoff.split(":");
  const target = Number(hours) * 3600 + Number(minutes) * 60;
  const clock = kuwaitClock(now);
  const delta = target - clock.secondsOfDay;
  return (delta > 0 ? delta : delta + 24 * 3600) * 1000;
}

export function useShippingOffer(options: UseShippingOfferOptions = {}): ShippingOfferState {
  const enabled = options.enabled ?? true;
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: SHIPPING_OFFER_QUERY_KEY,
    // An answer that was already overtaken by a newer snapshot never wins:
    // an in-flight read that lands after `applyShippingOfferSnapshot` with an
    // older server instant is dropped here, so the cache can only move
    // forward in server time.
    queryFn: async () => {
      const fetched = await fetchAnchoredShippingOffer();
      const existing = anchorFromData(queryClient.getQueryData(SHIPPING_OFFER_QUERY_KEY), 0);
      if (existing) {
        const cmp = compareServerInstants(fetched.serverTime, existing.serverTime);
        if (cmp !== null && cmp < 0) return existing;
      }
      return fetched;
    },
    enabled,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });

  // The monotonic reading, refreshed once a second. The device wall clock is
  // never read to move `now`.
  const [perfNow, setPerfNow] = useState(() => performance.now());
  const [skewMs, setSkewMs] = useState(0);

  // The anchor of the cached read. A cached read that cannot be anchored —
  // an injected offer whose instant does not parse — is no offer at all.
  const anchor = useMemo(
    () => anchorFromData(query.data, query.dataUpdatedAt),
    [query.data, query.dataUpdatedAt],
  );

  // True when the offer must be withheld even though a cache entry exists:
  // a failed read — including a failed refetch after a success, where React
  // Query keeps the old data — or a cached entry that carries no usable
  // instant.
  const unanchored = query.data !== undefined && anchor === null;
  const failed = query.isError || unanchored;

  // The corrected clock moves even when nothing else does, so a countdown
  // that is on screen is never stale.
  useEffect(() => {
    if (!enabled) return;
    const id = window.setInterval(() => setPerfNow(performance.now()), 1000);
    return () => window.clearInterval(id);
  }, [enabled]);

  // The skew is informational: how far the device clock was from the server
  // clock when the offer arrived. It never feeds `now` or the schedules.
  useEffect(() => {
    if (!anchor) return;
    setSkewMs(anchor.serverMs - Date.now());
  }, [anchor]);

  const refetch = query.refetch;
  const refetchRef = useRef(refetch);
  refetchRef.current = refetch;

  // The anchor the schedules read. They fire long after the render that
  // scheduled them, so they read the current anchor through the ref.
  const anchorRef = useRef<AnchoredShippingOffer | null>(anchor);
  anchorRef.current = anchor;

  // Coming back to the tab re-reads the offer: the clock moved and the
  // policy may have moved with it.
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => {
      if (typeof document === "undefined" || document.visibilityState !== "hidden") {
        void refetchRef.current();
      }
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [enabled]);

  // The offer is read again at the Kuwait midnight and at the configured
  // closing time, so a policy changed in between is never applied late. The
  // anchor's instant and receipt tick are dependencies on purpose: a new
  // anchor — a fresh read, or a snapshot pushed into the cache — reschedules
  // the timer at once, even while the cutoff text itself stays "13:00", so a
  // deadline is never left sitting on the device clock from before the first
  // server answer.
  const cutoff = anchor?.shippingPolicy.sameDayCutoffTime ?? DEFAULT_SHIPPING_POLICY.sameDayCutoffTime;
  useEffect(() => {
    if (!enabled) return;
    let timer = 0;
    const schedule = () => {
      const anchored = anchorRef.current;
      // The monotonic, corrected clock only. Before the first anchor there
      // is nothing to correct: the device clock merely places the first
      // attempt, and the next round runs on the anchor.
      const now = anchored
        ? new Date(anchored.serverMs + Math.max(0, performance.now() - anchored.receivedPerfMs))
        : new Date();
      const delay = Math.min(msToKuwaitMidnight(now), msToCutoff(now, cutoff)) + 1000;
      timer = window.setTimeout(() => {
        void refetchRef.current();
        schedule();
      }, Math.max(1000, delay));
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [enabled, cutoff, anchor?.serverMs, anchor?.receivedPerfMs]);

  const now = useMemo(() => {
    if (!anchor) return new Date();
    return new Date(anchor.serverMs + Math.max(0, perfNow - anchor.receivedPerfMs));
  }, [anchor, perfNow]);

  return {
    policy: failed ? null : anchor?.shippingPolicy ?? null,
    serverTime: failed ? null : anchor?.serverTime ?? null,
    skewMs,
    now,
    isPending: query.isPending,
    isError: failed,
    error: failed
      ? ((query.error as Error | null) ?? (unanchored ? new Error("invalid_shipping_offer") : null))
      : null,
    isFetching: query.isFetching,
    refetch: useCallback(() => {
      void refetchRef.current();
    }, []),
  };
}

/**
 * Puts a fresh offer snapshot straight into the cache, anchored to the
 * monotonic clock at the moment it is applied. Used when the server says the
 * offer the shopper was looking at has changed (`quote_changed`): the
 * replacement is exactly what the server sent, and its deadlines run from
 * the moment it arrived. The reads in flight are cancelled first, and the
 * write itself is monotonic in server time: an older cached instant survives
 * the write untouched, so the offer can never regress. Returns false — and
 * touches nothing — when the instant the server sent cannot be parsed.
 */
export function applyShippingOfferSnapshot(
  queryClient: QueryClient,
  shippingPolicy: ShippingPolicy,
  serverTime: string,
): boolean {
  const serverMs = Date.parse(serverTime);
  if (!Number.isFinite(serverMs)) return false;
  const current = anchorFromData(queryClient.getQueryData(SHIPPING_OFFER_QUERY_KEY), 0);
  if (current) {
    const cmp = compareServerInstants(serverTime, current.serverTime);
    if (cmp !== null && cmp < 0) return false;
  }
  void queryClient.cancelQueries?.({ queryKey: SHIPPING_OFFER_QUERY_KEY });
  queryClient.setQueryData(SHIPPING_OFFER_QUERY_KEY, (prev: unknown) => {
    const existing = anchorFromData(prev, 0);
    if (existing) {
      const cmp = compareServerInstants(serverTime, existing.serverTime);
      if (cmp !== null && cmp < 0) return existing;
    }
    return { shippingPolicy, serverTime, serverMs, receivedPerfMs: performance.now() };
  });
  return true;
}

/**
 * Whether Same Day can be chosen right now, read from the corrected clock.
 * The answer is never true while the policy is unknown.
 */
export function useShippingEligibility(
  policy: ShippingPolicy | null,
  country: string,
  far: boolean,
): ShippingEligibility {
  const offer = useShippingOffer();
  return useMemo(
    () =>
      policy
        ? shippingEligibility(policy, country, far, offer.now)
        : { eligible: false, reason: "mode" as const },
    [policy, country, far, offer.now],
  );
}
