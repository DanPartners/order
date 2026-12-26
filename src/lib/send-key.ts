import type { Basket } from "./basket";
import { ordinary } from "./full-width";
import { shopKey } from "./site";
import type { PlaceOrderInput } from "./types";

/**
 * One press, one order (DAN-257). When the line drops just as an order is
 * sent, the shop may have it while this page never hears so, and the customer
 * presses again. So each order goes with a key, and the shop answers a key it
 * has seen with the order it already made: the second press opens that order
 * and makes no other.
 *
 * What the phone keeps beside the basket is a random seed and when it was
 * last used, and while its own order has had no answer, short marks of that
 * order and when it was first sent (DAN-211, text 76): nothing of it that can
 * be read, and for no longer than `GOOD_FOR` from that first send, or from
 * the first send of a table's cart. The key is the seed and a short mark of
 * the order as it is sent, so the same order gives the same key, after a
 * reload too, and an order that has changed gives another. The seed goes once
 * the shop answers with the order: the same dishes later are a new order.
 *
 * The key is as private as the order's own link, which the shop makes from
 * it: never in a log, a message or an address.
 */

const KEY = "dan.send";
/** How long an order with no answer can be sent again as the same one. After that the same dishes are another meal. */
const GOOD_FOR = 3 * 60 * 60 * 1000;
const SEED = /^[0-9a-f]{32}$/;

/**
 * This phone's own order that was sent and has had no answer (DAN-211, text
 * 76). `mark`: its key's. `dishes` marks the basket, to tell a change since.
 * `at`: when that order was first sent.
 */
type Sent = { mark: string; dishes: string; at: number };

/** `cart`: the version of the table's shared cart that was sent, its mark and when it was first sent, while there is no answer for it. */
type Kept = { seed: string; at: number; cart?: { version: number; mark: string; at: number }; sent?: Sent };

/** For this visit, where the browser keeps nothing. */
let memory: Kept | null = null;
/**
 * The order this page sent itself: its mark, and `rest`, a mark of all the key
 * is made of but the dishes. Held by the page alone, as only the page that
 * sent it compares it: after a reload there is none.
 */
let sentHere: { mark: string; rest: string } | null = null;

function keptFrom(value: unknown): Kept | null {
  if (!value || typeof value !== "object") return null;
  const { seed, at, cart, sent } = value as Record<string, unknown>;
  if (typeof seed !== "string" || !SEED.test(seed) || typeof at !== "number" || !Number.isFinite(at)) return null;
  const { version, mark, at: cartAt } = (cart && typeof cart === "object" ? cart : {}) as Record<string, unknown>;
  const own = (sent && typeof sent === "object" ? sent : {}) as Record<string, unknown>;
  return {
    seed,
    at,
    // A cart kept from before it had a time of its own: the record's.
    ...(Number.isInteger(version) && typeof mark === "string" ? { cart: { version: version as number, mark, at: typeof cartAt === "number" && Number.isFinite(cartAt) ? cartAt : at } } : {}),
    ...(typeof own.mark === "string" && typeof own.dishes === "string" && typeof own.at === "number" && Number.isFinite(own.at) ? { sent: { mark: own.mark, dishes: own.dishes, at: own.at } } : {}),
  };
}

function read(now: number): Kept | null {
  let kept = memory;
  try {
    const raw = window.localStorage.getItem(shopKey(KEY));
    if (raw) kept = keptFrom(JSON.parse(raw));
  } catch {
    // Nothing kept by the browser: what this visit remembers.
  }
  if (!kept) return null;
  // Its time over, what opens an order is taken off the phone, not only passed over (DAN-211, text 76). An order's time, and
  // a table's cart's, is from its first send: pressing again moves nothing.
  const good = (at: number) => Math.abs(now - at) < GOOD_FOR;
  const sent = kept.sent && good(kept.sent.at) ? kept.sent : undefined;
  const cart = kept.cart && good(kept.cart.at) ? kept.cart : undefined;
  if (sent === kept.sent && cart === kept.cart && good(kept.at)) return kept;
  // With nothing left that had no answer, the seed goes too: the same dishes are a new order.
  const rest = good(kept.at) && (sent || cart) ? { seed: kept.seed, at: kept.at, ...(cart ? { cart } : {}), ...(sent ? { sent } : {}) } : null;
  write(rest);
  return rest;
}

/** Takes off the phone what is past its time, as a page is loaded: no bill need be opened for it. */
export function forgetOld(now = Date.now()) {
  read(now);
}

function write(kept: Kept | null) {
  memory = kept;
  try {
    if (kept) window.localStorage.setItem(shopKey(KEY), JSON.stringify(kept));
    else window.localStorage.removeItem(shopKey(KEY));
  } catch {
    // Kept in memory for this visit.
  }
}

