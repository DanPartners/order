"use client";

import { placeOf, shopKey } from "../site";
import type { LiveStatus } from "../live";
import type { PublicOrder } from "../types";
import { DemoBackend } from "./backend";
import { demoShopAt } from "./shops";

/**
 * Each demo shop in this browser: its own stand-in API, kept in local
 * storage under its own key (`dan.demo.v1:<address name>`), so its orders
 * survive a reload, another tab sees them move on too, and one demo shop's
 * orders and numbers are never another's. Without storage (private mode) it
 * keeps them in memory for the visit.
 */
const KEY = "dan.demo.v1";
const backends = new Map<string, DemoBackend>();

/** The demo shop's stand-in API at this address name (this visit's, unless named). Only for a demo shop's address. */
export function demoBackend(shop: string | null = placeOf().shop): DemoBackend {
  const demo = demoShopAt(shop);
  if (!demo) throw new Error("Not a demo shop's address.");
  const known = backends.get(demo.slug);
  if (known) return known;
  const key = shopKey(KEY, { path: false, shop: demo.slug });
  let memory: string | null = null;
  const made = new DemoBackend(demo.menu, {
    read: () => {
      try {
        return window.localStorage.getItem(key);
      } catch {
        return memory;
      }
    },
    write: (value) => {
      memory = value;
      try {
        if (value === null) window.localStorage.removeItem(key);
        else window.localStorage.setItem(key, value);
      } catch {
        // Kept in memory for this visit.
      }
    },
  });
  // Another tab paid or skipped: look again.
  if (typeof window !== "undefined") window.addEventListener("storage", (event) => event.key === key && made.tell());
  backends.set(demo.slug, made);
  return made;
}

type Follow = {
  onData: (data: { order: PublicOrder }) => void;
  onStatus?: (status: LiveStatus) => void;
  onRefused?: (code: string) => void;
};

/**
 * Follows a demo shop's order as the live channel follows a real one: the
 * order as it is now first, then each change as it happens. Stops when called.
 */
export function followDemoOrder(shop: string, token: string, { onData, onStatus, onRefused }: Follow): () => void {
  const demo = demoBackend(shop);
  let last = "";
  let stopped = false;
  const look = () => {
    if (stopped) return;
    let order: PublicOrder;
    try {
      order = demo.order(token);
    } catch {
      onRefused?.("not_found");
      return;
    }
    const seen = JSON.stringify([order.status, order.number, order.payment.status, order.wait?.readyBy ?? null, order.wait?.ahead ?? null]);
    if (seen === last) return;
    last = seen;
    onData({ order });
  };
  // As a socket would: answered after the page has mounted, never during its render.
  const first = window.setTimeout(() => {
    onStatus?.("live");
    look();
  }, 0);
  const timer = window.setInterval(look, 250);
  const unsubscribe = demo.subscribe(look);
  return () => {
    stopped = true;
    window.clearTimeout(first);
    window.clearInterval(timer);
    unsubscribe();
  };
}
