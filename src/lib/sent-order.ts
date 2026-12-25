import type { Basket } from "./basket";
import { ordinary } from "./full-width";
import type { CopyKey } from "./i18n";
import { missedNote } from "./missed-note";
import { isOver } from "./placed";
import { digits, words } from "./send-key";
import type { PayWith, PublicOrder } from "./types";

/**
 * An order that was sent and never heard back about, once the shop has been
 * asked about it (DAN-211, text 76). `found`: its answer, null where no such
 * order is there.
 */
export type Found = { token: string; order: PublicOrder } | null;

/** A card order not yet paid is not with the shop: nothing was taken for it, and it lapses by itself. */
const withShop = (order: PublicOrder) => !(order.status === "awaiting_payment" && !order.bankTransfer);

/**
 * `nothing`: the shop does not have it, or it is over and the bill has been
 * changed, and a press sends the bill as it now stands. `open`: its page.
 * `ask`: the customer says whether the changed bill goes too. `changed`: the
 * bill has something else on it now. A table's order opens either way, as it
 * did before (DAN-257).
 */
export function whatNow(found: Found, changed: boolean): "nothing" | "open" | "ask" {
  if (!found || !withShop(found.order) || (changed && isOver(found.order.status))) return "nothing";
  return changed && found.order.fulfilment !== "eat_in" ? "ask" : "open";
}

/** What says the shop has the first order: a guest at a table is not sent to the telephone. */
export const alreadyKey = (order: PublicOrder): CopyKey => (order.fulfilment === "eat_in" ? "sentAlreadyTable" : "sentAlready");

/**
 * What is on the bill beside its dishes: what the customer has typed and
 * chosen. Empty or null: nothing. `addons`: the bill's add-ons as ticked, once
 * the customer has touched them; `offered`: the ids of those that can be.
 */
export type OnBill = {
  notes: string;
  name: string;
  phone: string;
  address: string;
  postcode: string;
  way: "collection" | "delivery" | null;
  payWith: PayWith | null;
  promo: string | null;
  addons: string[] | null;
  offered: string[];
};

/**
 * Whether something typed or chosen is not on the order the shop has. After a
 * load there is nothing else to compare it with: the phone keeps none of it.
 * Only what is there counts, as a field still empty has not been changed.
 */
export function typedSince(bill: OnBill, order: PublicOrder): boolean {
  const tight = (text: string) => words(ordinary(text)).replace(/ /g, "");
  const delivered = order.fulfilment === "delivery";
  const { addons } = bill;
  return (
    missedNote(bill.notes, order.notes) !== null ||
    (words(bill.name) !== "" && words(bill.name) !== words(order.customerName)) ||
    (bill.phone.trim() !== "" && digits(ordinary(bill.phone)) !== digits(order.phone)) ||
    (delivered && !words(order.address).includes(words(bill.address))) ||
    (delivered && !tight(order.address ?? "").includes(tight(bill.postcode))) ||
    (bill.way !== null && order.fulfilment !== "eat_in" && bill.way !== order.fulfilment) ||
    (bill.payWith !== null && !order.payment.free && bill.payWith !== order.payment.method) ||
    (bill.promo !== null && words(bill.promo) !== words(order.promo?.code)) ||
    (addons !== null && bill.offered.some((id) => addons.includes(id) !== Boolean(order.addons?.some((applied) => applied.id === id))))
  );
}

/**
 * Whether the bill differs from the order only by the dishes the page itself
 * took off it (`off`: their numbers), and said so: the customer changed none.
 */
export function onlyTakenOff(basket: Basket, ordered: PublicOrder["lines"], off: number[]): boolean {
  if (off.length === 0) return false;
  const left = (lines: { number: number; qty: number }[]) => {
    const counts = new Map<number, number>();
    for (const line of lines) if (!off.includes(line.number)) counts.set(line.number, (counts.get(line.number) ?? 0) + line.qty);
    return JSON.stringify([...counts].sort(([a], [b]) => a - b));
  };
  return basket.length > 0 && left(basket) === left(ordered);
}
