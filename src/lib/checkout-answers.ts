"use client";

import { useCallback, useSyncExternalStore } from "react";
import type { ConstraintGroup } from "./constraints";
import type { PromoOff, PromoRefusal } from "./promo";
import type { StockRefusal } from "./refusal";
import { shopKey } from "./site";
import type { DeliveryQuote, PayWith, Quote } from "./types";

/**
 * What the customer has told the checkout, in one place (DAN-211, text 28).
 * It is held apart from the page's parts, so it is still there when the bill
 * is drawn again: the phone or tablet was turned, the table went back to its
 * bill, or the time to pay ran out.
 *
 * It is all in memory only, and gone once the page is loaded again: names,
 * addresses and phone numbers are never stored on the device. The one thing
 * kept for this browser tab is collection or delivery, so that a page loaded
 * again does not ask a delivery customer to start over, and does not quietly
 * make their order a collection. Two tabs keep their own.
 *
 * Once the order it was sent with has gone to the shop, all of it is cleared,
 * and the next order starts afresh.
 */
export type Answers = {
  /**
   * Collection or delivery, once the customer has chosen; or delivery where the shop has nothing else, once they have gone
   * on with it. It stays when the shop stops it, so that the customer is told and asked until they choose again. A table's
   * order and a shop that only collects have nothing to choose.
   */
  way: "collection" | "delivery" | null;
  /** The way the shop said it has stopped when the order was sent, until the customer chooses again. A page loaded again has what the shop offers then. */
  stopped: "collection" | "delivery" | null;
  /** The customer has been asked for it on this page. A shop left with one way since then has settled it, and the page says so. */
  wayAsked: boolean;
  /** The shop's charges and offers for the whole bill that are ticked, by id. Null: as the shop has them. */
  billTicked: string[] | null;
  /** The promo code as typed, and the one on the bill (DAN-67). */
  promoText: string;
  promo: string | null;
  /**
   * Why the shop refused the code, or took it off. `away`: it came off when the way of ordering or the phone number was
   * checked. `gone`: it was on the bill, and can no longer be used.
   */
  promoNote: (PromoRefusal & { away?: boolean; gone?: boolean }) | null;
  /** The code last kept off the bill, why, and which bill it was tried on; it stays when its words are put away (DAN-211, text 27). */
  promoOff: PromoOff | null;
  /** The phone number the code is checked for, once the customer has given it. */
  promoPhone: string | null;
  name: string;
  phone: string;
  /** Where to email a confirmation of the order (DAN-313). Empty: nowhere. */
  email: string;
  notes: string;
  /**
   * The shop said this order needs the details after all (a code counted by phone, or a way to pay that needs them): they
   * are asked for before it is sent again, whatever the way to pay (DAN-165).
   */
  mustGiveDetails: boolean;
  address: string;
  postcode: string;
  /** An Uber quote, for the address it was asked for. */
  deliveryQuote: { for: string; quote: DeliveryQuote } | null;
  /**
   * The groups ticked, by id, each with what was listed when it was ticked (`stillTicked`): the order can change beside the
   * tick now, so something new to read asks for it again. A tick stays if its group goes from the order and comes back.
   */
  ticked: Record<ConstraintGroup["id"], string[] | null | undefined>;
  payWith: PayWith | null;
  /** What the shop last said the bill comes to, and for which bill. `codeOn`: with no total this time, the promo code that was on the bill before, however many times it was asked since (DAN-211, text 44). */
  priced: { key: string; quote: Quote | null; code: string | null; refusal?: StockRefusal | null; codeOn?: string } | null;
  /** Something is typed in the card form. The form is Stripe's or Square's own, and a new one starts empty. */
  cardTyped: boolean;
  /**
   * Why the last try to pay did not go through, and for which order: none, where it stopped before there was one. The answer
   * can come once the bill is drawn again, and is not for an order that has taken the first one's place. `why` is null where
   * the total was another than the one agreed to: the page says it with the total there is now (DAN-211, text 44).
   */
  payFailed: { order: string | null; why: string | null } | null;
  /** Somebody else at the table changed the bill while this guest was paying for it: what was on it before (`cartSays`), until they have looked at the order (DAN-211, text 44). */
  tableChanged: string | null;
};

