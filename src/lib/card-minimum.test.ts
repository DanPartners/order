import { describe, expect, it } from "vitest";
import { underCardMinimum } from "./card-minimum";
import { partForError, partsFor, stepOf } from "./checkout-steps";
import { COPY, errorKey } from "./i18n";

describe("less than 30p to pay by card (DAN-263)", () => {
  it("is 29p by card, and not 30p", () => {
    expect(underCardMinimum("card", 29, false)).toBe(true);
    expect(underCardMinimum("card", 1, false)).toBe(true);
    expect(underCardMinimum("card", 0, false)).toBe(true);
    expect(underCardMinimum("card", 30, false)).toBe(false);
  });

  it("is never a free order, nor another way to pay", () => {
    expect(underCardMinimum("card", 0, true)).toBe(false);
    for (const pay of ["at_shop", "bank_transfer", null] as const) {
      expect(underCardMinimum(pay, 29, false), String(pay)).toBe(false);
      expect(underCardMinimum(pay, 0, true), String(pay)).toBe(false);
    }
  });

  it("has the brief's words, said on the step with the order", () => {
    expect(errorKey("card_minimum")).toBe("errCardMinimum");
    expect(COPY.en.errCardMinimum).toBe("Card payments start at 30p. Add something, or take the promo code off.");
    expect(COPY["zh-Hant"].errCardMinimum).toBe("用卡付款最少 30p。請加點其他項目，或移除優惠碼。");
    const parts = partsFor({ ways: ["collection"], way: "collection", checks: 1, free: false, details: false });
    expect(partForError("card_minimum", parts)).toBe("items");
    expect(stepOf("items")).toBe("order");
  });
});
