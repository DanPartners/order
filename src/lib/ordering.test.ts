import { describe, expect, it } from "vitest";
import { alsoPay, deliveryFeeFor, detailProblems, detailsOptional, offerFor, payWaysFor, postcodeLooksRight, takesStripe } from "./ordering";
import type { Ordering } from "./types";

const basic: Ordering = {
  acceptingOrders: true,
  table: true,
  collection: true,
  delivery: false,
  deliveryFeePence: null,
  deliveryMinimumPence: null,
  payInPerson: true,
  cashOnDelivery: false,
  card: true,
  bankTransfer: false,
};

describe("what a visit may order", () => {
  it("is eat-in from a table's link, and collection otherwise", () => {
    expect(offerFor(basic, "7")).toEqual({ open: true, reason: null, ways: ["eat_in"] });
    expect(offerFor(basic, null)).toEqual({ open: true, reason: null, ways: ["collection"] });
  });

  it("takes nothing new from a table while its bill is out (DAN-130)", () => {
    expect(offerFor(basic, "7", true)).toEqual({ open: false, reason: "table_paying", ways: [] });
    expect(offerFor({ ...basic, open: false }, "7", true)).toMatchObject({ reason: "paused" });
    expect(offerFor(basic, null, true)).toMatchObject({ open: true });
  });

  it("falls back to collection when table ordering is off, or takes no order", () => {
    expect(offerFor({ ...basic, table: false }, "7")).toEqual({ open: true, reason: "table_off", ways: ["collection"] });
    expect(offerFor({ ...basic, table: false, collection: false, delivery: true }, "7")).toEqual({ open: false, reason: "table_off", ways: [] });
  });

  it("takes table orders and collection together where the shop has both on (DAN-143): the table's link orders to the table, any other visit collects", () => {
    const both = { ...basic, table: true, collection: true, delivery: true, deliveryFeePence: 250, deliveryMinimumPence: 1000 };
    expect(offerFor(both, "12")).toEqual({ open: true, reason: null, ways: ["eat_in"] });
    expect(offerFor(both, null)).toEqual({ open: true, reason: null, ways: ["collection", "delivery"] });
    // Table service alone: only by a table's code.
    expect(offerFor({ ...both, collection: false, delivery: false }, null)).toEqual({ open: false, reason: "table_only", ways: [] });
  });

  it("is nothing when the shop takes no online orders, and only by table when that is all", () => {
    expect(offerFor({ ...basic, acceptingOrders: false }, null).open).toBe(false);
    expect(offerFor({ ...basic, collection: false }, null)).toEqual({ open: false, reason: "table_only", ways: [] });
    expect(offerFor({ ...basic, delivery: true }, null).ways).toEqual(["collection", "delivery"]);
  });
});

describe("a shop the owner closed for now (DAN-88)", () => {
  it("offers nothing, from a table link too, and says it is closed rather than not taking online orders", () => {
    const closed = { ...basic, acceptingOrders: false, open: false };
    expect(offerFor(closed, null)).toEqual({ open: false, reason: "paused", ways: [] });
    expect(offerFor(closed, "7")).toEqual({ open: false, reason: "paused", ways: [] });
    // Open, or a cloud from before that does not say: as before.
    expect(offerFor({ ...basic, open: true }, null).reason).toBe(null);
    expect(offerFor({ ...basic, acceptingOrders: false }, null).reason).toBe("closed");
  });
});

describe("ways to pay", () => {
  it("follow the shop's methods, with cash only to the shop's own driver", () => {
    expect(payWaysFor(basic, "collection")).toEqual(["card", "at_shop"]);
    expect(payWaysFor({ ...basic, card: false, bankTransfer: true }, "eat_in")).toEqual(["at_shop", "bank_transfer"]);
    expect(payWaysFor({ ...basic, delivery: true, cashOnDelivery: false }, "delivery")).toEqual(["card"]);
    expect(payWaysFor({ ...basic, delivery: true, cashOnDelivery: true }, "delivery")).toEqual(["card", "at_shop"]);
  });

  it("are each way of ordering's own, where the shop says them (DAN-63)", () => {
    const after = { inPerson: true, card: false, bankTransfer: false };
    const card = { inPerson: false, card: true, bankTransfer: false };
    const transfer = { inPerson: false, card: false, bankTransfer: true };
    // A table pays afterwards, collection pays first, delivery by bank transfer.
    const shop: Ordering = { ...basic, delivery: true, payments: { table: after, collection: card, delivery: transfer } };
    expect(payWaysFor(shop, "eat_in")).toEqual(["at_shop"]);
    expect(payWaysFor(shop, "collection")).toEqual(["card"]);
    expect(payWaysFor(shop, "delivery")).toEqual(["bank_transfer"]);
    // A cloud from before says nothing per way: every way takes what the shop takes.
    expect(payWaysFor({ ...basic, payments: null }, "eat_in")).toEqual(["card", "at_shop"]);
  });

  it("check postcodes as the server roughly does", () => {
    expect(postcodeLooksRight("wd17 1ab")).toBe(true);
    expect(postcodeLooksRight("M1 1AE")).toBe(true);
    expect(postcodeLooksRight("12345")).toBe(false);
  });
});

