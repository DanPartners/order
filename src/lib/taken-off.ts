"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { mergeTakenOff, toTell, type TakenOffItem } from "./serving";

/**
 * What came off the order because it is no longer served at this time of day
 * (DAN-166), kept for this visit so the guest is told which and why. Off this
 * phone's own order: said until the guest closes the note or sends the order.
 * Off a table's shared cart: the shop says so with the cart, to every phone
 * there; a guest who closed the note is told again only when more has gone.
 */
type Told = { own: TakenOffItem[]; shut: number[]; unsent: number | null };

const NONE: Told = { own: [], shut: [], unsent: null };
let told: Told = NONE;
const listeners = new Set<() => void>();

function set(next: Told) {
  told = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** These came off this phone's own order. */
export function sayTakenOff(items: TakenOffItem[]) {
  if (items.length > 0) set({ ...told, own: mergeTakenOff(told.own, items) });
}

/** This phone sent a table's order that was this dish alone, and it was refused for it: nothing went (DAN-261). */
export function markUnsent(number: number) {
  set({ ...told, unsent: number });
}

/** The guest has read the note: these are not said again. */
export function closeTakenOff(shown: TakenOffItem[]) {
  set({ own: [], shut: shown.map((item) => item.number), unsent: null });
}

/** The order went, or was started again: nothing is left to say about this phone's own. */
export function clearTakenOff() {
  if (told.own.length > 0 || told.unsent !== null) set({ ...told, own: [], unsent: null });
}

const EMPTY: TakenOffItem[] = [];

/**
 * What to tell the guest came off. `table`: the shared cart's own list, once
 * the shop has said it. `atTable`: the visit orders from a table's cart, so
 * what came off this phone's own order waits until it orders from that again.
 */
export function useTakenOff(table: TakenOffItem[] | null, atTable: boolean): TakenOffItem[] {
  const now = useSyncExternalStore(
    subscribe,
    () => told,
    () => NONE,
  );
  // The shop has stopped saying it (ten minutes on, or the cart was sent): the next time something goes it is new.
  const over = table !== null && table.length === 0 && now.shut.length > 0;
  useEffect(() => {
    if (over) set({ ...told, shut: [] });
  }, [over]);
  return useMemo(() => {
    const shared = (table ?? EMPTY).map((item) => (item.number === now.unsent && item.reason === "sold_out" ? { ...item, unsent: true } : item));
    const list = atTable ? toTell(EMPTY, shared, now.shut) : toTell(now.own, EMPTY, now.shut);
    return list.length > 0 ? list : EMPTY;
  }, [now, table, atTable]);
}
