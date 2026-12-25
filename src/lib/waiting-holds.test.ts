import { describe, expect, it } from "vitest";
import { COPY } from "./i18n";
import { mayBeHeld } from "./waiting-holds";

describe("a refusal the customer's own waiting order may have caused (DAN-211, text 05)", () => {
  it("is a code that is used up, or a dish that has just sold out", () => {
    for (const code of ["sold_out", "promo_used_up", "promo_used_by_you"]) expect(mayBeHeld(code)).toBe(true);
    for (const code of ["promo_unknown", "promo_ended", "not_served", "too_large_order", "rate_limited", null, undefined]) expect(mayBeHeld(code)).toBe(false);
  });

  it("says where that order is, in both languages", () => {
    expect(COPY.en.waitingMayUseIt).toBe("Your order waiting for payment may be using it. Open it from the menu to pay.");
    expect(COPY["zh-Hant"].waitingMayUseIt).toBe("可能是你那張等待付款的訂單正在使用，請從餐牌打開該訂單付款。");
  });
});
