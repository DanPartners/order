"use client";

import { useEffect, useSyncExternalStore } from "react";
import { ApiError, loadShop } from "./api";
import { applyTheme } from "./apply-theme";
import type { ConstraintGroup } from "./constraints";
import { onlyStripeFrames } from "./frames";
import { followed } from "./basket";
import { goneFromOrder, mergeTakenOff, readAgainIn, stoppedServing, without } from "./serving";
import { noteShopPhone } from "./shop-phone";
import { placeOf } from "./site";
import { readLocal, writeLocal } from "./storage";
import { heldSeat } from "./table";
import { reloadTableCart } from "./table-cart";
import { sayTakenOff } from "./taken-off";
import type { Menu, Shop } from "./types";

type State =
  | { status: "loading" }
  | { status: "ready"; shop: Shop; menu: Menu; groups: ConstraintGroup[] }
  | { status: "error"; code: string };

/*
 * The shop and its menu, loaded once per visit and shared by every screen.
 * Nothing polls: if a dish sells out after the page loaded, the server
 * refuses the order with "sold_out" and the checkout reloads the menu. The one
 * page that does is an order's, while the shop's settings can change what its
 * guest has to do (`useShopReadAgain`, DAN-211, text 71).
 *
 * What is on this phone's own order and has sold out or left the menu comes
 * off it as the menu is read, so that a dish back on sale is not put back by
 * itself, and the guest is told which (DAN-261). A table's cart is the shop's:
 * it is read again with the menu.
 *
 * A shop with menus by time of day (DAN-166) says when what it serves next
 * changes: the menu is read again then, once, and again if the page was in
 * the background at that moment. What is on this phone's own order and is no
 * longer served comes off it, and the guest is told which.
 */
let state: State = { status: "loading" };
let started = false;
let again: number | null = null;
/** The moment the menu was last read again for. */
let readFor: string | null = null;
/** When the shop was last asked for, on the page's own clock. */
let askedAt = -Infinity;
/** Which asking is the latest, and the reading that answers it. */
let asking = 0;
/** Which asking the last answer taken was to: an answer older than that comes late, and is passed over. */
let taken = 0;
/** The table's cart being read with the answer last taken. */
let tableRead: Promise<unknown> = Promise.resolve();
let latest: Promise<void> = Promise.resolve();
/** How often a page that waits on one of the shop's settings reads it again. */
const READ_AGAIN_MS = 60_000;
const listeners = new Set<() => void>();

function set(next: State) {
  state = next;
  for (const listener of listeners) listener();
}

/** The shared ordering address with no shop's name in it, or with something that cannot be one (DAN-278). */
function noShopNamed(): "which_shop" | "no_shop" | null {
  const place = placeOf();
  if (!place.path || place.shop) return null;
  return window.location.pathname === "/" ? "which_shop" : "no_shop";
}

/** Asks for the shop. Done once the screens have an answer at least as new as this asking, or the latest has failed. */
function refresh(): Promise<void> {
  askedAt = performance.now();
  latest = read(++asking);
  return latest;
}

