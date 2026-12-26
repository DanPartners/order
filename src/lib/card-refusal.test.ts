import { describe, expect, it } from "vitest";
import { orderRefusalKey } from "./card-refusal";
import { copyFor } from "./i18n";

describe("what a refused order says where the card cannot be taken (DAN-263)", () => {
  const words = (noPhone: boolean, locale: "en" | "zh-Hant", code: string, ways: Parameters<typeof orderRefusalKey>[1]) => copyFor(locale, noPhone)[orderRefusalKey(code, ways)];

  it("is to try again or call, where there is no counter to pay at", () => {
    for (const code of ["card_unavailable", "payment_unavailable"]) {
      for (const ways of [["card"], ["card", "bank_transfer"], []] as const) {
        expect(words(false, "en", code, [...ways])).toBe("Card payment is not available right now. Nothing was charged. Try again in a few minutes, or call the shop.");
        expect(words(false, "zh-Hant", code, [...ways])).toBe("現在未能用卡付款，沒有扣款。請幾分鐘後再試，或致電店舖。");
      }
      expect(words(true, "en", code, ["card"])).toBe("Card payment is not available right now. Nothing was charged. Try again in a few minutes, or ask at the shop.");
      expect(words(true, "zh-Hant", code, ["card"])).toBe("現在未能用卡付款，沒有扣款。請幾分鐘後再試，或到店舖查詢。");
    }
  });

  it("is today's words where the counter is among the ways", () => {
    for (const code of ["card_unavailable", "payment_unavailable"]) {
      for (const noPhone of [false, true]) {
        expect(words(noPhone, "en", code, ["card", "at_shop"])).toBe("Card payment is not available right now. Choose another way to pay.");
        expect(words(noPhone, "zh-Hant", code, ["card", "at_shop", "bank_transfer"])).toBe("現在未能用卡付款。請選擇其他付款方式。");
      }
    }
  });

  it("changes no other refusal", () => {
    expect(orderRefusalKey("sold_out", ["card"])).toBe("errSoldOut");
    expect(orderRefusalKey("promo_ended", ["card"])).toBe("promoGone");
  });
});
