import type { CopyKey } from "./i18n";
import { shopKey } from "./site";
import type { PublicOrder } from "./types";

/**
 * Where the checkout leaves word, for this tab only, of the order it has just
 * placed: the order's own code. The order page reads it to show the moment
 * the order goes through, once, and not on every later visit to the link.
 */
export const PLACED_KEY = "dan.placed";

/** Called by the checkout as it sends the customer to their order. */
export function notePlaced(token: string) {
  try {
    window.sessionStorage.setItem(PLACED_KEY, token);
  } catch {
    // Without tab storage the order page opens as on any other visit.
  }
  noteLatest(token, Date.now(), true);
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

/**
 * The orders this browser keeps at this shop (DAN-89; DAN-211, text 31), so a customer who skips the queue and wanders
 * off finds each of them again from the menu. An order still on its way keeps its line until it is collected; one turned
 * down, cancelled or run out until it is opened or closed. None has a line a day after it was placed.
 */
export type KeptOrder = {
  token: string;
  /** When it was placed, in milliseconds. Null for the one order kept before there was a list, until the shop says. */
  at: number | null;
  /** Placed on this phone. Another's, opened by its link, never takes the place of one of these. */
  own: boolean;
  /** When this phone first heard that it was collected. Its line is out of sight, and it may yet be put back. */
  doneAt?: number;
};

export const LINES_AT_MOST = 5;
/** How long after Collected an order is still asked about. */
export const AFTER_COLLECTED_MS = 30 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

const KEPT_KEY = "dan.orders";
/** The one order a browser kept before there was a list. */
const OLD_KEY = "dan.latest";
const changed = new Set<() => void>();

const stands = (order: KeptOrder, now: number) => (order.at === null || now - order.at < DAY_MS) && (order.doneAt === undefined || now - order.doneAt < AFTER_COLLECTED_MS);

/** As it is in storage, the newest first. */
function stored(): KeptOrder[] {
  try {
    const list = window.localStorage.getItem(shopKey(KEPT_KEY));
    if (list === null) {
      const old = window.localStorage.getItem(shopKey(OLD_KEY));
      return old ? [{ token: old, at: null, own: true }] : [];
    }
    const read = JSON.parse(list) as unknown;
    return Array.isArray(read) ? read.filter((order): order is KeptOrder => typeof (order as KeptOrder | null)?.token === "string") : [];
  } catch {
    return [];
  }
}

/** The orders that still have a place here: a line, or half an hour of being asked about. The newest first. */
export function keptOrders(): KeptOrder[] {
  const now = Date.now();
  return stored()
    .filter((order) => stands(order, now))
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
}

/** This shop's latest order in this browser, or null: one placed here before any other. */
export function latestOrder(): string | null {
  const open = keptOrders().filter((order) => order.doneAt === undefined);
  return (open.find((order) => order.own) ?? open[0])?.token ?? null;
}

/** Told each time the list changes, here or in another tab of this shop: an order's own page open beside the menu. */
export function subscribeKept(listener: () => void): () => void {
  const other = (event: StorageEvent) => {
    if (event.key === null || event.key === shopKey(KEPT_KEY)) listener();
  };
  changed.add(listener);
  window.addEventListener("storage", other);
  return () => {
    changed.delete(listener);
    window.removeEventListener("storage", other);
  };
}

function write(list: KeptOrder[]) {
  try {
    const now = Date.now();
    const still = list.filter((order) => stands(order, now));
    // One's own first, then the newest: what falls beyond the five is another's before it is one's own.
    const lines = still
      .filter((order) => order.doneAt === undefined)
      .sort((a, b) => Number(b.own) - Number(a.own) || (b.at ?? 0) - (a.at ?? 0))
      .slice(0, LINES_AT_MOST);
    const collected = still.filter((order) => order.doneAt !== undefined).slice(0, LINES_AT_MOST);
    const next = JSON.stringify(still.filter((order) => lines.includes(order) || collected.includes(order)));
    if (next === window.localStorage.getItem(shopKey(KEPT_KEY))) return;
    window.localStorage.setItem(shopKey(KEPT_KEY), next);
    window.localStorage.removeItem(shopKey(OLD_KEY));
    changed.forEach((listener) => listener());
  } catch {
    // Without storage the order's own link still works.
  }
}

/**
 * Remembers an order still on its way, so the menu can lead back to it. `at`: when it was placed, where that is known;
 * what is kept already stays. An order heard of again is no longer collected.
 */
export function noteLatest(token: string, at: number | null = null, own = false) {
  const list = stored();
  const was = list.find((order) => order.token === token);
  const now: KeptOrder = { token, at: was?.at ?? at, own: own || Boolean(was?.own) };
  write(was ? list.map((order) => (order === was ? now : order)) : [now, ...list]);
}

/**
 * The order is collected: its line goes, and it is kept half an hour more, in case the shop puts it back. Returns since
 * when it has been known to be collected, or null when nothing of it is kept.
 */
export function finishOrder(token: string): number | null {
  const list = stored();
  const was = list.find((order) => order.token === token);
  if (!was || !stands(was, Date.now())) return null;
  const doneAt = was.doneAt ?? Date.now();
  write(list.map((order) => (order === was ? { ...was, doneAt } : order)));
  return doneAt;
}

/** Forgets the order: opened and over, closed, or given up. */
export function forgetLatest(token: string) {
  const list = stored();
  if (list.some((order) => order.token === token)) write(list.filter((order) => order.token !== token));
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

/** What the menu's line says of an order that ended without the food, or null for one that did not (DAN-276). */
export function endedWords({ status, rejected }: Pick<PublicOrder, "status" | "rejected">): CopyKey | null {
  if (status === "cancelled") return rejected ? "lineTurnedDown" : "lineCancelled";
  if (status === "expired") return "lineExpired";
  return status === "rejected" ? "lineNoTransfer" : null;
}

/** An order the customer has nothing more to wait for. */
export function isOver(status: string): boolean {
  return status === "completed" || status === "cancelled" || status === "rejected" || status === "expired";
}

/** Forgets every order of this shop: the demo starting again (DAN-100). */
export function forgetLatestOrder() {
  write([]);
}
