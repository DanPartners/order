import { shopKey } from "./site";
import type { PublicOrder } from "./types";

/**
 * Where the checkout leaves word, for this tab only, of the order it has just
 * placed: the order's own code. The order page reads it to show the moment
 * the order goes through, once, and not on every later visit to the link.
 */
export const PLACED_KEY = "dan.placed";

/**
 * This browser's latest order at this shop (DAN-89), so a customer who skips
 * the queue and wanders off finds their order again from the menu. Kept until
 * the order is collected, cancelled, rejected or expired.
 */
const LATEST_KEY = "dan.latest";

/** Called by the checkout as it sends the customer to their order. */
export function notePlaced(token: string) {
  try {
    window.sessionStorage.setItem(PLACED_KEY, token);
  } catch {
    // Without tab storage the order page opens as on any other visit.
  }
  noteLatest(token);
}

/** Whether this order was placed in this tab: the word the checkout left there (`notePlaced`). A link opened anywhere else has none. */
export function placedHere(token: string): boolean {
  try {
    return window.sessionStorage.getItem(PLACED_KEY) === token;
  } catch {
    return false;
  }
}

/**
 * The order this tab has just made a payment for (DAN-259), until the shop
 * has it: after a reload too, the shop is asked every few seconds.
 */
const PAID_KEY = "dan.paid";

/** A payment for this order has gone through, and the shop's word is still to come. */
export function notePaid(token: string) {
  try {
    window.sessionStorage.setItem(PAID_KEY, token);
  } catch {
    // Without tab storage the page that is open still asks.
  }
}

/** Whether a payment made in this tab still waits for the shop's word. */
export function wasPaid(token: string): boolean {
  try {
    return window.sessionStorage.getItem(PAID_KEY) === token;
  } catch {
    return false;
  }
}

/** The shop has said how the order stands. */
export function forgetPaid(token: string) {
  try {
    if (window.sessionStorage.getItem(PAID_KEY) === token) window.sessionStorage.removeItem(PAID_KEY);
  } catch {
    // Nothing to forget.
  }
}

/** This shop's latest order in this browser, or null. */
export function latestOrder(): string | null {
  try {
    return window.localStorage.getItem(shopKey(LATEST_KEY));
  } catch {
    return null;
  }
}

/** Remembers an order still on its way, so the menu can lead back to it. */
export function noteLatest(token: string) {
  try {
    window.localStorage.setItem(shopKey(LATEST_KEY), token);
  } catch {
    // Without storage the order's own link still works.
  }
}

/** Forgets the order once it is over, unless a newer one has taken its place. */
export function forgetLatest(token: string) {
  try {
    if (window.localStorage.getItem(shopKey(LATEST_KEY)) === token) window.localStorage.removeItem(shopKey(LATEST_KEY));
  } catch {
    // Nothing to forget.
  }
}

/**
 * The order as the bill last knew it (DAN-114), handed to the order's own
 * page so that page is there from its first frame, under the bill as it
 * lifts: no loading frame between the two. The page follows the order live
 * from then on, as on any visit. Kept in memory only, for the one move.
 */
let handed: { token: string; order: PublicOrder } | null = null;

/** Called by the bill as it sends the customer to their order. */
export function handOver(token: string, order: PublicOrder) {
  handed = { token, order };
}

/** The order the bill handed over, when it is this one. */
export function handedOrder(token: string): PublicOrder | null {
  return handed?.token === token ? handed.order : null;
}

/** The order's page has it now. */
export function dropHanded() {
  handed = null;
}

/** An order the customer has nothing more to wait for. */
export function isOver(status: string): boolean {
  return status === "completed" || status === "cancelled" || status === "rejected" || status === "expired";
}

/** Forgets this shop's latest order, whichever it is: the demo starting again (DAN-100). */
export function forgetLatestOrder() {
  try {
    window.localStorage.removeItem(shopKey(LATEST_KEY));
  } catch {
    // Nothing to forget.
  }
}
