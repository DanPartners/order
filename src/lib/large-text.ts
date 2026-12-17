"use client";

import { useSyncExternalStore } from "react";
import { shopKey } from "./site";

/**
 * The guest's Large text switch, kept on this phone for the shop. It is
 * applied only while ordering at a table (`largeTextApplies`), so a
 * collection visit stays as it was.
 */

const KEY = "dan.large-text";
const listeners = new Set<() => void>();
let on: boolean | undefined;

const tell = () => {
  for (const listener of listeners) listener();
};

function read(): boolean {
  if (on !== undefined) return on;
  try {
    on = window.localStorage.getItem(shopKey(KEY)) === "1";
  } catch {
    on = false;
  }
  return on;
}

export function setLargeText(next: boolean) {
  on = next;
  try {
    if (next) window.localStorage.setItem(shopKey(KEY), "1");
    else window.localStorage.removeItem(shopKey(KEY));
  } catch {
    // Kept for this page only.
  }
  tell();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLargeText(): boolean {
  return useSyncExternalStore(subscribe, () => (typeof window === "undefined" ? false : read()), () => false);
}
