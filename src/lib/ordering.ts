import { gap } from "./format";
import { ordinary } from "./full-width";
import { toPayAtCounter } from "./bill";
import type { CopyKey } from "./i18n";
import { fill } from "./money";
import type { Ordering, PublicOrder, Shop } from "./types";

export type Way = "eat_in" | "collection" | "delivery";

/** What this visit may order, given the shop's settings and any table link. */
export type Offer = {
  open: boolean;
  /**
   * Why not, or why the table was set aside. `paused`: the owner closed the
   * shop for now (DAN-88). `table_paying`: the table's bill is out, so it
   * takes no new orders until staff let it (DAN-130).
   */
  reason: "paused" | "closed" | "table_off" | "table_only" | "table_paying" | null;
  ways: Way[];
};

/**
 * The cloud refuses anything else; this decides what to offer. Table
 * service, collection and delivery are switches of their own, on alone or
 * together (DAN-143). A phone at a table (DAN-130) orders eat-in when the
 * shop takes table orders, and nothing while the table's bill is out; when
 * the shop does not, it falls back to collection if that is on, and takes no
 * order if not. Any other visit is offered collection and delivery,
 * whichever are on.
 */
export function offerFor(ordering: Ordering, table: string | null, paying = false): Offer {
  if (ordering.open === false) return { open: false, reason: "paused", ways: [] };
  if (!ordering.acceptingOrders) return { open: false, reason: "closed", ways: [] };
  if (table) {
    if (ordering.table) return paying ? { open: false, reason: "table_paying", ways: [] } : { open: true, reason: null, ways: ["eat_in"] };
    return ordering.collection ? { open: true, reason: "table_off", ways: ["collection"] } : { open: false, reason: "table_off", ways: [] };
  }
  const ways: Way[] = [];
  if (ordering.collection) ways.push("collection");
  if (ordering.delivery) ways.push("delivery");
  // Only table ordering is on: order by scanning a table's code.
  return ways.length ? { open: true, reason: null, ways } : { open: false, reason: "table_only", ways: [] };
}

/**
 * Whether nothing is added after a table closed under the phone (DAN-274), until the guest scans again or presses
 * "Order for collection": their next dish would go to the shop without its table. Not where a shop that is taking
 * orders does not collect, as there is no such button to press there.
 */
export function heldAfterClose(ordering: Ordering, closed: boolean): boolean {
  if (!closed) return false;
  const offer = offerFor(ordering, null);
  return !offer.open || offer.ways.includes("collection");
}

export type PayWay = "card" | "at_shop" | "bank_transfer";

/**
 * Ways to pay settled when the order is placed, never after collection
 * (RK, 3 Dec 2026, DAN-117): card online, or a bank transfer, which reaches
 * the shop's board only once the shop has the money. What a collection order
 * sent without the customer's details may use.
 */
export const PAID_WHEN_PLACED: readonly PayWay[] = ["card", "bank_transfer"];

/**
 * Whether an order to pay at the counter waits for its payment before the
 * shop starts it (DAN-239): every one, but a table's where the owner has
 * tables pay at the end. A cloud from before that choice: every one.
 */
export function paidBeforeStart(ordering: Ordering, way: Way): boolean {
  return !(way === "eat_in" && ordering.tablePaysAtEnd === true);
}

/**
 * Whether an order's page reads the shop again while it is open (DAN-211, text
 * 71): only a table's, still to pay at the counter and waiting in New, where
 * the owner changing when tables pay changes what the guest has to do.
 */
export function readsShopAgain(order: Pick<PublicOrder, "status" | "fulfilment" | "payment"> | null): boolean {
  return order !== null && order.fulfilment === "eat_in" && order.status === "new" && toPayAtCounter(order);
}

/**
 * Whether an order may go without the customer's details (name and phone,
 * DAN-117), for the way to pay they chose (RK, 17 Dec 2026, DAN-165): always
 * on a table order, which is brought to the table; on collection only when it
 * is paid as it is placed, by card or bank transfer; never on a delivery (the
 * driver may need to call). Such an order goes to the kitchen without them,
 * and the customer adds them on the order page after (`setMyDetails`). The
 * cloud refuses anything else sent without them (`details_needed`).
 */
export function detailsOptional(way: Way | null, payWith: PayWay | null): boolean {
  if (way === "eat_in") return true;
  return way === "collection" && payWith !== null && PAID_WHEN_PLACED.includes(payWith);
}

/**
 * Whether the checkout asks where to email a confirmation of the order, which
 * the customer may leave empty (DAN-313): for a collection or a delivery, at a
 * shop that can email. Not at a table, where the guest sits with the shop and
 * the order's own page can email the bill; nor in a demo, which sends nothing.
 * A cloud from before confirmations is known by not saying who sells, which
 * came with them (DAN-312).
 */
export function asksForEmail(shop: Pick<Shop, "demo" | "emailBills" | "seller">, way: Way | null): boolean {
  return way !== null && way !== "eat_in" && Boolean(shop.emailBills) && !shop.demo && shop.seller !== undefined;
}

/**
 * What is wrong with a name and phone before they are sent: none, or `name`
 * (empty) and `phone` (not 7 to 15 digits), as the cloud checks them. Used at
 * checkout and on the order page, where they are added after (DAN-165).
 */
