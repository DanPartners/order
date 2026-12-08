import type { Ordering } from "./types";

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

export type PayWay = "card" | "at_shop" | "bank_transfer";

/**
 * Ways to pay settled when the order is placed, never after collection
 * (RK, 3 Dec 2026, DAN-117): card online, or a bank transfer, which reaches
 * the shop's board only once the shop has the money. What a customer who
 * skipped their details may use.
 */
export const PAID_WHEN_PLACED: readonly PayWay[] = ["card", "bank_transfer"];

/**
 * Whether a customer may skip their details (name and phone, DAN-117): never
 * on a delivery (the driver may need to call), and only where this way of
 * ordering takes a way to pay settled when the order is placed. The cloud
 * refuses anything else (`details_needed`).
 */
export function canSkipDetails(way: Way | null, payWays: readonly PayWay[]): boolean {
  return way !== null && way !== "delivery" && payWays.some((pay) => PAID_WHEN_PLACED.includes(pay));
}

/** The ways to pay offered: after a skip, only those settled when the order is placed. */
export function payWaysOffered(payWays: PayWay[], skipped: boolean): PayWay[] {
  return skipped ? payWays.filter((pay) => PAID_WHEN_PLACED.includes(pay)) : payWays;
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
 * The delivery fee to show: the shop's fixed fee, or for Uber the quote for
 * this address (free over the shop's amount). Null: not known until quoted.
 */
export function deliveryFeeFor(ordering: Ordering, quoteFeePence: number | null, foodPence: number): number | null {
  if (!ordering.deliveryQuoted) return ordering.deliveryFeePence ?? 0;
  if (ordering.deliveryFreeOverPence != null && foodPence >= ordering.deliveryFreeOverPence) return 0;
  return quoteFeePence;
}

/** A UK postcode, roughly, as the server checks it. */
export function postcodeLooksRight(value: string): boolean {
  return /^[A-Z][A-Z0-9]{1,3}[0-9][A-Z]{2}$/.test(value.replace(/\s+/g, "").toUpperCase());
}
