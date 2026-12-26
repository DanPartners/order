"use client";

import { useSyncExternalStore } from "react";
import { parse, type Basket } from "./basket";
import { linkedLocale, shopChoice, startChoice, LANGUAGE_KEYS } from "./language";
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

/**
 * `chosen`: the language was tapped at this shop, and is not only the one it
 * started in. `linked`: that of a booking email's link opened here.
 */
type Kept = Local & { chosen: boolean; linked: Locale | null };

/** What the server draws the page with, and the first draw in the browser with it. */
const EMPTY: Kept = { locale: "en", reading: null, basket: [], chosen: false, linked: null };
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
    linked: linkedLocale(record),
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

/** A write was refused: what is in storage is then behind what is in memory, and is not read back. */
let unkept = false;

function keep(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Kept in memory for this visit.
    unkept = true;
  }
}

/** The bill as it is kept now, which another tab of this shop may have written since this one looked (DAN-279). */
function keptBasket(mine: Basket): Basket {
  if (unkept) return mine;
  try {
    const record = window.localStorage.getItem(shopKey(LANGUAGE_KEYS.shop));
    return record === null ? mine : parse((JSON.parse(record) as Partial<Local> | null)?.basket);
  } catch {
    return mine;
  }
}

/** Takes over the bill another tab has written, and only the bill: each tab keeps its own language. */
function takeOver() {
  if (!cache) return;
  const basket = keptBasket(cache.basket);
  if (JSON.stringify(basket) === JSON.stringify(cache.basket)) return;
  cache = { ...cache, basket };
  for (const listener of listeners) listener();
}

function otherTab(event: StorageEvent) {
  if (event.key === null || event.key === shopKey(LANGUAGE_KEYS.shop)) takeOver();
}

function write(next: Kept) {
  cache = next;
  const { locale, reading, basket, chosen } = next;
  // A link may have been followed in another tab since this one looked: its language is not written away.
  const linked = next.linked ?? linkedLocale(stored(shopKey(LANGUAGE_KEYS.shop)));
  // A language not chosen here is written as English: a page left open since before the mark (DAN-231) takes
  // Traditional Chinese in a record for a tap, and would write it back as one.
  keep(shopKey(LANGUAGE_KEYS.shop), { ...(chosen ? { locale, reading } : { locale: "en", reading: null }), basket, chosen, ...(linked ? { linked } : {}) });
  for (const listener of listeners) listener();
}

export function writeLocal(patch: Partial<Pick<Local, "basket">>) {
  write({ ...snapshot(), ...patch });
}

/** A tap on the language switch: the choice at this shop, and the one the next shop starts in (DAN-231). */
export function chooseLocal(locale: Locale, reading: MenuLanguage | null) {
  keep(LANGUAGE_KEYS.last, { locale, reading });
  const now = snapshot();
  // With the bill as it is kept now: a tab never writes an older one over it (DAN-279).
  write({ ...now, basket: keptBasket(now.basket), locale, reading, chosen: true });
}

/**
 * The link of a booking's email says the language its guest booked in (DAN-211, text 68), and that of an order's
 * confirmation the one it was placed in (DAN-313): this page and the shop's others open in it, unless one was chosen
 * here by hand. It is no choice by hand, and the next shop does not start in it.
 */
export function followLink(locale: Locale) {
  const now = snapshot();
  if (now.chosen) return;
  write({ ...now, basket: keptBasket(now.basket), locale, reading: null, linked: locale });
}

/** Told when the language or the bill changes, here or (the bill) in another tab. */
export function subscribeLocal(listener: () => void) {
  if (listeners.size === 0) {
    window.addEventListener("storage", otherTab);
    // A page brought back from the browser's memory has heard nothing while it was away.
    window.addEventListener("pageshow", takeOver);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    window.removeEventListener("storage", otherTab);
    window.removeEventListener("pageshow", takeOver);
  };
}

export function useLocal(): Local {
  return useSyncExternalStore(subscribeLocal, snapshot, () => EMPTY);
}
