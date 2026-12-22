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

/**
 * Rolling words (the kit's `Roll`) hold the width they measured when they
 * last changed. When the text size changes under them they keep that width,
 * and a word is cut off at it: "Live", "Save receipt" (found on the order
 * page, 21 Dec 2026). So whenever Large text is switched on or off each lets
 * its width go, and is as wide as its word, until the word next changes.
 * It is not measured here: with Reduce Motion on, the site's rule makes every
 * change last a moment, and a width read at once is still the old size's.
 */
export function refitRollingWords(root: ParentNode = document) {
  for (const box of root.querySelectorAll<HTMLElement>(".ss-roll__mid")) box.style.width = "";
}
