"use client";

import { apiBase, knowsWaits, noWaits, orderFields, shopName } from "./api";
import { live, type LiveStatus } from "./live";
import type { PublicOrder } from "./types";

type Follow = {
  onData: (data: { order: PublicOrder }) => void;
  onStatus?: (status: LiveStatus) => void;
  onRefused?: (code: string) => void;
};

/**
 * Follows one order over the shop's live channel, a demo shop's too
 * (DAN-110): the order as it is now first, then each change. Returns a
 * function that stops following.
 */
export function followOrder(token: string, handlers: Follow): () => void {
  const shop = shopName();
  const base = apiBase();
  if (!base || !shop) return () => undefined;
  const start = (withWait: boolean): (() => void) =>
    live<{ order: PublicOrder }>({
      base,
      params: { shop },
      // Asked when the page opens: by then the shop has loaded, so the fields are the ones the cloud knows.
      query: `subscription Order($token: String!) { order(token: $token) { ${orderFields(withWait)} } }`,
      variables: { token },
      ...handlers,
      onRefused: (code) => {
        // A cloud from before the estimated wait (DAN-58) refuses the field: follow again without it.
        if (withWait && code === "error") {
          noWaits();
          stop();
          stop = start(false);
          return;
        }
        handlers.onRefused?.(code);
      },
    });
  let stop = start(knowsWaits());
  return () => stop();
}
