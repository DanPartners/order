import { describe, expect, it } from "vitest";
import { alreadyKey, onlyTakenOff, typedSince, whatNow, type Found, type OnBill } from "./sent-order";
import type { PublicOrder } from "./types";

const found = (patch: Partial<PublicOrder> = {}): Found => ({
  token: "a".repeat(32),
  order: { status: "new", fulfilment: "collection", bankTransfer: null, payment: { method: "at_shop", status: "due" }, ...patch } as PublicOrder,
});
const card = found({ status: "awaiting_payment", payment: { method: "card", status: "due" } });
const transfer = found({
  status: "awaiting_payment",
  payment: { method: "bank_transfer", status: "due" },
  bankTransfer: { accountName: "A", sortCode: "00-00-00", accountNumber: "00000000", reference: "R1", amountPence: 100 },
});

/** DAN-211, text 76: what the page does with the shop's answer about an order that was sent and never heard back about. */
describe("an order that had no answer, asked about", () => {
  it("says nothing where the shop has none", () => {
    expect(whatNow(null, false)).toBe("nothing");
    expect(whatNow(null, true)).toBe("nothing");
  });

  it("says nothing of a card order not yet paid, which the shop does not have", () => {
    expect(whatNow(card, false)).toBe("nothing");
    expect(whatNow(card, true)).toBe("nothing");
  });

  it("opens an order the shop has where nothing has been changed, and asks where something has", () => {
    for (const there of [found(), transfer, found({ status: "new", payment: { method: "card", status: "paid" } }), found({ status: "preparing" })]) {
      expect(whatNow(there, false)).toBe("open");
      expect(whatNow(there, true)).toBe("ask");
    }
  });

  it("opens a table's order either way", () => {
    expect(whatNow(found({ fulfilment: "eat_in" }), true)).toBe("open");
    expect(whatNow(found({ fulfilment: "eat_in" }), false)).toBe("open");
  });

  it("sends a changed bill where the first order is over, and opens it where nothing is changed", () => {
    for (const status of ["completed", "cancelled", "rejected", "expired"] as const) {
      expect(whatNow(found({ status }), true), status).toBe("nothing");
      expect(whatNow(found({ status }), false), status).toBe("open");
      expect(whatNow(found({ status, fulfilment: "eat_in" }), true), status).toBe("nothing");
    }
  });

  it("sends a guest at a table to the staff, and anyone else to the shop", () => {
    expect(alreadyKey(found({ fulfilment: "eat_in" })!.order)).toBe("sentAlreadyTable");
    expect(alreadyKey(found()!.order)).toBe("sentAlready");
    expect(alreadyKey(found({ fulfilment: "delivery" })!.order)).toBe("sentAlready");
  });
});

/** What is typed or chosen on the bill, after the page was loaded again (DAN-211, text 76). */
describe("what has been typed or chosen since, against the order the shop has", () => {
  const order = found({
    customerName: "Alex Chan",
    phone: "07700 900123",
    notes: "Ring the bell",
    fulfilment: "delivery",
    address: "2 Mill Lane, LS1 1AA",
    promo: { code: "TENOFF", kind: "percent", value: 1000, amountPence: -100 },
    addons: [{ id: "bag", nameEn: "Bag", nameZh: "袋", kind: "fixed", value: 10, amountPence: 10 }],
  })!.order;
  const nothing: OnBill = { notes: "", name: "", phone: "", address: "", postcode: "", way: null, payWith: null, promo: null, addons: null, offered: ["bag", "tip"] };

  it("is nothing where nothing is typed, or what is typed is what the order has", () => {
    expect(typedSince(nothing, order)).toBe(false);
    const same: OnBill = { ...nothing, notes: " ring  the bell ", name: "alex chan", phone: "+44 7700 900 123", address: "2 mill lane", postcode: "ls11aa", way: "delivery", payWith: "at_shop", promo: "tenoff", addons: ["bag"] };
    expect(typedSince(same, order)).toBe(false);
    expect(typedSince({ ...nothing, phone: "０７７００ ９００１２３", postcode: "ＬＳ１ １ＡＡ" }, order)).toBe(false);
  });

  it("is anything typed or chosen that the order has not", () => {
    const changed: Partial<OnBill>[] = [
      { notes: "No peanuts" },
      { name: "Ben Chan" },
      { phone: "07700 900124" },
      { address: "3 Mill Lane" },
      { postcode: "LS1 1AB" },
      { way: "collection" },
      { payWith: "card" },
      { promo: "OTHER" },
      { addons: ["bag", "tip"] },
      { addons: [] },
    ];
    for (const patch of changed) expect(typedSince({ ...nothing, ...patch }, order), JSON.stringify(patch)).toBe(true);
    expect(typedSince({ ...nothing, notes: "No peanuts" }, found({ notes: "" })!.order)).toBe(true);
    // A free order has no way to pay to compare, and a table's order no way of having it.
    expect(typedSince({ ...nothing, payWith: "card" }, found({ notes: "", payment: { method: "at_shop", status: "paid", free: true } })!.order)).toBe(false);
    expect(typedSince({ ...nothing, way: "collection" }, found({ notes: "", fulfilment: "eat_in" })!.order)).toBe(false);
  });
});

/** A dish the page itself took off the bill is not a change the customer made (DAN-211, text 76). */
describe("a bill that differs only by what the page took off it", () => {
  const line = (number: number, qty: number) => ({ number, qty, nameEn: "", nameZh: "", unitPricePence: 100 });
  const dish = (number: number, qty: number) => ({ number, qty, options: [], addons: [] });
  const lines = [line(1, 1), line(81, 2)];

  it("is one with the order's other dishes, however many lines they are in", () => {
    expect(onlyTakenOff([dish(81, 2)], lines, [1])).toBe(true);
    expect(onlyTakenOff([dish(81, 1), dish(81, 1)], lines, [1])).toBe(true);
    // Sold out, and still kept in the basket.
    expect(onlyTakenOff([dish(1, 1), dish(81, 2)], lines, [1])).toBe(true);
  });

  it("is not one where nothing was taken off, or the customer has changed a dish too", () => {
    expect(onlyTakenOff([dish(81, 2)], lines, [])).toBe(false);
    expect(onlyTakenOff([dish(81, 3)], lines, [1])).toBe(false);
    expect(onlyTakenOff([dish(81, 2), dish(90, 1)], lines, [1])).toBe(false);
    expect(onlyTakenOff([], lines, [1])).toBe(false);
  });
});
