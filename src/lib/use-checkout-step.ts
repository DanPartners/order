"use client";

import { useSyncExternalStore } from "react";
import { STEPS, stepNamed } from "./checkout-steps";
import { entryNow, goBackOver, goBackUnder, onceArrived, openNow, type EntryState } from "./history-back";

/**
 * Where the checkout is, kept in the page's address after "#" (DAN-76):
 * `/checkout#pay`, and on the shared host `/goldendragon/checkout#pay`.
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

/** For the entry about to be added: how far back it has the first step, which beside the menu may have no name. Undefined when it is not known. */
function entriesFromFirst(from: string, to: string): number | undefined {
  if (to === STEPS[0]) return undefined;
  if (from === "" || stepNamed(from) === STEPS[0]) return 1;
  const { danFirst } = entryNow();
  return danFirst && danFirst + 1;
}

/** Goes to a step, as a new entry of the history. Already there, nothing is added. */
export function goToStep(id: string) {
  onceArrived(() => {
    const from = read();
    if (from === id) return;
    const danBill = (isStepName(from) ? (entryNow().danBill ?? 0) : 0) + 1;
    window.history.pushState({ danCameFrom: from, danBill, danFirst: entriesFromFirst(from, id), ...openNow() } satisfies EntryState, "", `#${encodeURIComponent(id)}`);
    tell();
  });
}

/** Renames this entry of the history, when the step shown is not the one the address asked for. */
export function replaceStep(id: string) {
  window.history.replaceState(entryNow(), "", `#${encodeURIComponent(id)}`);
  tell();
}

/**
 * The page's own "Back": to the step before. When that is where this entry
 * was come from, it is the browser's back itself, so the two buttons agree
 * and forward still works. The search open over this step stays open (DAN-211,
 * text 30). `first`: the step before is the first, which the address may name
 * with nothing after "#".
 */
export function backToStep(id: string, first: boolean) {
  onceArrived(() => {
    const came = entryNow().danCameFrom;
    if (came === id || (first && came === "")) goBackUnder();
    else goToStep(id);
  });
}

/**
 * Back to the first step from any later one, in one go: "Change", beside
 * collection or delivery (DAN-211, text 28). It goes back over the steps, as
 * the page's own Back does, so that the next Back does not lead forward again.
 */
export function backToFirst() {
  onceArrived(() => {
    const { danFirst } = entryNow();
    if (danFirst) goBackUnder(danFirst);
    else goToStep(STEPS[0]);
  });
}

/** The bill is closed (DAN-101): no step after "#". This entry of the history is renamed, so nothing is added, and is the menu's own from then on. */
export function clearStep() {
  window.history.replaceState({ ...entryNow(), danBill: undefined, danFirst: undefined, danOwn: undefined, danOver: undefined }, "", window.location.pathname + window.location.search);
  tell();
}

/** Whether the address names a step of the checkout, so the bill is up (DAN-101). */
export function isStepName(name: string): boolean {
  return stepNamed(name) !== null;
}

/**
 * The bill is put down, from any of its steps (DAN-211, text 30): back over
 * every entry it added, so that a later Back does not open it again. Opened by
 * the address itself (`/checkout`), the entry under those is the bill's too,
 * and is renamed.
 */
export function putDown() {
  onceArrived(() => {
    if (!isStepName(read())) return;
    const entries = entryNow().danBill ?? 0;
    if (entries === 0) return clearStep();
    goBackOver(entries, () => {
      if (isStepName(read())) clearStep();
    });
  });
}
