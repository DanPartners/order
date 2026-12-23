"use client";

import { useSyncExternalStore } from "react";

/**
 * Where the checkout is, kept in the page's address after "#" (DAN-76):
 * `/checkout#method`, and on the shared host `/goldendragon/checkout#method`.
 * `#details` still opens the bill: name and phone are asked on how to pay
 * when that step is there, otherwise on a details step of their own.
 *
 * Only what follows "#" is ever written, so the path stays whatever it is
 * (the shop's part included) and nothing is asked of the server: the proxy
 * never sees it. Each step gone to is an entry of the browser's history, so
 * the browser's own back and forward move between steps, and what was typed
 * stays, as the page is never left.
 */
const listeners = new Set<() => void>();

/** The name after "#", or "" when there is none. */
function read(): string {
  try {
    return decodeURIComponent(window.location.hash.slice(1));
  } catch {
    return "";
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("popstate", listener);
  window.addEventListener("hashchange", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("popstate", listener);
    window.removeEventListener("hashchange", listener);
  };
}

function tell() {
  for (const listener of listeners) listener();
}

/** The step the address names. The server cannot see it, so the first render has none. */
export function useStepName(): string {
  return useSyncExternalStore(subscribe, read, () => "");
}

/** What a step's entry of the history remembers: the name the address had before it. */
type Came = { danCameFrom?: unknown } | null;

/** Goes to a step, as a new entry of the history. Already there, nothing is added. */
export function goToStep(id: string) {
  const from = read();
  if (from === id) return;
  window.history.pushState({ danCameFrom: from }, "", `#${encodeURIComponent(id)}`);
  tell();
}

/** Renames this entry of the history, when the step shown is not the one the address asked for. */
export function replaceStep(id: string) {
  window.history.replaceState({ danCameFrom: (window.history.state as Came)?.danCameFrom }, "", `#${encodeURIComponent(id)}`);
  tell();
}

/**
 * The page's own "Back": to the step before. When that is where this entry
 * was come from, it is the browser's back itself, so the two buttons agree
 * and forward still works. `first`: the step before is the first, which the
 * address may name with nothing after "#".
 */
export function backToStep(id: string, first: boolean) {
  const came = (window.history.state as Came)?.danCameFrom;
  if (came === id || (first && came === "")) window.history.back();
  else goToStep(id);
}

/** The bill is closed (DAN-101): no step after "#". This entry of the history is renamed, so nothing is added. */
export function clearStep() {
  window.history.replaceState({ danCameFrom: (window.history.state as Came)?.danCameFrom }, "", window.location.pathname + window.location.search);
  tell();
}

/** Whether the address names a step of the checkout, so the bill is up (DAN-101). */
export function isStepName(name: string): boolean {
  return /^(order|way|method|details|pay|check-[^\s]+)$/.test(name);
}

/** Where this entry of the history was come from: "" when the bill was opened from the menu. */
export function cameFrom(): unknown {
  return (window.history.state as Came)?.danCameFrom;
}
