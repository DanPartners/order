"use client";

import { useEffect, useSyncExternalStore } from "react";
import { ApiError, loadShop } from "./api";
import { applyTheme } from "./apply-theme";
import type { Menu, Shop } from "./types";
import { RESTAURANT_WORDS, type Words } from "./words";

type State =
  | { status: "loading" }
  | { status: "ready"; shop: Shop; menu: Menu; words: Words }
  | { status: "error"; code: string };

/*
 * The shop and its menu, loaded once per visit and shared by every screen.
 * Nothing polls: if a dish sells out after the page loaded, the server
 * refuses the order with "sold_out" and the checkout reloads the menu.
 */
let state: State = { status: "loading" };
let started = false;
const listeners = new Set<() => void>();

function set(next: State) {
  state = next;
  for (const listener of listeners) listener();
}

async function refresh() {
  try {
    const { shop, menu, words } = await loadShop();
    applyTheme(shop.theme);
    set({ status: "ready", shop, menu, words });
  } catch (error) {
    // Keep showing the last good menu if a refresh fails.
    // No shop at this address (DAN-45) is not a missing order: its own words.
    const code = error instanceof ApiError ? (error.code === "not_found" ? "no_shop" : error.code) : "error";
    if (state.status !== "ready") set({ status: "error", code });
  }
}

/** Loads the shop and menu again, for example after a dish sold out. */
export function reloadShop() {
  return refresh();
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

/** The shop's words once loaded, the restaurant's until then. Does not start the load. */
export function useWords(): Words {
  const current = useShopState();
  return current.status === "ready" ? current.words : RESTAURANT_WORDS;
}

export function useShop(): State {
  const current = useShopState();
  useEffect(() => {
    if (started) return;
    started = true;
    void refresh();
  }, []);
  return current;
}
