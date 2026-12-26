"use client";

import { useSyncExternalStore } from "react";
import { shopKey } from "./site";
import { useEffect } from "react";
import { dishesFromLines, dishKey, mergeSitting, type SentDish } from "./table-menu";
import { DISH_ID } from "./basket";

/**
 * Dishes this phone has already sent from the table during this sitting.
 * Kept in the tab, for this shop and this phone's seat, and cleared when
 * the table closes. It is not an account and not loyalty: another phone at
 * the table does not see this list, because the shop's public table names
 * the last order but not its dishes.
 */

const PREFIX = "dan.sitting";
const NONE: SentDish[] = [];
const listeners = new Set<() => void>();
let shown: { token: string; dishes: SentDish[] } | null = null;

const tell = () => {
  for (const listener of listeners) listener();
};

const keyFor = (token: string) => shopKey(`${PREFIX}.${token}`);

const ids = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((id): id is string => typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id)).slice(0, 40).sort() : [];

function dishFrom(value: unknown): SentDish | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (!Number.isInteger(raw.number) || (raw.number as number) < 1) return null;
  const id = typeof raw.itemId === "string" && DISH_ID.test(raw.itemId) ? { itemId: raw.itemId } : {};
  return { number: raw.number as number, ...id, options: ids(raw.options), addons: ids(raw.addons) };
}

/** Dishes remembered for this seat, or none. */
export function readSitting(token: string): SentDish[] {
  try {
    const raw = window.sessionStorage.getItem(keyFor(token));
    if (!raw) return NONE;
    const value = JSON.parse(raw) as unknown;
    if (!Array.isArray(value)) return NONE;
    return value.flatMap((entry) => {
      const dish = dishFrom(entry);
      return dish ? [dish] : [];
    });
  } catch {
    return NONE;
  }
}

/** Remembers the dishes in an order this phone just sent from the table. */
export function rememberSitting(token: string, lines: Parameters<typeof dishesFromLines>[0]): void {
  const next = mergeSitting(readSitting(token), dishesFromLines(lines));
  try {
    window.sessionStorage.setItem(keyFor(token), JSON.stringify(next));
  } catch {
    // Kept for this page only when the tab cannot store it.
  }
  shown = { token, dishes: next };
  tell();
}

/** Forgets the sitting: the table closed, or the phone left it. */
export function clearSitting(token: string | null): void {
  if (!token) return;
  try {
    window.sessionStorage.removeItem(keyFor(token));
  } catch {
    // Already gone.
  }
  if (shown?.token === token) shown = null;
  tell();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot(): SentDish[] {
  return shown?.dishes ?? NONE;
}

const same = (a: SentDish[], b: SentDish[]) => a.length === b.length && a.every((dish, index) => dishKey(dish) === dishKey(b[index]));

/** Dishes to offer again at this seat. Empty until the tab has some, and empty away from a table. */
export function useSitting(token: string | null): SentDish[] {
  const dishes = useSyncExternalStore(subscribe, snapshot, () => NONE);
  useEffect(() => {
    if (!token) return;
    const read = readSitting(token);
    if (shown?.token === token && same(shown.dishes, read)) return;
    shown = { token, dishes: read };
    tell();
  }, [token]);
  return token && shown?.token === token ? dishes : NONE;
}