describe("the delivery fee shown at checkout", () => {
  const uber = { ...basic, delivery: true, deliveryQuoted: true, deliveryFeePence: null, deliveryMinimumPence: 1000, deliveryFreeOverPence: 3000 };
  it("is the shop's fixed fee when it delivers itself", () => {
    expect(deliveryFeeFor({ ...basic, delivery: true, deliveryFeePence: 250 }, null, 1200)).toBe(250);
  });
  it("is unknown for Uber until quoted, then the quote", () => {
    expect(deliveryFeeFor(uber, null, 1200)).toBeNull();
    expect(deliveryFeeFor(uber, 549, 1200)).toBe(549);
  });
  it("is free for food over the shop's amount, quoted or not", () => {
    expect(deliveryFeeFor(uber, null, 3000)).toBe(0);
    expect(deliveryFeeFor(uber, 549, 3120)).toBe(0);
  });
});

describe("an order that may go without your details (DAN-117, DAN-165)", () => {
  it("is for a table order whatever the way to pay: it is brought to the table", () => {
    expect(detailsOptional("eat_in", "at_shop")).toBe(true);
    expect(detailsOptional("eat_in", "card")).toBe(true);
    expect(detailsOptional("eat_in", "bank_transfer")).toBe(true);
  });

  it("is for collection paid when it is placed: by card or bank transfer", () => {
    expect(detailsOptional("collection", "card")).toBe(true);
    expect(detailsOptional("collection", "bank_transfer")).toBe(true);
  });

  it("is never for pay on collection, a delivery, or before the way is known", () => {
    expect(detailsOptional("collection", "at_shop")).toBe(false);
    expect(detailsOptional("collection", null)).toBe(false);
    for (const pay of ["card", "at_shop", "bank_transfer"] as const) expect(detailsOptional("delivery", pay), pay).toBe(false);
    expect(detailsOptional(null, "card")).toBe(false);
  });
});

describe("the customer's name and phone, checked before they go (DAN-165)", () => {
  it("takes a name and a phone the shop can call, as the cloud does", () => {
    expect(detailProblems("Sam", "07700 900123")).toEqual([]);
    expect(detailProblems("  Sam  ", "+44 7700 900123")).toEqual([]);
  });

  it("says which is missing or will not do", () => {
    expect(detailProblems("", "")).toEqual(["name", "phone"]);
    expect(detailProblems("   ", "07700 900123")).toEqual(["name"]);
    expect(detailProblems("Sam", "123456")).toEqual(["phone"]);
    expect(detailProblems("Sam", "1234567890123456")).toEqual(["phone"]);
    expect(detailProblems("Sam", "1234567")).toEqual([]);
  });
});

describe("whose cards go through Stripe, and see Stripe's own ways to pay (DAN-242)", () => {
  const shop = { demo: false, stripePublishableKey: "pk_test_1", squareApplicationId: null, squareLocationId: null };

  it("is a shop with Stripe connected", () => {
    expect(takesStripe(shop)).toBe(true);
    expect(takesStripe({ ...shop, stripePublishableKey: null })).toBe(false);
  });

  it("is not a Square shop, even where the cloud still names a Stripe key", () => {
    expect(takesStripe({ ...shop, squareApplicationId: "sq0idp-1", squareLocationId: "L1" })).toBe(false);
  });

  it("is never a demo, whose card is pretend", () => {
    expect(takesStripe({ ...shop, demo: true })).toBe(false);
  });
});

describe("the line over Stripe's form that names the other ways to pay (DAN-255)", () => {
  it("names only the ways this order can use", () => {
    expect(alsoPay(["card", "at_shop", "bank_transfer"], "collection")).toBe("alsoCounterOrBank");
    expect(alsoPay(["card", "at_shop"], "eat_in")).toBe("alsoCounter");
    expect(alsoPay(["card", "bank_transfer"], "collection")).toBe("alsoBank");
    // To the shop's own driver it is cash, and there is no counter.
    expect(alsoPay(["card", "at_shop", "bank_transfer"], "delivery")).toBe("alsoCashOrBank");
    expect(alsoPay(["card", "at_shop"], "delivery")).toBe("alsoCash");
  });

  it("is not there with no other way", () => {
    expect(alsoPay(["card"], "collection")).toBeNull();
  });
});