async function read(mine: number): Promise<void> {
  try {
    const { shop, menu, groups } = await loadShop();
    // Taken although a later asking is on its way or has failed (DAN-211, text 71). One passed over is done once the
    // table's cart has been read with the answer that was taken.
    if (mine < taken) {
      await tableRead;
      return;
    }
    taken = mine;
    applyTheme(shop.theme);
    if (!shop.squareApplicationId) onlyStripeFrames();
    // The menu moved on: what this phone's own order had that is sold out or off the menu (DAN-261), or no longer served at
    // this time of day (DAN-166), comes off, and the guest is told which.
    const basket = readLocal().basket;
    const before = state.status === "ready" ? state.menu : null;
    const gone = mergeTakenOff(goneFromOrder(basket, before, menu), before ? stoppedServing(basket, before, menu) : []);
    // What stays follows its dish to the number it has now (DAN-211, text 81).
    const next = followed(gone.length > 0 ? without(basket, gone) : basket, menu.items);
    if (next !== basket) writeLocal({ basket: next });
    sayTakenOff(gone);
    noteShopPhone(shop.phone);
    set({ status: "ready", shop, menu, groups });
    readAgainWhenItChanges(menu);
    // The table's cart too (DAN-261): the shop takes off it what is sold out or off the menu as a phone reads it. On a first
    // load the table's own channel brings it.
    const seat = heldSeat();
    if (before && shop.ordering.table && seat?.status === "open") await (tableRead = reloadTableCart(seat.token).catch(() => undefined));
  } catch (error) {
    // An earlier reading that fails changes nothing: whoever awaited it is done when the latest one is.
    if (mine !== asking) return latest;
    // Keep showing the last good menu if a refresh fails.
    // No shop at this address (DAN-45) is not a missing order: its own message.
    const code = noShopNamed() ?? (error instanceof ApiError ? (error.code === "not_found" ? "no_shop" : error.code) : "error");
    if (state.status !== "ready") set({ status: "error", code });
    // The menu was due to change and could not be read: asked again in a minute.
    else readAgainWhenItChanges(state.menu);
  }
}

/** Reads the menu again a second after what is served changes, where the shop says when that is. */
function readAgainWhenItChanges(menu: Menu) {
  if (typeof window === "undefined") return;
  if (again !== null) window.clearTimeout(again);
  again = null;
  const changesAt = menu.serving?.changesAt ?? null;
  const wait = readAgainIn(menu.serving, Date.now(), readFor);
  if (wait === null) return;
  again = window.setTimeout(() => {
    again = null;
    readFor = changesAt;
    void refresh();
  }, wait);
}

/** Back on the page after the moment passed (a phone's timers sleep with its screen): read the menu now. */
function readIfItChanged() {
  if (document.visibilityState !== "visible" || state.status !== "ready") return;
  const at = state.menu.serving?.changesAt ? Date.parse(state.menu.serving.changesAt) : NaN;
  // Not for a moment already read for: a clock that runs ahead waits for its timer.
  if (Number.isNaN(at) || Date.now() <= at || state.menu.serving?.changesAt === readFor) return;
  readFor = state.menu.serving?.changesAt ?? null;
  void refresh();
}

/** Loads the shop and menu again, for example after a dish sold out. */
export function reloadShop() {
  return refresh();
}

/** The shop as last read, for what has just asked for it again; none before the first reading. */
export function shopNow(): Shop | null {
  return state.status === "ready" ? state.shop : null;
}

/**
 * Reads the shop again once a minute, and on coming back to the page; never
 * while it is out of sight. A reading that fails changes nothing. Gives back
 * what stops it.
 */
export function watchShop(): () => void {
  const again = () => {
    // One return to the page is one reading: the menu's hours may have asked a moment ago.
    if (document.visibilityState !== "visible" || performance.now() - askedAt < 1000) return;
    void refresh();
  };
  const timer = window.setInterval(again, READ_AGAIN_MS);
  document.addEventListener("visibilitychange", again);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", again);
  };
}

/** Watches the shop (`watchShop`) while `on`. */
export function useShopReadAgain(on: boolean) {
  useEffect(() => (on ? watchShop() : undefined), [on]);
}

export function retryShop() {
  set({ status: "loading" });
  void refresh();
}

function useShopState(): State {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => state,
  );
}

const NO_GROUPS: ConstraintGroup[] = [];

/** The shop's groups of constraints once loaded (DAN-69), none until then. Does not start the load. */
export function useConstraintGroups(): ConstraintGroup[] {
  const current = useShopState();
  return current.status === "ready" ? current.groups : NO_GROUPS;
}

export function useShop(): State {
  const current = useShopState();
  useEffect(() => {
    if (started) return;
    started = true;
    document.addEventListener("visibilitychange", readIfItChanged);
    void refresh();
  }, []);
  return current;
}
