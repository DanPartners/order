"use client";

import { useSyncExternalStore } from "react";

/*
 * Whether the shop on this page has no phone number (DAN-273). Kept apart from
 * the shop itself so that the words (`useI18n`) can ask it: a sentence that
 * tells the customer to call is chosen there, and no screen has to remember.
 */
let none = false;
const listeners = new Set<() => void>();

/** The shop has loaded, with this number or none. Until it has, nothing is known and the words stand as they are. */
export function noteShopPhone(phone: string) {
  const next = !phone;
  if (next === none) return;
  none = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useNoShopPhone(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => none,
    () => false,
  );
}
