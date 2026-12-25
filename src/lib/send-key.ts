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
 * last used: nothing of the order. The key is the seed and a short mark of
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

/** `cart`: the version of the table's shared cart that was sent, and its mark, while there is no answer for it. */
type Kept = { seed: string; at: number; cart?: { version: number; mark: string } };

/** For this visit, where the browser keeps nothing. */
let memory: Kept | null = null;

function keptFrom(value: unknown): Kept | null {
  if (!value || typeof value !== "object") return null;
  const { seed, at, cart } = value as Record<string, unknown>;
  if (typeof seed !== "string" || !SEED.test(seed) || typeof at !== "number" || !Number.isFinite(at)) return null;
  const { version, mark } = (cart && typeof cart === "object" ? cart : {}) as Record<string, unknown>;
  return { seed, at, ...(Number.isInteger(version) && typeof mark === "string" ? { cart: { version: version as number, mark } } : {}) };
}

function read(now: number): Kept | null {
  let kept = memory;
  try {
    const raw = window.localStorage.getItem(shopKey(KEY));
    if (raw) kept = keptFrom(JSON.parse(raw));
  } catch {
    // Nothing kept by the browser: what this visit remembers.
  }
  return kept && Math.abs(now - kept.at) < GOOD_FOR ? kept : null;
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
function markOf(text: string): string {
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
const words = (text = "") => text.trim().replace(/\s+/g, " ").toLowerCase();

/** A phone number's digits, a UK one the same with its 0 or its +44. */
const digits = (phone: string) => `0${phone.replace(/\D+/g, "").replace(/^(00)?44/, "").replace(/^0+/, "")}`;

/**
 * What makes this order this order: what is on it, how it is had and paid,
 * who it is for and what they said. Not what was ticked to confirm it, nor
 * the courier's price, which is asked for again.
 */
function orderMark(order: PlaceOrderInput): string {
  const lines = order.lines.map((line) => JSON.stringify([line.number, line.qty, [...(line.options ?? [])].sort(), [...(line.addons ?? [])].sort()]));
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
  const seed = read(now)?.seed ?? newSeed();
  // Kept before the order goes: a page closed or reloaded meanwhile sends the same one.
  write({ seed, at: now, ...(cart ? { cart: { version: cart.version, mark } } : {}) });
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

/** The shop answered with the order: the next one is a new order, whatever is on it. */
export function sendAnswered() {
  write(null);
}

/** The shop refused the table's cart: this phone has no order there to ask about. */
export function cartRefused(now = Date.now()) {
  const kept = read(now);
  if (kept?.cart) write({ seed: kept.seed, at: kept.at });
}
