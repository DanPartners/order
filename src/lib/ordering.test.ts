import { describe, expect, it } from "vitest";
import { addressTooLong, asksForEmail, noteLength, deliveryAreaLine, deliveryFeeFor, deliveryHint, detailProblems, detailsOptional, heldAfterClose, offerFor, paidBeforeStart, payWaysFor, postcodeLooksRight, readsShopAgain, takesSquare, takesStripe } from "./ordering";
import { formatPence } from "./format";
import { COPY, type CopyKey } from "./i18n";
import type { Ordering, PublicOrder } from "./types";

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

  it("reads a postcode in full-width letters, numbers and spaces as an ordinary one (DAN-211, text 27)", () => {
    for (const right of ["ＲＧ１\u3000８ＥＡ", "ｗｄ１７ １ａｂ", "Ｍ１１ＡＥ", "RG1\u3000８eａ"]) expect(postcodeLooksRight(right), right).toBe(true);
    // A wrong one is still wrong, and shapes that only look like letters and numbers are none.
    for (const wrong of ["１２３４５", "ＲＧ１－８ＥＡ", "RG① 8EA", "RG1 8ﬁ", "RG1 8ß"]) expect(postcodeLooksRight(wrong), wrong).toBe(false);
  });
});

describe("when an order to pay at the counter is paid (DAN-239)", () => {
  it("is before the shop starts it, but for a table where the owner has tables pay at the end", () => {
    const atEnd = { ...basic, tablePaysAtEnd: true };
    expect(paidBeforeStart(atEnd, "eat_in")).toBe(false);
    expect(paidBeforeStart(atEnd, "collection")).toBe(true);
    expect(paidBeforeStart(atEnd, "delivery")).toBe(true);
    expect(paidBeforeStart({ ...basic, tablePaysAtEnd: false }, "eat_in")).toBe(true);
    // A cloud from before the choice has every order paid first.
    expect(paidBeforeStart(basic, "eat_in")).toBe(true);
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

describe("whether the checkout asks where to email a confirmation (DAN-313)", () => {
  const shop = { emailBills: true, demo: false, seller: null };

  it("does for a collection and a delivery, at a shop that can email, also before the owner has said who runs it", () => {
    for (const way of ["collection", "delivery"] as const) expect(asksForEmail(shop, way), way).toBe(true);
  });

  it("does not at a table, nor before the customer has said how to have the order", () => {
    for (const way of ["eat_in", null] as const) expect(asksForEmail(shop, way), String(way)).toBe(false);
  });

  it("does not where nothing can be sent: a cloud with no email service, one from before confirmations, or a demo", () => {
    expect(asksForEmail({ ...shop, emailBills: false }, "collection")).toBe(false);
    expect(asksForEmail({ ...shop, emailBills: undefined }, "collection")).toBe(false);
    expect(asksForEmail({ ...shop, seller: undefined }, "collection")).toBe(false);
    expect(asksForEmail({ ...shop, demo: true }, "collection")).toBe(false);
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

  it("is on Square where the shop's account and its place there are both known (DAN-98), and never both", () => {
    const square = { ...shop, squareApplicationId: "sq0idp-1", squareLocationId: "L1" };
    expect(takesSquare(square)).toBe(true);
    expect(takesStripe(square)).toBe(false);
    expect(takesSquare(shop)).toBe(false);
    expect(takesSquare({ ...square, squareLocationId: null })).toBe(false);
    expect(takesSquare({ ...square, demo: true })).toBe(false);
  });
});

describe("when an order's page reads the shop again (DAN-211, text 71)", () => {
  const order = (status: PublicOrder["status"], method: PublicOrder["payment"]["method"] = "at_shop", paid: PublicOrder["payment"]["status"] = "due", fulfilment: PublicOrder["fulfilment"] = "eat_in") => ({
    status,
    fulfilment,
    payment: { method, status: paid },
  });

  it("does while a table's order to pay at the counter waits in New", () => {
    expect(readsShopAgain(order("new"))).toBe(true);
  });

  it("stops once the order is accepted, paid, turned down or cancelled", () => {
    for (const status of ["preparing", "ready", "completed", "rejected", "cancelled", "expired"] as const) expect(readsShopAgain(order(status))).toBe(false);
    expect(readsShopAgain(order("new", "at_shop", "paid"))).toBe(false);
  });

  it("does not for an order paid another way, one for collection or delivery, or one not heard of yet", () => {
    // Where tables pay at the end changes nothing for these, and each reading is the shop with its whole menu.
    expect(readsShopAgain(order("new", "at_shop", "due", "collection"))).toBe(false);
    expect(readsShopAgain(order("new", "card"))).toBe(false);
    expect(readsShopAgain(order("new", "bank_transfer"))).toBe(false);
    expect(readsShopAgain(order("new", "at_shop", "due", "delivery"))).toBe(false);
    expect(readsShopAgain(null)).toBe(false);
  });
});

describe("what delivery costs and asks for, in the choice of it (DAN-211, text 29)", () => {
  const en = (ordering: Partial<Ordering>) => deliveryHint({ ...basic, delivery: true, ...ordering }, (key: CopyKey) => COPY.en[key], formatPence, "en");
  const zh = (ordering: Partial<Ordering>) => deliveryHint({ ...basic, delivery: true, ...ordering }, (key: CopyKey) => COPY["zh-Hant"][key], formatPence, "zh-Hant");

  it("says the charge and the minimum where there are any", () => {
    expect(en({ deliveryFeePence: 250, deliveryMinimumPence: 1500 })).toBe("Brought to your door. Delivery £2.50 · Delivery orders start at £15.00");
  });

  it("leaves a minimum of nothing out, and says no charge as free delivery", () => {
    expect(en({ deliveryFeePence: 250, deliveryMinimumPence: 0 })).toBe("Brought to your door. Delivery £2.50");
    expect(en({ deliveryFeePence: 0, deliveryMinimumPence: null })).toBe("Brought to your door. Free delivery");
    expect(en({ deliveryFeePence: null, deliveryMinimumPence: 1500 })).toBe("Brought to your door. Free delivery · Delivery orders start at £15.00");
    expect(zh({ deliveryFeePence: 0, deliveryMinimumPence: 0 })).toBe("送到府上。免運費");
  });

  it("does the same for a courier, whose charge is not known yet", () => {
    const uber = { deliveryQuoted: true } as const;
    expect(en({ ...uber, deliveryMinimumPence: 0, deliveryFreeOverPence: null })).toBe("Brought by an Uber courier. The fee depends on your address.");
    expect(en({ ...uber, deliveryMinimumPence: 1500, deliveryFreeOverPence: 3000 })).toBe("Brought by an Uber courier. The fee depends on your address. Delivery orders start at £15.00 · Free delivery for food of £30.00 or more");
    expect(en({ ...uber, deliveryMinimumPence: 0, deliveryFreeOverPence: 3000 })).toBe("Brought by an Uber courier. The fee depends on your address. Free delivery for food of £30.00 or more");
    expect(en({ ...uber, deliveryMinimumPence: 0, deliveryFreeOverPence: 0 })).toBe("Brought by an Uber courier. The fee depends on your address. Free delivery");
  });
});

describe("a delivery address longer than the shop takes (DAN-211, text 29)", () => {
  it("is counted as the shop counts it: its characters, with the spaces run together", () => {
    expect(addressTooLong("a".repeat(120))).toBe(false);
    expect(addressTooLong("a".repeat(121))).toBe(true);
    expect(addressTooLong(`  ${"a".repeat(60)}     ${"b".repeat(59)}  `)).toBe(false);
    expect(addressTooLong("𠮷".repeat(120))).toBe(false);
    expect(addressTooLong("𠮷".repeat(121))).toBe(true);
    expect(addressTooLong("")).toBe(false);
  });
});

describe("how long the note is (DAN-211, text 29)", () => {
  it("is counted as the shop counts it: its characters, without the spaces around it", () => {
    expect(noteLength("")).toBe(0);
    expect(noteLength(`  ${"a".repeat(200)}  `)).toBe(200);
    expect(noteLength("𠮷".repeat(200))).toBe(200);
  });
});

describe("after a table closed under a phone (DAN-274)", () => {
  it("adds nothing until the guest scans again or presses Order for collection", () => {
    expect(heldAfterClose(basic, true)).toBe(true);
    expect(heldAfterClose(basic, false)).toBe(false);
  });

  it("holds while the shop takes nothing too, so nothing comes back by itself when it opens", () => {
    expect(heldAfterClose({ ...basic, open: false }, true)).toBe(true);
    expect(heldAfterClose({ ...basic, acceptingOrders: false }, true)).toBe(true);
  });

  it("holds nothing where there is no such button to press: a shop that delivers and does not collect", () => {
    expect(heldAfterClose({ ...basic, collection: false, delivery: true }, true)).toBe(false);
  });
});

describe("how far a shop delivers (DAN-211, text 33)", () => {
  const t = (key: CopyKey) => COPY.en[key];
  const zh = (key: CopyKey) => COPY["zh-Hant"][key];
  const said = (deliveryAreaEn: string | null, deliveryAreaZh: string | null) => ({ deliveryAreaEn, deliveryAreaZh }) as Ordering;

  it("is the shop's words after the colon, in the page's language", () => {
    const both = said("within 3 miles", "3 英里內");
    expect(deliveryAreaLine(both, t, "en")).toBe("Delivery area: within 3 miles");
    expect(deliveryAreaLine(both, zh, "zh-Hant")).toBe("外送範圍：3 英里內");
  });

  it("shows the one language written in both, and nothing where neither is", () => {
    expect(deliveryAreaLine(said("RG1 to RG6 {area} $&", null), zh, "zh-Hant")).toBe("外送範圍：RG1 to RG6 {area} $&");
    expect(deliveryAreaLine(said(null, "3 英里內"), t, "en")).toBe("Delivery area: 3 英里內");
    expect(deliveryAreaLine(said(null, null), t, "en")).toBeNull();
    expect(deliveryAreaLine({} as Ordering, t, "en")).toBeNull();
  });
});
