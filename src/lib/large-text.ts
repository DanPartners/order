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
 * page, 21 Dec 2026). So each takes its width again, at once and without
 * easing, whenever Large text is switched on or off.
 */
export function refitRollingWords(root: ParentNode = document) {
  for (const box of root.querySelectorAll<HTMLElement>(".ss-roll__mid")) {
    const live = box.querySelector<HTMLElement>("[data-live]");
    if (!live) continue;
    box.style.transition = "none";
    box.style.width = `${parseFloat(getComputedStyle(live).width) || 0}px`;
    void box.offsetWidth;
    box.style.transition = "";
  }
}
