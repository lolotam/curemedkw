// The delivery offer, on the server clock.
//
// The device clock is not trusted: a shopper whose laptop is an hour out
// would otherwise be told that Same Day has closed, or that it is still
// open. The server sends its own instant with the offer, the difference
// between the two clocks is measured once, and every deadline after that is
// read from the corrected clock.
//
// The offer is re-read at mount, when the shopper comes back to the tab, and
// at the Kuwait midnight and the configured closing time, so the offer never
// outlives the policy it was read under.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchShippingOffer } from "./db";
import { DEFAULT_SHIPPING_POLICY, type ShippingPolicy } from "./shippingPolicy";
import { kuwaitClock, shippingEligibility, type ShippingEligibility } from "./shippingQuote";

export const SHIPPING_OFFER_QUERY_KEY = ["shipping-offer"] as const;

export interface UseShippingOfferOptions {
  /** Set to false to leave the offer alone. */
  enabled?: boolean;
}

export interface ShippingOfferState {
  /** The policy on offer, or null while it is still being read. */
  policy: ShippingPolicy | null;
  /** The server instant the offer was read at, in UTC. */
  serverTime: string | null;
  /** How far the device clock is from the server clock, in milliseconds. */
  skewMs: number;
  /** The current instant, corrected to the server clock. */
  now: Date;
  /** True while the offer is being read. */
  isPending: boolean;
  /** True when the offer could not be read. */
  isError: boolean;
  /** The read error, when the offer could not be read. */
  error: Error | null;
  /** Reads the offer again. */
  refetch: () => void;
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
  const query = useQuery({
    queryKey: SHIPPING_OFFER_QUERY_KEY,
    queryFn: fetchShippingOffer,
    enabled,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [skewMs, setSkewMs] = useState(0);
  const skewRef = useRef(0);

  useEffect(() => {
    const serverTime = query.data?.serverTime;
    if (!serverTime) return;
    const server = Date.parse(serverTime);
    if (!Number.isFinite(server)) return;
    const skew = server - Date.now();
    skewRef.current = skew;
    setSkewMs(skew);
  }, [query.data]);

  // The corrected clock moves even when nothing else does, so a countdown
  // that is on screen is never stale.
  useEffect(() => {
    if (!enabled) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [enabled]);

  const refetch = query.refetch;
  const refetchRef = useRef(refetch);
  refetchRef.current = refetch;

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
  // closing time, so a policy changed in between is never applied late.
  const cutoff = query.data?.shippingPolicy.sameDayCutoffTime ?? DEFAULT_SHIPPING_POLICY.sameDayCutoffTime;
  useEffect(() => {
    if (!enabled) return;
    let timer = 0;
    const schedule = () => {
      const now = new Date(Date.now() + skewRef.current);
      const delay = Math.min(msToKuwaitMidnight(now), msToCutoff(now, cutoff)) + 1000;
      timer = window.setTimeout(() => {
        void refetchRef.current();
        schedule();
      }, Math.max(1000, delay));
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [enabled, cutoff]);

  const now = useMemo(() => new Date(nowMs + skewMs), [nowMs, skewMs]);

  return {
    policy: query.data?.shippingPolicy ?? null,
    serverTime: query.data?.serverTime ?? null,
    skewMs,
    now,
    isPending: query.isPending,
    isError: query.isError,
    error: (query.error as Error | null) ?? null,
    refetch: useCallback(() => {
      void refetchRef.current();
    }, []),
  };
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
