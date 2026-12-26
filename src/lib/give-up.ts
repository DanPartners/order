import { giveUpPayment, loadOrder } from "./api";
import { ApiError } from "./api-error";
import { add, type Basket } from "./basket";
import { readAnswers, setAnswer, type Answers } from "./checkout-answers";
import { offerFor, payWaysFor } from "./ordering";
import type { PaymentStand } from "./payment-stand";
import { readLocal, writeLocal } from "./storage";
import type { Addon, PublicOrder, Shop } from "./types";

/**
 * Giving up an order that waits for its payment, to pay another way
 * (DAN-211, text 05): what to do with each answer of the shop, and putting the
 * order's dishes back on the bill.
 */

export type Ending =
  /** It is given up, or gone, or had ended already: its dishes come back. */
  | { kind: "back" }
  /** It was not given up, and can be tried again: what to say. */
  | { kind: "said"; why: "payAtBank" | "payNotStopped" | "payStopLimited" }
  /** It stands otherwise, with the shop: shown as it is. */
  | { kind: "show"; order: PublicOrder }
  /** The money is taken, and the shop's word that it has the order is still to come. */
  | { kind: "paid" };

/**
 * Whether the bill has the way back from its order: a card order that waits, placed from this checkout, and not a
 * table's, which has its own. A bank transfer and pay at the counter are with the shop already.
 */
export function canGiveUp(placed: { here?: unknown; table?: string; order: { payment: { method: string } } } | null, stamped: boolean): boolean {
  return Boolean(placed?.here && !placed.table) && placed?.order.payment.method === "card" && !stamped;
}

/**
 * Whether an order's own page offers to pay another way: a card order that waits, while Stripe does not have the money
 * (`stand`, DAN-262; null at a Square shop), at a shop that would take it again some other way. A table's order has the
 * table's bill for this. `atTable`: the phone orders from a table's cart now, where these dishes would not be seen.
 */
export function canPayAnotherWay({ order, shop, stand, atTable }: { order: PublicOrder; shop: Shop; stand: PaymentStand | null; atTable: boolean }): boolean {
  const { fulfilment } = order;
  if (order.status !== "awaiting_payment" || order.payment.method !== "card" || fulfilment === "eat_in") return false;
  if (stand === "working" || stand === "checking" || stand === "unsure" || shop.demo || atTable) return false;
  return offerFor(shop.ordering, null).ways.includes(fulfilment) && payWaysFor(shop.ordering, fulfilment).some((way) => way !== "card");
}

const BACK: Ending = { kind: "back" };
const NOT_STOPPED: Ending = { kind: "said", why: "payNotStopped" };

/** Asks the shop to give the order up, and reads its answer. Where the order says more than the answer, it is read. */
export async function tryGiveUp(token: string, options?: Parameters<typeof giveUpPayment>[1]): Promise<Ending> {
  let code = "error";
  try {
    return (await giveUpPayment(token, options)).status === "expired" ? BACK : NOT_STOPPED;
  } catch (error) {
    if (error instanceof ApiError) code = error.code;
  }
  if (code === "not_found") return BACK;
  if (code === "payment_processing") return { kind: "said", why: "payAtBank" };
  // The shop counts tries by the hour: "in a moment" would not be true.
  if (code === "rate_limited") return { kind: "said", why: "payStopLimited" };
  const paid = code === "already_paid";
  // The two with nothing to stop. Anything else could not be stopped just now.
  if (!paid && code !== "bank_transfer" && code !== "not_paying") return NOT_STOPPED;
  const order = await loadOrder(token, options).catch(() => null);
  // Money that was taken is never "given up", whatever else is read.
  if (paid) return order && order.status !== "awaiting_payment" ? { kind: "show", order } : { kind: "paid" };
  if (!order) return NOT_STOPPED;
  return order.status === "expired" ? BACK : { kind: "show", order };
}

/** The order's dishes, first, and what was chosen meanwhile beside them: a dish in both is counted together. */
export function basketBack(sent: Basket, meanwhile: Basket): Basket {
  return meanwhile.reduce((basket, entry) => add(basket, entry, entry.qty), sent);
}

/** No bill has this key, so what the shop said under it is asked for again, and is kept only as the sign that there was one. */
const OLD_BILL = JSON.stringify({ lines: [] });

/** The bill is being worked out again after its order was given up: the customer stays on the step they came back to. */
export const cameBack = (answer: { key: string } | null) => answer?.key === OLD_BILL;

/**
 * The order's dishes go back on the bill: only once the shop has said that it
 * is given up, or gone, or that its time ran out. `sent`: the basket it was
 * sent from. A courier's price can be used once only, so it is asked for
 * again, for the address that stays.
 */
export function putOnBill(sent: Basket) {
  writeLocal({ basket: basketBack(sent, readLocal().basket) });
  const { priced } = readAnswers();
  if (priced) setAnswer("priced", { ...priced, key: OLD_BILL });
  setAnswer("deliveryQuote", null);
}

/**
 * The basket an order was sent from, as far as the order says: its dishes, their choices and the extras the customer
 * ticked. The ones the shop always adds are left to the shop (`addons`: the menu's).
 */
export function orderedBasket(order: Pick<PublicOrder, "lines">, addons: Addon[]): Basket {
  const theirs = new Set(addons.filter((addon) => addon.level !== "bill" && !addon.required).map((addon) => addon.id));
  const lines = order.lines.map((line) => ({
    number: line.number,
    qty: line.qty,
    options: (line.options ?? []).flatMap((option) => option.choiceId ?? []),
    addons: (line.addons ?? []).map((addon) => addon.id).filter((id) => theirs.has(id)),
  }));
  // Two lines that are one line of a basket are counted together.
  return basketBack([], lines);
}

/**
 * What else an order was sent with, back on a bill that does not have it: the order's own page has only what the order
 * says. Anything written or chosen since stays.
 */
export function answersBack(order: PublicOrder, addons: Addon[]) {
  const now = readAnswers();
  const fill = <Key extends keyof Answers>(key: Key, value: Answers[Key]) => {
    if (!readAnswers()[key] && value) setAnswer(key, value);
  };
  if (order.fulfilment !== "eat_in") fill("way", order.fulfilment);
  fill("notes", order.notes);
  fill("name", order.customerName);
  fill("phone", order.phone);
  // The shop keeps the address as one line, the postcode after its last comma.
  if (order.fulfilment === "delivery" && order.address && !now.address && !now.postcode) {
    const at = order.address.lastIndexOf(", ");
    fill("address", at < 0 ? order.address : order.address.slice(0, at));
    fill("postcode", at < 0 ? "" : order.address.slice(at + 2));
  }
  if (order.promo && !now.promo) {
    setAnswer("promo", order.promo.code);
    setAnswer("promoText", order.promo.code);
  }
  const offered = addons.filter((addon) => addon.level === "bill" && !addon.required).map((addon) => addon.id);
  if (now.billTicked === null && offered.length > 0) setAnswer("billTicked", offered.filter((id) => order.addons?.some((applied) => applied.id === id)));
}

/** The menu is to come up with the bill on the ways to pay: asked by an order's page as it gives the order up, answered once by the bill. */
let waysAsked = false;
export const askForWays = () => {
  waysAsked = true;
};
export const waysAreAsked = () => waysAsked;
export const waysShown = () => {
  waysAsked = false;
};