const NOTHING: Answers = {
  way: null,
  stopped: null,
  wayAsked: false,
  billTicked: null,
  promoText: "",
  promo: null,
  promoNote: null,
  promoOff: null,
  promoPhone: null,
  name: "",
  phone: "",
  email: "",
  notes: "",
  mustGiveDetails: false,
  address: "",
  postcode: "",
  deliveryQuote: null,
  ticked: {},
  payWith: null,
  priced: null,
  cardTyped: false,
  payFailed: null,
  tableChanged: null,
};

/** What the customer chose or typed themselves: changed after an order was sent, it is for the next one. */
const THEIRS: ReadonlySet<keyof Answers> = new Set(["way", "billTicked", "promo", "name", "phone", "email", "notes", "address", "postcode"]);

const KEY = "dan.way";
let answers: Answers | null = null;
/** The order they were sent with, by its code, until the shop has it or something is changed for another. */
let order: string | null = null;
/** The bill still shows them (`holdAnswers`), and whether they are to go once it does not. */
let holding = 0;
let leaving = false;
const listeners = new Set<() => void>();

/** What this tab keeps: the way, and the order it was sent with, which can be paid on a bank's own page and come back to a page loaded afresh. */
function load(): Answers {
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(shopKey(KEY)) ?? "null") as { way?: unknown; order?: unknown } | null;
    if (kept?.way !== "collection" && kept?.way !== "delivery") return NOTHING;
    order = typeof kept.order === "string" ? kept.order : null;
    return { ...NOTHING, way: kept.way };
  } catch {
    return NOTHING;
  }
}

function keep() {
  const { way } = readAnswers();
  try {
    if (way) window.sessionStorage.setItem(shopKey(KEY), JSON.stringify({ way, ...(order ? { order } : {}) }));
    else window.sessionStorage.removeItem(shopKey(KEY));
  } catch {
    // Kept in memory while the page is open.
  }
}

/** The answers as they are now. */
export function readAnswers(): Answers {
  if (typeof window === "undefined") return NOTHING;
  return (answers ??= load());
}

export function setAnswer<Key extends keyof Answers>(key: Key, value: Answers[Key]) {
  const now = readAnswers();
  if (Object.is(now[key], value)) return;
  answers = { ...now, [key]: value };
  if (THEIRS.has(key)) {
    order = null;
    keep();
  }
  for (const listener of listeners) listener();
}

/** An order has been placed with these answers. They stay until the shop has it: a card can be refused, and the time to pay can run out. */
export function sentAs(token: string) {
  readAnswers();
  order = token;
  keep();
}

/** This order has gone to the shop: what it was sent with is not the next one's. */
export function orderWent(token: string) {
  readAnswers();
  if (order === token) clearAnswers();
}

/** Forgets all of it: at once, or once the bill that still shows it is gone. This tab forgets at once. */
export function clearAnswers() {
  order = null;
  try {
    window.sessionStorage.removeItem(shopKey(KEY));
  } catch {
    // Nothing to forget.
  }
  if (holding > 0) {
    leaving = true;
    return;
  }
  leaving = false;
  answers = NOTHING;
  for (const listener of listeners) listener();
}

/** The bill shows an order it has placed: it stays as it was sent, under its stamp too. Returns how to let go. */
export function holdAnswers(): () => void {
  holding += 1;
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    holding -= 1;
    if (leaving) clearAnswers();
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** One answer, and how to change it: used as `useState` is. */
export function useAnswer<Key extends keyof Answers>(key: Key): [Answers[Key], (next: Answers[Key] | ((before: Answers[Key]) => Answers[Key])) => void] {
  const value = useSyncExternalStore(
    subscribe,
    () => readAnswers()[key],
    () => NOTHING[key],
  );
  const set = useCallback((next: Answers[Key] | ((before: Answers[Key]) => Answers[Key])) => setAnswer(key, typeof next === "function" ? next(readAnswers()[key]) : next), [key]);
  return [value, set];
}
