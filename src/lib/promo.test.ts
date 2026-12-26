import { describe, expect, it } from "vitest";
import { COPY, type CopyKey } from "./i18n";
import { billOf, codeTyped, formatDay, isPromoOver, isPromoRefusal, isSaid, placeRefusalKey, promoCodeOf, promoRate, promoRefusalText, sameBill, sameOrder, triesAgain, UNCHECKED } from "./promo";

const en = (key: CopyKey) => COPY.en[key];
const zh = (key: CopyKey) => COPY["zh-Hant"][key];

describe("promo codes at checkout (DAN-67)", () => {
  it("takes a code as the shop keeps it, and does not ask about one that cannot be a code", () => {
    expect(promoCodeOf(" lunch10 ")).toBe("LUNCH10");
    expect(promoCodeOf("LUNCH 10")).toBe("LUNCH10");
    expect(promoCodeOf("ab")).toBeNull();
    expect(promoCodeOf("L!")).toBeNull();
    expect(promoCodeOf("A".repeat(21))).toBeNull();
    expect(promoCodeOf("A".repeat(20))).toBe("A".repeat(20));
  });

  it("reads full-width letters, numbers and spaces as ordinary ones (DAN-211, text 27)", () => {
    expect(promoCodeOf("ＬＥＡＦ１０")).toBe("LEAF10");
    expect(promoCodeOf("ｌｅａｆ１０")).toBe("LEAF10");
    expect(promoCodeOf("１２３")).toBe("123");
    expect(promoCodeOf("\u3000ＬＥＡＦ\u3000１０ ")).toBe("LEAF10");
    expect(promoCodeOf("LEａｆ1０")).toBe("LEAF10");
  });

  it("still takes nothing else for a letter or a number (DAN-211, text 27)", () => {
    // Too short, too long, and full-width marks, which are no part of a code however they are typed.
    for (const wrong of ["ＡＢ", "Ａ".repeat(21), "ＬＥＡＦ！", "ＬＥＡＦ－１０"]) expect(promoCodeOf(wrong), wrong).toBeNull();
    // Shapes that only look like letters and numbers: none is read as one, in either case.
    for (const wrong of ["LEAF①", "LEAF⑩", "ﬁve10", "STRAß", "ſale10", "ıtem10", "LEAF¹⁰", "Ⓛeaf10", "𝐋eaf10"]) expect(promoCodeOf(wrong), wrong).toBeNull();
  });

  it("knows a code nobody can use any more from one this order cannot (DAN-211, text 28)", () => {
    for (const code of ["promo_unknown", "promo_paused", "promo_ended", "promo_used_up"]) expect(isPromoOver(code), code).toBe(true);
    for (const code of ["promo_not_started", "promo_wrong_way", "promo_below_minimum", "promo_used_by_you", "promo_needs_phone", "rate_limited"]) expect(isPromoOver(code), code).toBe(false);
  });

  it("says each refusal in the wording agreed, in English and Chinese, with the day, the amount and the way", () => {
    expect(promoRefusalText({ code: "promo_unknown", details: {} }, en, "en", null)).toBe("We don’t recognise that code.");
    expect(promoRefusalText({ code: "promo_unknown", details: {} }, zh, "zh-Hant", null)).toBe("找不到這個優惠碼。");
    expect(promoRefusalText({ code: "promo_not_started", details: { startsOn: "2026-12-12" } }, en, "en", null)).toBe("This code starts on 12\u00a0Dec 2026.");
    expect(promoRefusalText({ code: "promo_not_started", details: { startsOn: "2026-12-12" } }, zh, "zh-Hant", null)).toContain("12");
    expect(promoRefusalText({ code: "promo_ended", details: {} }, en, "en", null)).toBe("This code has ended.");
    expect(promoRefusalText({ code: "promo_paused", details: {} }, en, "en", null)).toBe("This code is paused for now.");
    expect(promoRefusalText({ code: "promo_used_up", details: {} }, en, "en", null)).toBe("This code has been used up.");
    expect(promoRefusalText({ code: "promo_used_by_you", details: {} }, en, "en", null)).toBe("You’ve used this code as many times as allowed.");
    expect(promoRefusalText({ code: "promo_below_minimum", details: { minPence: 1500 } }, en, "en", null)).toBe("Spend £15.00 or more to use this code.");
    expect(promoRefusalText({ code: "promo_below_minimum", details: { minPence: 1500 } }, zh, "zh-Hant", null)).toBe("消費滿 £15.00 才可使用這個優惠碼。");
    expect(promoRefusalText({ code: "promo_wrong_way", details: {} }, en, "en", "delivery")).toBe("This code can’t be used for delivery.");
    expect(promoRefusalText({ code: "promo_wrong_way", details: {} }, zh, "zh-Hant", "eat_in")).toBe("這個優惠碼不適用於堂食。");
    expect(promoRefusalText({ code: "promo_needs_phone", details: {} }, en, "en", null)).toBe("This code needs your phone number.");
    expect(promoRefusalText({ code: "rate_limited", details: {} }, en, "en", null)).toBe("Too many tries. Please wait a few minutes.");
    // A refusal this page does not know yet is said as a code it does not recognise.
    expect(promoRefusalText({ code: "promo_something_new", details: {} }, en, "en", null)).toBe("We don’t recognise that code.");
  });

  it("as the order is sent: the customer's own limit and a missing phone number say so; any other refusal took the code off", () => {
    expect(placeRefusalKey("promo_used_by_you")).toBe("errPromoUsedByYou");
    expect(placeRefusalKey("promo_needs_phone")).toBe("errPromoNeedsPhone");
    expect(en(placeRefusalKey("promo_ended"))).toBe("This code can no longer be used, so it was taken off. Check the new total.");
    expect(placeRefusalKey("promo_paused")).toBe("promoGone");
    expect(placeRefusalKey("sold_out")).toBe("errSoldOut");
    // What the shop says is busy words the refusal (DAN-265); beside any other code it says nothing.
    expect(placeRefusalKey("busy", { kind: "payment_busy", otherWay: true })).toBe("errPayBusyOtherWay");
    expect(placeRefusalKey("busy")).toBe("errBusy");
    expect(placeRefusalKey("sold_out", { kind: "payment_busy", otherWay: true })).toBe("errSoldOut");
    expect(isPromoRefusal("promo_unknown")).toBe(true);
    expect(isPromoRefusal("rate_limited")).toBe(false);
  });

  it("shows a percentage code's rate, and a day as the shop keeps it", () => {
    expect(promoRate({ kind: "percent", value: 1000 })).toBe("10%");
    expect(promoRate({ kind: "percent", value: 1250 })).toBe("12.5%");
    expect(promoRate({ kind: "fixed", value: 200 })).toBe("");
    expect(formatDay("2026-12-31", "en")).toBe("31\u00a0Dec 2026");
    expect(formatDay("not a day", "en")).toBe("not a day");
  });

  it("knows a bill asked for again only to check the code against the way or the phone, or without the code", () => {
    const bill = { lines: [{ number: 1, qty: 1 }], addons: ["bag"], promoCode: "LUNCH10" };
    const checked = { ...bill, fulfilment: "collection" as const, phone: "07700 900123" };
    // The same order and code: the figures stay up, and so does the step.
    expect(sameOrder(bill, checked)).toBe(true);
    expect(sameBill(bill, checked)).toBe(true);
    // The code came off: the same order, a new bill.
    const without = { lines: bill.lines, addons: ["bag"] };
    expect(sameOrder(checked, without)).toBe(true);
    expect(sameBill(checked, without)).toBe(false);
    // Anything else in the order is a new order.
    expect(sameOrder(bill, { ...bill, lines: [{ number: 1, qty: 2 }] })).toBe(false);
    expect(sameOrder(bill, { ...bill, addons: [] })).toBe(false);
    expect(sameOrder({ lines: [] }, { lines: [], addons: [] })).toBe(true);
  });
});

