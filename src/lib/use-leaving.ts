"use client";

import { useEffect, useState } from "react";

/**
 * A list whose rows close before they go (DAN-57). The list itself stays a
 * plain list: a row taken out of `items` is kept here a little longer, marked
 * `leaving`, in the place it had, so the screen can close its space instead of
 * dropping it in one frame. A leaving row is only for show: it carries the row
 * as it last was, and the screen must not let it be used.
 */
export type Kept<T> = { key: string; item: T; leaving: boolean };

/** The rows now, with the ones that have just gone kept where they stood. */
export function withLeaving<T>(held: Kept<T>[], items: T[], keyOf: (item: T) => string): Kept<T>[] {
  const now = new Set(items.map(keyOf));
  // A row that has gone stays after the last row before it that is still here.
  const after = new Map<string | null, Kept<T>[]>();
  let anchor: string | null = null;
  for (const entry of held) {
    if (now.has(entry.key)) {
      anchor = entry.key;
      continue;
    }
    after.set(anchor, [...(after.get(anchor) ?? []), { ...entry, leaving: true }]);
  }
  const merged: Kept<T>[] = [...(after.get(null) ?? [])];
  for (const item of items) {
    const key = keyOf(item);
    merged.push({ key, item, leaving: false }, ...(after.get(key) ?? []));
  }
  return merged;
}

function same<T>(a: Kept<T>[], b: Kept<T>[]): boolean {
  return a.length === b.length && a.every((entry, at) => entry.key === b[at].key && entry.item === b[at].item && entry.leaving === b[at].leaving);
}

/** `ms` is how long a row that has gone is kept: a little longer than its close. */
export function useLeaving<T>(items: T[], keyOf: (item: T) => string, ms = 600): Kept<T>[] {
  const [held, setHeld] = useState<Kept<T>[]>(() => withLeaving([], items, keyOf));
  // Worked out while rendering, so the frame a row goes in already shows it closing.
  const merged = withLeaving(held, items, keyOf);
  if (!same(held, merged)) setHeld(merged);

  const going = merged
    .filter((entry) => entry.leaving)
    .map((entry) => entry.key)
    .join("\n");
  useEffect(() => {
    if (!going) return;
    const timer = window.setTimeout(() => setHeld((rows) => rows.filter((entry) => !entry.leaving)), ms);
    return () => window.clearTimeout(timer);
  }, [going, ms]);

  return merged;
}
