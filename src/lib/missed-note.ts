import { useSyncExternalStore } from "react";
import { words } from "./send-key";

/**
 * A guest's note that did not go with the order the shop already has (DAN-211,
 * text 76): the order's page says so, in red, until it is closed. An allergy
 * may be in it, so it is still said after the page is loaded again: it is kept
 * for this tab alone, and goes once it is closed.
 */
const KEY = "dan.note-missed:";

/** For this visit, where the browser keeps nothing. */
const memory = new Map<string, string>();
const listeners = new Set<() => void>();

/** The note on the bill, where the order has another or none. Null where it went, or there is none. */
export function missedNote(onBill: string, onOrder: string): string | null {
  return words(onBill) && words(onBill) !== words(onOrder) ? onBill.trim() : null;
}

/** The sentence with the guest's note in it, ended once: a note may end with a full stop of its own. */
export function withNote(sentence: string, note: string): string {
  const said = /[.!?。！？]$/.test(note) ? sentence.replace(/\{note\}[.。]/, "{note}") : sentence;
  // Not as `replace` reads a "$" in what is typed.
  return said.replace("{note}", () => note);
}

export function keptNote(token: string): string | null {
  try {
    return window.sessionStorage.getItem(KEY + token) ?? memory.get(token) ?? null;
  } catch {
    return memory.get(token) ?? null;
  }
}

function change(token: string, note: string | null) {
  if (note === null) memory.delete(token);
  else memory.set(token, note);
  try {
    if (note === null) window.sessionStorage.removeItem(KEY + token);
    else window.sessionStorage.setItem(KEY + token, note);
  } catch {
    // Kept in memory for this visit.
  }
  for (const listener of listeners) listener();
}

export const keepMissedNote = (token: string, note: string) => change(token, note);
export const closeMissedNote = (token: string) => change(token, null);

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useMissedNote(token: string): string | null {
  return useSyncExternalStore(
    subscribe,
    () => keptNote(token),
    () => null,
  );
}