describe("a code left in the box as the customer goes on (DAN-211, text 27)", () => {
  const bill = billOf([{ number: 1, qty: 1 }], "collection", []);
  const off = { typed: "LEAF10", reason: "promo_below_minimum", bill };

  it("is the code however it was typed, and what was typed where it cannot be a code", () => {
    expect(codeTyped(" leaf 10 ")).toBe("LEAF10");
    expect(codeTyped("ＬＥＡＦ１０")).toBe("LEAF10");
    expect(codeTyped(" ab ")).toBe("ab");
    expect(codeTyped("  ")).toBe("");
  });

  it("has been said of this bill once the shop has refused it for it, and not of a changed one or of another code", () => {
    expect(isSaid(off, "LEAF10", bill)).toBe(true);
    expect(isSaid(null, "LEAF10", bill)).toBe(false);
    expect(isSaid(off, "TEN10", bill)).toBe(false);
    expect(isSaid(off, "LEAF10", billOf([{ number: 1, qty: 2 }], "collection", []))).toBe(false);
    expect(isSaid(off, "LEAF10", billOf([{ number: 1, qty: 1 }], "delivery", []))).toBe(false);
    expect(isSaid(off, "LEAF10", billOf([{ number: 1, qty: 1 }], "collection", ["bag"]))).toBe(false);
  });

  it("has not been said where the shop never heard of it: the next press tries it", () => {
    expect(isSaid({ ...off, reason: UNCHECKED }, "LEAF10", bill)).toBe(false);
    expect(promoRefusalText({ code: UNCHECKED, details: {} }, en, "en", null)).toBe("The price could not be worked out. Check your connection and try again.");
    expect(promoRefusalText({ code: UNCHECKED, details: {} }, zh, "zh-Hant", null)).toBe("未能計算價錢。請檢查網絡後再試。");
  });
});

describe("a code that came off (DAN-211, text 27)", () => {
  const bill = billOf([{ number: 1, qty: 1 }], "delivery", []);
  const changed = billOf([{ number: 1, qty: 1 }], "collection", []);
  const off = { typed: "PICKUP", reason: "promo_wrong_way", bill };

  it("is tried again once the way or the dishes change, while it is still the one in the box", () => {
    expect(triesAgain(off, "PICKUP", changed)).toBe(true);
    expect(triesAgain(off, "PICKUP", billOf([{ number: 1, qty: 2 }], "delivery", []))).toBe(true);
    for (const reason of ["promo_below_minimum", "promo_paused", "promo_used_by_you", UNCHECKED]) expect(triesAgain({ ...off, reason }, "PICKUP", changed), reason).toBe(true);
    expect(triesAgain(off, "PICKUP", bill)).toBe(false);
    expect(triesAgain(off, "TEN10", changed)).toBe(false);
    expect(triesAgain(off, "", changed)).toBe(false);
    expect(triesAgain(null, "PICKUP", changed)).toBe(false);
  });

  it("is not tried again by itself where the shop does not know it, or too many were tried", () => {
    for (const reason of ["promo_unknown", "rate_limited"]) expect(triesAgain({ ...off, reason }, "PICKUP", changed), reason).toBe(false);
  });
});
