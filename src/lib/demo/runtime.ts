"use client";

import { shopKey } from "../site";
import type { LiveStatus } from "../live";
import type { PublicOrder } from "../types";
import { DemoBackend } from "./backend";

/**
 * The demo shop in this browser: one stand-in API, kept in local storage
 * under the demo's own key, so its orders survive a reload and another tab
 * sees them move on too. Without storage (private mode) it keeps them in
 * memory for the visit.
 */
const KEY = "dan.demo.v1";
let backend: DemoBackend | null = null;
let memory: string | null = null;

export function demoBackend(): DemoBackend {
  if (backend) return backend;
  const key = () => shopKey(KEY);
  const made = new DemoBackend({
    read: () => {
      try {
        return window.localStorage.getItem(key());
      } catch {
        return memory;
      }
    },
    write: (value) => {
      memory = value;
      try {
        if (value === null) window.localStorage.removeItem(key());
        else window.localStorage.setItem(key(), value);
      } catch {
        // Kept in memory for this visit.
      }
    },
  });
  // Another tab paid or skipped: look again.
  if (typeof window !== "undefined") window.addEventListener("storage", (event) => event.key === key() && made.tell());
  backend = made;
  return made;
}

type Follow = {
  onData: (data: { order: PublicOrder }) => void;
  onStatus?: (status: LiveStatus) => void;
  onRefused?: (code: string) => void;
};

/**
 * Follows a demo order as the live channel follows a real one: the order as it
 * is now first, then each change as it happens. Stops when called.
 */
export function followDemoOrder(token: string, { onData, onStatus, onRefused }: Follow): () => void {
  const demo = demoBackend();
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
