import { describe, expect, it } from "vitest";
import { alreadyKey, whatNow, type Found } from "./sent-order";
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

  it("sends a guest at a table to the staff, and anyone else to the shop", () => {
    expect(alreadyKey(found({ fulfilment: "eat_in" })!.order)).toBe("sentAlreadyTable");
    expect(alreadyKey(found()!.order)).toBe("sentAlready");
    expect(alreadyKey(found({ fulfilment: "delivery" })!.order)).toBe("sentAlready");
  });
});
