/**
 * The browser's Back, for what is open over the page (DAN-211, text 30): a
 * dish, the menu's search and the bill. Each has an entry of the browser's
 * history while it is open, at the same address, so the phone's Back closes it
 * and the customer stays in the shop. Closed any other way, its entry is gone
 * back over, so that no later Back is spent on nothing.
 *
 * Chrome on Android closes an open dialog on Back by itself, and the page
 * stays where it is. The dialog then closes as with its own button, which uses
 * up its entry: one press closes one thing there too.
 *
 * An entry can outlive what it opened: the page was loaded again or left with
 * the search open, or something else was opened after it. Whenever the browser
 * arrives at such an entry it goes on to the one before (`watchBack`).
 */

export type EntryState = {
  /** A step of the bill's: the name the address had before it. */
  danCameFrom?: unknown;
  /** How many entries the bill has added since it was opened, this one among them. */
  danBill?: number;
  /** How many entries back the bill's first step is, from a later one (DAN-211, text 28). */
  danFirst?: number;
  /** Everything open at this entry, the oldest first, each by the name of its own opening. */
  danOpen?: string[];
  /** What was opened by this entry. */
  danOwn?: string;
  /** How many entries such as this one stand on the entry they were opened over: one for the search, two with a dish over it. */
  danOver?: number;
};

/** What this entry of the history remembers for this site, without what the framework keeps there. */
export function entryNow(): EntryState {
  const { danCameFrom, danBill, danFirst, danOpen, danOwn, danOver } = (window.history.state ?? {}) as EntryState;
  return { danCameFrom, danBill, danFirst, danOpen, danOwn, danOver };
}

/**
 * What is open, the oldest first, and how each is closed. `id`: this one opening of it, so that a search opened again is
 * not taken for the one an older entry remembers. `entered`: it has its entry; until then no Back is about it.
 */
const open: { name: string; id: string; close: () => void; entered: boolean }[] = [];

/** How many have been opened since the page was loaded. The history outlives that, so the time is in the id too. */
let openings = 0;

/** What an entry added to the history has to say about what is open under it. */
export function openNow(): { danOpen: string[] } {
  return { danOpen: open.filter((layer) => layer.entered).map((layer) => layer.id) };
}

/* Going back takes a moment, and an entry added or a step back asked for meanwhile would be lost or land in the wrong place: it waits. */
let going = false;
/** How many entries it is going back over; fewer than none is forward. */
let backBy = 0;
const waiting: (() => void)[] = [];

/** Does this now, or once the browser has arrived where it is going. */
export function onceArrived(run: () => void) {
  if (going) waiting.push(run);
  else run();
}

/** Whether the browser is on its way back because the page asked it to: not the customer's Back (DAN-211, text 05). */
export const goingBackItself = () => going && backBy > 0;

/** Goes back over a number of entries. `arrived` runs before anything else hears of it. Ask for it through `onceArrived`, which knows the entry it starts from. */
export function goBackOver(entries: number, arrived?: () => void) {
  going = true;
  backBy = entries;
  const done = () => {
    window.clearTimeout(timer);
    window.removeEventListener("popstate", done, true);
    arrived?.();
    // Once everything else has heard where the browser is. What waited may go back itself, and the rest then waits for that.
    window.setTimeout(() => {
      going = false;
      while (!going && waiting.length) waiting.shift()!();
    }, 0);
  };
  // Should the browser never say that it has arrived, nothing waits for ever.
  const timer = window.setTimeout(done, 1000);
  window.addEventListener("popstate", done, true);
  window.history.go(-entries);
}

/**
 * Goes back over a step of the bill and whatever was opened over it, and keeps
 * that open: beside the menu, the bill's own Back must not close the search.
 * What the entry arrived at does not have open has its own entry again there.
 * `entries`: how far, when it is not to the step before. `arrived`: as for `goBackOver`.
 */
export function goBackUnder(entries = (entryNow().danOver ?? 0) + 1, arrived?: () => void) {
  const staying = open.filter((layer) => layer.entered);
  for (const layer of staying) layer.entered = false;
  goBackOver(entries, () => {
    const there = entryNow().danOpen ?? [];
    for (const layer of staying) {
      if (there.includes(layer.id)) layer.entered = true;
      else waiting.push(() => enter(layer));
    }
    arrived?.();
  });
}

/** The browser has arrived at an entry: what that does not have open is closed, the newest first. */
function popped() {
  const still = entryNow().danOpen ?? [];
  for (const layer of open.filter((each) => each.entered && !still.includes(each.id)).reverse()) {
    forget(layer);
    layer.close();
  }
  passOver();
}

/** An entry whose own dish or search is no longer open is gone back over, so that no Back is spent on it. */
function passOver() {
  onceArrived(() => {
    const { danOwn } = entryNow();
    if (danOwn && !open.some((layer) => layer.id === danOwn)) goBackOver(1);
  });
}

/** Listens to the browser's Back for as long as the menu is on the page. Returns how to stop. */
export function watchBack(): () => void {
  window.addEventListener("popstate", popped);
  passOver();
  return () => window.removeEventListener("popstate", popped);
}

/** Gives a layer its entry of the history. */
function enter(layer: (typeof open)[number]) {
  if (!open.includes(layer)) return;
  layer.entered = true;
  const { danCameFrom, danBill, danFirst, danOwn, danOver } = entryNow();
  // It is the newest already.
  if (danOwn === layer.id) return;
  window.history.pushState({ danCameFrom, danBill: danBill && danBill + 1, danFirst: danFirst && danFirst + 1, ...openNow(), danOwn: layer.id, danOver: (danOver ?? 0) + 1 } satisfies EntryState, "");
}

/**
 * Something has opened: Back closes it from now on. Returns how to forget it
 * without touching the history, for when the page itself is being left.
 */
export function opened(name: string, close: () => void): () => void {
  const layer = { name, id: `${name} ${Date.now()} ${(openings += 1)}`, close, entered: false };
  open.push(layer);
  onceArrived(() => enter(layer));
  return () => forget(layer);
}

function forget(layer: (typeof open)[number]) {
  const at = open.indexOf(layer);
  if (at >= 0) open.splice(at, 1);
}

/** It was closed by its own button, not by Back: its entry is gone back over, now if it is the newest, and otherwise once Back arrives at it. */
export function closed(name: string) {
  const layer = open.find((each) => each.name === name);
  if (!layer) return;
  forget(layer);
  passOver();
}
