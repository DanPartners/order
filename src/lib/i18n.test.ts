import { describe, expect, it } from "vitest";
import { COPY } from "./i18n";

describe("the copy", () => {
  it("has every shop's fixed words written in, with no word left to fill", () => {
    for (const [locale, dictionary] of Object.entries(COPY)) {
      for (const [key, text] of Object.entries(dictionary)) {
        expect(text, `${locale} ${key}`).not.toMatch(/\{(catalog|item|items|preparing)\}/i);
      }
    }
  });

  it("says Menu, Item, Items and Being prepared in English, and 餐牌, 項目 and 準備中 in Chinese", () => {
    expect(COPY.en.menu).toBe("Menu");
    expect(COPY.en.item).toBe("item");
    expect(COPY.en.items).toBe("items");
    expect(COPY.en.stepPreparing).toBe("Being prepared");
    expect(COPY.en.statusPreparing).toBe("Your order: being prepared.");
    expect(COPY.en.errSoldOut).toMatch(/^An item /);
    expect(COPY["zh-Hant"].menu).toBe("餐牌");
    expect(COPY["zh-Hant"].item).toBe("項目");
    expect(COPY["zh-Hant"].items).toBe("項目");
    expect(COPY["zh-Hant"].stepPreparing).toBe("準備中");
  });

  it("marks the bank transfer the customer makes by hand, apart from Stripe's Pay By Bank App (DAN-242)", () => {
    expect(COPY.en.payBank).toBe("Bank transfer (manual)");
    expect(COPY["zh-Hant"].payBank).toBe("銀行轉賬（手動）");
  });

  it("asks for a note for the shop, not the kitchen", () => {
    expect(COPY.en.notes).toBe("Note for the shop");
    expect(COPY["zh-Hant"].notes).toBe("給店舖的備註");
  });
});
