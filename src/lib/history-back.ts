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
 */

export type EntryState = {
  /** A step of the bill's: the name the address had before it. */
  danCameFrom?: unknown;
  /** How many entries the bill has added since it was opened, this one among them. */
  danBill?: number;
  /** Everything open at this entry, the oldest first. */
  danOpen?: string[];
  /** What was opened by this entry. */
  danOwn?: string;
};

/** What this entry of the history remembers for this site, without what the framework keeps there. */
export function entryNow(): EntryState {
  const { danCameFrom, danBill, danOpen, danOwn } = (window.history.state ?? {}) as EntryState;
  return { danCameFrom, danBill, danOpen, danOwn };
}

/** What is open, the oldest first, and how each is closed. `entered`: it has its entry; until then no Back is about it. */
const open: { name: string; close: () => void; entered: boolean }[] = [];

/** What an entry added to the history has to say about what is open under it. */
export function openNow(): { danOpen: string[] } {
  return { danOpen: open.map((layer) => layer.name) };
}

/* Going back takes a moment, and an entry added meanwhile would be lost or land in the wrong place: it waits. */
let going = false;
const waiting: (() => void)[] = [];

/** Does this now, or once the browser has arrived where it is going. */
export function onceArrived(run: () => void) {
  if (going) waiting.push(run);
  else run();
}

/** Goes back over a number of entries. `arrived` runs before anything else hears of it. */
export function goBackOver(entries: number, arrived?: () => void) {
  if (going) return;
  going = true;
  const done = () => {
    window.clearTimeout(timer);
    window.removeEventListener("popstate", done, true);
    going = false;
    arrived?.();
    // Once everything else has heard where the browser is.
    window.setTimeout(() => {
      for (const run of waiting.splice(0)) run();
    }, 0);
  };
  // Should the browser never say that it has arrived, nothing waits for ever.
  const timer = window.setTimeout(done, 1000);
  window.addEventListener("popstate", done, true);
  window.history.go(-entries);
}

/** Back was pressed: what the entry arrived at does not have open is closed, the newest first. */
function popped() {
  const still = entryNow().danOpen ?? [];
  for (const layer of open.filter((each) => each.entered && !still.includes(each.name)).reverse()) {
    open.splice(open.indexOf(layer), 1);
    layer.close();
  }
}

/**
 * Something has opened: Back closes it from now on. Returns how to forget it
 * without touching the history, for when the page itself is being left.
 */
export function opened(name: string, close: () => void): () => void {
  if (open.length === 0) window.addEventListener("popstate", popped);
  const layer = { name, close, entered: false };
  open.push(layer);
  onceArrived(() => {
    if (!open.includes(layer)) return;
    layer.entered = true;
    // The page was loaded again while it was open: its entry is there already.
    if (entryNow().danOwn === name) return;
    const { danCameFrom, danBill } = entryNow();
    window.history.pushState({ danCameFrom, danBill: danBill && danBill + 1, ...openNow(), danOwn: name } satisfies EntryState, "");
  });
  return () => forget(layer);
}

function forget(layer: (typeof open)[number]) {
  const at = open.indexOf(layer);
  if (at >= 0) open.splice(at, 1);
  if (open.length === 0) window.removeEventListener("popstate", popped);
}

/** It was closed by its own button, not by Back: its entry is gone back over. */
export function closed(name: string) {
  const layer = open.find((each) => each.name === name);
  if (!layer) return;
  forget(layer);
  // Where something was opened since (the bill beside the menu), the entry is no longer the newest and stays.
  if (entryNow().danOwn === name) goBackOver(1);
}
