"use client";

import { apiBase, isDemo, orderFields, shopName } from "./api";
import { demoBackend, followDemoOrder } from "./demo/runtime";
import { live, type LiveStatus } from "./live";
import type { PublicOrder } from "./types";

type Follow = {
  onData: (data: { order: PublicOrder }) => void;
  onStatus?: (status: LiveStatus) => void;
  onRefused?: (code: string) => void;
};

/**
 * Follows one order: over the shop's live channel, or for a demo shop
 * (DAN-100, DAN-104) from this browser. Either way the order as it is now
 * comes first, then each change. Returns a function that stops following.
 */
export function followOrder(token: string, handlers: Follow): () => void {
  const shop = shopName();
  if (shop && isDemo(shop)) return followDemoOrder(shop, token, handlers);
  const base = apiBase();
  if (!base || !shop) return () => undefined;
  return live<{ order: PublicOrder }>({
    base,
    params: { shop },
    // Asked when the page opens: by then the shop has loaded, so the fields are the ones its server knows.
    query: `subscription Order($token: String!) { order(token: $token) { ${orderFields()} } }`,
    variables: { token },
    ...handlers,
  });
}

/**
 * The clock an order's estimated wait counts down on: real time, or for a
 * demo order the demo's faster one, so its 8 minutes pass while you watch.
 */
export function orderClock(token: string): () => number {
  return isDemo() ? demoBackend().clockFor(token) : () => Date.now();
}