export function detailProblems(name: string, phone: string): ("name" | "phone")[] {
  const problems: ("name" | "phone")[] = [];
  if (!name.trim()) problems.push("name");
  const digits = phone.replace(/\D/g, "").length;
  if (digits < 7 || digits > 15) problems.push("phone");
  return problems;
}

/**
 * The ways to pay for this kind of order. Each way of ordering has its own
 * (DAN-63): the shop says what each takes now, and refuses anything else. A
 * cloud from before says only what the shop takes at all, with cash only to
 * the shop's own driver.
 */
export function payWaysFor(ordering: Ordering, way: Way): PayWay[] {
  const own = ordering.payments?.[way === "eat_in" ? "table" : way];
  const takes = own ?? {
    card: ordering.card,
    inPerson: way === "delivery" ? ordering.cashOnDelivery : ordering.payInPerson,
    bankTransfer: ordering.bankTransfer,
  };
  const ways: PayWay[] = [];
  if (takes.card) ways.push("card");
  if (takes.inPerson) ways.push("at_shop");
  if (takes.bankTransfer) ways.push("bank_transfer");
  return ways;
}

/**
 * Whether the shop's cards go through Stripe, so the checkout shows Stripe's
 * own ways to pay (DAN-242). A Square shop's go through its Square account
 * (DAN-98), and a demo's card is pretend, with Stripe never loaded (DAN-110):
 * both keep Dan's Card choice.
 */
export function takesStripe(shop: Pick<Shop, "demo" | "stripePublishableKey" | "squareApplicationId" | "squareLocationId">): boolean {
  return !shop.demo && Boolean(shop.stripePublishableKey) && !(shop.squareApplicationId && shop.squareLocationId);
}

/** Whether the shop's cards go through its Square account, so the checkout has Square's own form (DAN-98). Never a demo's. */
export function takesSquare(shop: Pick<Shop, "demo" | "squareApplicationId" | "squareLocationId">): boolean {
  return !shop.demo && Boolean(shop.squareApplicationId && shop.squareLocationId);
}

/**
 * The delivery fee to show: the shop's fixed fee, or for Uber the quote for
 * this address (free over the shop's amount). Null: not known until quoted.
 */
export function deliveryFeeFor(ordering: Ordering, quoteFeePence: number | null, foodPence: number): number | null {
  if (!ordering.deliveryQuoted) return ordering.deliveryFeePence ?? 0;
  if (ordering.deliveryFreeOverPence != null && foodPence >= ordering.deliveryFreeOverPence) return 0;
  return quoteFeePence;
}

/**
 * What delivery costs and asks for, under the choice of it. A minimum of nothing is not said, and no charge is said as
 * free delivery, never as £0.00 (DAN-211, text 29). A courier's charge is not known until the address is.
 */
export function deliveryHint(ordering: Ordering, t: (key: CopyKey) => string, money: (pence: number) => string, locale: string): string {
  const minimum = (ordering.deliveryMinimumPence ?? 0) > 0 ? fill(t("minimumOrder"), { amount: money(ordering.deliveryMinimumPence ?? 0) }) : "";
  if (ordering.deliveryQuoted) {
    const over = ordering.deliveryFreeOverPence;
    const free = over == null ? "" : over > 0 ? fill(t("freeDeliveryOver"), { amount: money(over) }) : t("freeDelivery");
    return [t("wayUberHint"), [minimum, free].filter(Boolean).join(" · ")].filter(Boolean).join(gap(locale));
  }
  const fee = ordering.deliveryFeePence ?? 0;
  const charge = fee > 0 ? `${t("deliveryFee")} ${money(fee)}` : t("freeDelivery");
  return `${t("wayDeliveryHint")}${gap(locale)}${[charge, minimum].filter(Boolean).join(" · ")}`;
}

/**
 * "Delivery area: within 3 miles" (DAN-211, text 33), with the owner's own words in the page's language, or in the
 * other where only that one is written. Null where the owner wrote nothing.
 */
export function deliveryAreaLine(ordering: Ordering, t: (key: CopyKey) => string, locale: string): string | null {
  const [own, other] = locale === "zh-Hant" ? [ordering.deliveryAreaZh, ordering.deliveryAreaEn] : [ordering.deliveryAreaEn, ordering.deliveryAreaZh];
  const area = own?.trim() || other?.trim();
  return area ? fill(t("deliveryArea"), { area }) : null;
}

/** The most letters the shop takes in an address (DAN-211, text 29). */
export const MAX_ADDRESS = 120;

/** The most letters the shop takes in a note. */
export const MAX_NOTE = 200;

/** Characters as the shop counts them: one that takes two halves in the browser is one. */
export const lettersIn = (text: string): number => [...text].length;

/** Whether the shop would refuse the address as too long: it counts it with the spaces run together. */
export const addressTooLong = (address: string): boolean => lettersIn(address.trim().split(/\s+/).join(" ")) > MAX_ADDRESS;

/** How long the note is as the shop counts it: without the spaces around it. */
export const noteLength = (note: string): number => lettersIn(note.trim());

/** A UK postcode, roughly, as the server checks it, once any full-width letters are ordinary ones (DAN-211, text 27). */
export function postcodeLooksRight(value: string): boolean {
  return /^[A-Z][A-Z0-9]{1,3}[0-9][A-Z]{2}$/i.test(ordinary(value).replace(/\s+/g, ""));
}
