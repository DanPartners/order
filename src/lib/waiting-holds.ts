"use client";

import { useEffect, useState } from "react";
import { isToken, loadOrder } from "./api";
import { latestOrder } from "./placed";

/**
 * A customer who closed the bill and orders again, with their first order
 * still waiting for its payment, is refused what that order holds: its promo
 * code, or the last of a dish (DAN-211, text 05).
 */
const HELD_BY = ["sold_out", "promo_used_up", "promo_used_by_you"];

/** Whether a refusal is one the customer's own waiting order may have caused. */
export const mayBeHeld = (code: string | null | undefined) => HELD_BY.includes(code ?? "");

/** Whether this phone knows an order of this shop that waits for its payment. Asked of the shop only while `wanted`. */
export function useWaitingHolds(wanted: boolean): boolean {
  const [waits, setWaits] = useState<string | null>(null);
  const kept = wanted ? latestOrder() : null;
  const token = kept && isToken(kept) ? kept : null;
  useEffect(() => {
    if (!token) return;
    let stale = false;
    loadOrder(token).then(
      (order) => {
        if (!stale) setWaits(order.status === "awaiting_payment" ? token : null);
      },
      // Not known just now: nothing is said of it.
      () => {},
    );
    return () => {
      stale = true;
    };
  }, [token]);
  return token !== null && waits === token;
}
