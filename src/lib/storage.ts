"use client";

import { useSyncExternalStore } from "react";
import { parse, type Basket } from "./basket";
import { readingOf, type MenuLanguage } from "./languages";
import { shopKey } from "./site";

/**
 * This browser's own conveniences: the language and the basket, kept per shop
 * (every shop on the shared ordering host shares one browser origin). Nothing here
 * is sent anywhere except the dishes in the basket when the order is placed.
 * Storage can be missing (private mode), so every read and write is guarded.
 */
export type Locale = "en" | "zh-Hant";
/**
 * `locale`: the page's own words. `reading`: a further language the menu's
 * names are read in (DAN-137), or none for English and Traditional Chinese.
 */
export type Local = { locale: Locale; reading: MenuLanguage | null; basket: Basket };

const KEY = "dan.customer.v1";
const EMPTY: Local = { locale: "en", reading: null, basket: [] };
let cache: Local | null = null;
const listeners = new Set<() => void>();

function read(): Local {
  try {
    const raw = window.localStorage.getItem(shopKey(KEY));
    if (!raw) return EMPTY;
    const value = JSON.parse(raw) as Partial<Local>;
    return { locale: value.locale === "zh-Hant" ? "zh-Hant" : "en", reading: readingOf(value.reading), basket: parse(value.basket) };
  } catch {
    return EMPTY;
  }
}

function snapshot(): Local {
  if (typeof window === "undefined") return EMPTY;
  if (!cache) cache = read();
  return cache;
}

/** What this browser keeps for the shop, as it is now: for code that is not a component. */
export function readLocal(): Local {
  return snapshot();
}

export function writeLocal(patch: Partial<Local>) {
  cache = { ...snapshot(), ...patch };
  try {
    window.localStorage.setItem(shopKey(KEY), JSON.stringify(cache));
  } catch {
    // Kept in memory for this visit.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLocal(): Local {
  return useSyncExternalStore(subscribe, snapshot, () => EMPTY);
}