/** A random seed: 128 bits, as 32 hex digits. */
export function newSeed(random: (bytes: Uint8Array) => Uint8Array = (bytes) => crypto.getRandomValues(bytes)): string {
  return [...random(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** A short mark of some text, 14 hex digits: the same text gives the same mark. It keeps no secret; the seed does. */
export function markOf(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    a = Math.imul(a ^ unit, 2654435761);
    b = Math.imul(b ^ unit, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16).padStart(14, "0");
}

/** What was typed, the same however it was spaced or capitalised: after a reload it is typed again. */
export const words = (text = "") => text.trim().replace(/\s+/g, " ").toLowerCase();

/** A phone number's digits, a UK one the same with its 0 or its +44. */
export const digits = (phone: string) => `0${phone.replace(/\D+/g, "").replace(/^(00)?44/, "").replace(/^0+/, "")}`;

/** One line of an order, or of the basket, the same however its choices were picked. */
const lineText = (line: PlaceOrderInput["lines"][number]) => JSON.stringify([line.number, line.qty, [...(line.options ?? [])].sort(), [...(line.addons ?? [])].sort()]);

/**
 * What makes this order this order: what is on it, how it is had and paid,
 * who it is for and what they said. Not what was ticked to confirm it, nor
 * the courier's price, which is asked for again.
 */
function orderMark(order: PlaceOrderInput): string {
  const lines = order.lines.map(lineText);
  return markOf(
    JSON.stringify([
      order.tableToken ?? "",
      order.fulfilment ?? "",
      order.payWith,
      words(order.customerName),
      order.phone.trim() ? digits(order.phone) : "",
      words(order.notes),
      words(order.address),
      words(ordinary(order.postcode ?? "")).replace(/ /g, ""),
      words(order.promoCode),
      [...(order.addons ?? [])].sort(),
      lines.sort(),
    ]),
  );
}

/** One version of a table's cart is one order, however it is paid. */
const cartMark = (tableToken: string, version: number) => markOf(JSON.stringify([tableToken, version]));

function keyWith(mark: string, now: number, cart?: { version: number }): string {
  const kept = read(now);
  const seed = kept?.seed ?? newSeed();
  // Kept before the order goes: a page closed or reloaded meanwhile sends the same one.
  write({ seed, at: now, ...(cart ? { cart: { version: cart.version, mark, at: kept?.cart?.mark === mark ? kept.cart.at : now } } : {}), ...(kept?.sent ? { sent: kept.sent } : {}) });
  return `${seed}-${mark}`;
}

/** The key to send this phone's own order with. */
export function orderKey(order: PlaceOrderInput, now = Date.now()): string {
  return keyWith(orderMark(order), now);
}

/** The key to send the table's shared cart with (DAN-136), at the version this phone shows. */
export function cartKey(tableToken: string, version: number, now = Date.now()): string {
  return keyWith(cartMark(tableToken, version), now, { version });
}

/** The version of this table's cart that this phone sent and has had no answer for. Null when there is none. */
export function unansweredCart(tableToken: string, now = Date.now()): number | null {
  const cart = read(now)?.cart;
  return cart && cart.mark === cartMark(tableToken, cart.version) ? cart.version : null;
}

const dishesMark = (basket: Basket) => markOf(JSON.stringify(basket.map(lineText).sort()));
const restMark = (order: PlaceOrderInput) => orderMark({ ...order, lines: [] });

/**
 * This phone's own order is going to the shop: remembered until the shop
 * answers, so that it can be asked about. Gives the way back, for where the
 * shop refuses it: what was kept before is kept again, or nothing.
 */
export function keepSent(order: PlaceOrderInput, basket: Basket, now = Date.now()): (later?: number) => void {
  const kept = read(now);
  if (!kept) return () => undefined;
  const before = kept.sent;
  const here = sentHere;
  const mark = orderMark(order);
  sentHere = { mark, rest: restMark(order) };
  write({ ...kept, sent: { mark, dishes: dishesMark(basket), at: before?.mark === mark ? before.at : now } });
  return (later = Date.now()) => {
    sentHere = here;
    const current = read(later);
    if (current) write({ seed: current.seed, at: current.at, ...(current.cart ? { cart: current.cart } : {}), ...(before ? { sent: before } : {}) });
  };
}

/** The key of this phone's own order that has had no answer. Null when there is none. */
export function unansweredKey(now = Date.now()): string | null {
  const kept = read(now);
  return kept?.sent ? `${kept.seed}-${kept.sent.mark}` : null;
}

/** Whether that order was sent by this page, and not by one from before it was loaded again. */
export function sentByThisPage(now = Date.now()): boolean {
  const sent = read(now)?.sent;
  return Boolean(sent) && sent?.mark === sentHere?.mark;
}

/**
 * Whether the bill has been changed since that order was sent, as its key
 * would tell it. `order`: what a press would send now, or null where that is
 * not a whole order. A page loaded again has only the basket to go by: what
 * was typed and chosen is not kept on the phone.
 */
export function billChanged(order: PlaceOrderInput | null, basket: Basket, now = Date.now()): boolean {
  const sent = read(now)?.sent;
  if (!sent) return false;
  if (dishesMark(basket) !== sent.dishes) return true;
  return sent.mark === sentHere?.mark && (order === null || restMark(order) !== sentHere.rest);
}

/** The shop has no such order: there is nothing to ask about. The seed stays. */
export function forgetSent(now = Date.now()) {
  const kept = read(now);
  if (kept?.sent) write({ seed: kept.seed, at: kept.at, ...(kept.cart ? { cart: kept.cart } : {}) });
}

/** The shop answered with the order: the next one is a new order, whatever is on it. */
export function sendAnswered() {
  write(null);
}

/** The shop refused the table's cart: this phone has no order there to ask about. */
export function cartRefused(now = Date.now()) {
  const kept = read(now);
  if (kept?.cart) write({ seed: kept.seed, at: kept.at, ...(kept.sent ? { sent: kept.sent } : {}) });
}
