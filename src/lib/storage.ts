"use client";

import { useSyncExternalStore } from "react";
import { parse, type Basket } from "./basket";
import { shopChoice, startChoice, LANGUAGE_KEYS } from "./language";
import type { MenuLanguage } from "./languages";
import { shopKey } from "./site";

/**
 * This browser's own conveniences: the language and the basket, kept per shop
 * (every shop on the shared ordering host shares one browser origin), and the
 * language tapped last, kept once, so that the next shop starts in it
 * (DAN-231). Nothing here is sent anywhere except the dishes in the basket when
 * the order is placed. Storage can be missing (private mode), so every read and
 * write is guarded.
 */
export type Locale = "en" | "zh-Hant";
/**
 * `locale`: the page's own words. `reading`: a further language the menu's
 * names are read in (DAN-137), or none for English and Traditional Chinese.
 */
export type Local = { locale: Locale; reading: MenuLanguage | null; basket: Basket };

/** `chosen`: the language was tapped at this shop, and is not only the one it started in. */
type Kept = Local & { chosen: boolean };

/** What the server draws the page with, and the first draw in the browser with it. */
const EMPTY: Kept = { locale: "en", reading: null, basket: [], chosen: false };
let cache: Kept | null = null;
const listeners = new Set<() => void>();

function stored(key: string): unknown {
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function read(): Kept {
  const record = stored(shopKey(LANGUAGE_KEYS.shop));
  const device = window.navigator?.languages?.[0] || window.navigator?.language;
  return {
    ...startChoice(record, stored(LANGUAGE_KEYS.last), device),
    basket: parse((record as Partial<Local> | null)?.basket),
    chosen: shopChoice(record) !== null,
  };
}

function snapshot(): Kept {
  if (typeof window === "undefined") return EMPTY;
  if (!cache) cache = read();
  return cache;
}

/** What this browser keeps for the shop, as it is now: for code that is not a component. */
export function readLocal(): Local {
  return snapshot();
}

function keep(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Kept in memory for this visit.
  }
}

function write(next: Kept) {
  cache = next;
  const { locale, reading, basket, chosen } = next;
  // A language not chosen here is written as English: a page left open since before the mark (DAN-231) takes
  // Traditional Chinese in a record for a tap, and would write it back as one.
  keep(shopKey(LANGUAGE_KEYS.shop), { ...(chosen ? { locale, reading } : { locale: "en", reading: null }), basket, chosen });
  for (const listener of listeners) listener();
}

export function writeLocal(patch: Partial<Pick<Local, "basket">>) {
  write({ ...snapshot(), ...patch });
}

/** A tap on the language switch: the choice at this shop, and the one the next shop starts in (DAN-231). */
export function chooseLocal(locale: Locale, reading: MenuLanguage | null) {
  keep(LANGUAGE_KEYS.last, { locale, reading });
  write({ ...snapshot(), locale, reading, chosen: true });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLocal(): Local {
  return useSyncExternalStore(subscribe, snapshot, () => EMPTY);
}
