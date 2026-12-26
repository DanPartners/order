import { describe, expect, it } from "vitest";
import { COPY } from "./i18n";
import { orderButton, withSum } from "./order-button";

const counter = { payWith: "at_shop", way: "collection", free: false, payFirst: true } as const;

describe("the words on the button that places an order", () => {
  it("say that it means paying, how much and how", () => {
    const words = (locale: "en" | "zh-Hant", asked: Parameters<typeof orderButton>[0]) => withSum(COPY[locale][orderButton(asked)], "£7.00");
    const table = [
      [{ ...counter, payWith: "card" }, "Pay £7.00 now", "立即支付 £7.00"],
      [counter, "Place order and pay £7.00 at the counter", "落單，並到櫃檯支付 £7.00"],
      [{ ...counter, way: "eat_in" }, "Place order and pay £7.00 at the counter", "落單，並到櫃檯支付 £7.00"],
      [{ ...counter, way: "eat_in", payFirst: false }, "Place order and pay £7.00 at the counter before you leave", "落單，並於離開前到櫃檯支付 £7.00"],
      [{ ...counter, payWith: "bank_transfer" }, "Place order and pay £7.00 by bank transfer", "落單，並以銀行轉賬支付 £7.00"],
      [{ ...counter, way: "delivery" }, "Place order and pay £7.00 in cash on delivery", "落單，並於送到時以現金支付 £7.00"],
    ] as const;
    for (const [asked, en, zh] of table) {
      expect(words("en", asked)).toBe(en);
      expect(words("zh-Hant", asked)).toBe(zh);
    }
  });

  it("speak of no payment where there is nothing to pay, however it was to be paid", () => {
    for (const payWith of ["card", "at_shop", "bank_transfer", null] as const) expect(orderButton({ ...counter, payWith, free: true })).toBe("send");
    expect([COPY.en.send, COPY["zh-Hant"].send]).toEqual(["Place order", "落單"]);
  });

  it("leave the sum out while it is not known, with no hole where it stood", () => {
    expect(withSum(COPY.en.payNowSum, null)).toBe("Pay now");
    expect(withSum(COPY["zh-Hant"].payNowSum, null)).toBe("立即支付");
    expect(withSum(COPY.en.sendPayCounter, null)).toBe("Place order and pay at the counter");
    expect(withSum(COPY["zh-Hant"].sendPayCounter, null)).toBe("落單，並到櫃檯支付");
  });

  it("begin with the words that the sentence about a changed total names the button by", () => {
    for (const locale of ["en", "zh-Hant"] as const) {
      const copy = COPY[locale];
      for (const key of ["sendPayCounter", "sendPayLeaving", "sendPayBank", "sendPayCash"] as const) expect(copy[key].startsWith(copy.send), `${locale} ${key}`).toBe(true);
      const named = locale === "en" ? /press (.+?)\.$/ : /請按「(.+?)」。$/;
      expect(copy.payNowSum.startsWith(named.exec(copy.payTotalChanged)![1])).toBe(true);
    }
  });
});
