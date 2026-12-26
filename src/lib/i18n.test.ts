import { describe, expect, it } from "vitest";
import { busyKey, COPY, copyFor, errorKey, NO_PHONE, type CopyKey } from "./i18n";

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

/** The brief's table, word for word: what a shop with no number says instead (DAN-273). */
const ASK_AT_THE_SHOP: [CopyKey, string, string][] = [
  ["unreachable", "The shop could not be reached. Check your connection, or ask at the shop.", "未能連接店舖。請檢查網絡，或到店舖查詢。"],
  ["allergenCheckNone", "None of these items list an allergen. If you have an allergy, ask at the shop before ordering.", "這些項目沒有列出致敏原。如有過敏，請在點餐前到店舖查詢。"],
  ["allergenConfirm", "I have checked the allergens. If I have an allergy, I will ask at the shop before ordering.", "我已查看致敏原。如有過敏，我會在點餐前到店舖查詢。"],
  ["myDetailsErrFixed", "The details on this order are needed for it. Ask at the shop to change them.", "這張訂單需要這些資料。如要更改，請到店舖查詢。"],
  ["orderNoAnswer", "We cannot show your order just now. Your order is not lost. Try another connection, or ask at the shop.", "暫時未能顯示你的訂單。訂單並沒有遺失。請轉用其他網絡，或到店舖查詢。"],
  ["statusRejected", "The shop has not received this bank transfer, so the order was not made. If you did pay, ask at the shop.", "店舖沒有收到這筆銀行轉賬，所以訂單沒有成立。如你已付款，請到店舖查詢。"],
  ["statusExpiredTransfer", "The shop did not confirm this bank transfer in time, so the order was not made. If you did pay, ask at the shop.", "店舖未能在時限內確認這筆銀行轉賬，所以訂單沒有成立。如你已付款，請到店舖查詢。"],
  ["refundFailed", "The shop will refund your payment. Ask at the shop if you have questions.", "店舖會退回你的款項，如有疑問請到店舖查詢。"],
  ["notTakingOrders", "This shop is not taking online orders right now. Ask at the shop to order.", "這間店舖現在不接受網上訂單。請到店舖落單。"],
  ["errBusy", "The shop has a lot of orders waiting. Try again in a few minutes, or ask at the shop.", "店舖現在很多訂單。請幾分鐘後再試，或到店舖查詢。"],
  ["errPayBusy", "Online payment is very busy just now. Try again in a few minutes, or ask at the shop.", "網上付款暫時繁忙。請過幾分鐘再試，或到店舖查詢。"],
  ["errTooLarge", "For an order this size, please ask at the shop.", "這麼大的訂單，請到店舖查詢。"],
  ["errGeneric", "That did not work. Try again, or ask at the shop.", "未能完成。請再試，或到店舖查詢。"],
];

describe("a shop with no phone number (DAN-273)", () => {
  it("says to ask at the shop, in both languages, and everything else as before", () => {
    for (const [key, en, zh] of ASK_AT_THE_SHOP) {
      expect(copyFor("en", true)[key], key).toBe(en);
      expect(copyFor("zh-Hant", true)[key], key).toBe(zh);
      expect(copyFor("en", false)[key], key).toBe(COPY.en[key]);
      expect(copyFor("zh-Hant", false)[key], key).toBe(COPY["zh-Hant"][key]);
    }
    expect(copyFor("en", true).send).toBe(COPY.en.send);
  });

  // The button that calls is not drawn without a number. The words for booking a table are not this ticket's.
  it("has a twin for every sentence that says to call the shop", () => {
    const button = ["call", "callShop"];
    for (const [locale, says] of [["en", /call the shop|call them/i], ["zh-Hant", /致電店舖/]] as const) {
      const calling = Object.entries(COPY[locale]).filter(([key, text]) => !button.includes(key) && says.test(text));
      expect(calling.length).toBeGreaterThan(8);
      for (const [key] of calling) {
        for (const language of ["en", "zh-Hant"] as const) expect(NO_PHONE[language][key as CopyKey], `${language} ${key}`).toBeTruthy();
      }
      for (const [key, text] of Object.entries(copyFor(locale, true))) if (!button.includes(key)) expect(text, key).not.toMatch(says);
    }
  });
});

/** The brief's table, word for word: what each pair the shop says beside `busy` is read as (DAN-265). */
const NO_ROOM: [Record<string, unknown>, string, string][] = [
  [
    { kind: "payment_busy", otherWay: true },
    "Online payment is very busy just now. Go back and choose another way to pay, or try again in a few minutes.",
    "網上付款暫時繁忙。請返回選擇其他付款方式，或過幾分鐘再試。",
  ],
  [{ kind: "payment_busy", otherWay: false }, "Online payment is very busy just now. Try again in a few minutes, or call the shop.", "網上付款暫時繁忙。請過幾分鐘再試，或致電店舖。"],
  [
    { kind: "way_busy", otherWay: true },
    "The shop has a lot of orders waiting. Go back and choose another way to pay, or try again in a few minutes.",
    "店舖現在很多訂單。請返回選擇其他付款方式，或過幾分鐘再試。",
  ],
  [{ kind: "way_busy", otherWay: false }, COPY.en.errBusy, COPY["zh-Hant"].errBusy],
];

describe("a shop with no room for the order (DAN-265)", () => {
  it.each(NO_ROOM)("says the brief's words for %o, in both languages", (details, en, zh) => {
    expect(COPY.en[busyKey(details)]).toBe(en);
    expect(COPY["zh-Hant"][busyKey(details)]).toBe(zh);
  });

  // An older cloud and a demo say nothing beside the code.
  it.each([
    {},
    { kind: "payment_busy" },
    { kind: "way_busy" },
    { otherWay: true },
    { otherWay: false },
    { kind: "kitchen_busy", otherWay: true },
    { kind: "kitchen_busy", otherWay: false },
    { kind: "payment_busy", otherWay: "true" },
    { kind: "payment_busy", otherWay: null },
    { kind: "way_busy", otherWay: 1 },
  ])("says today's words for %o", (details) => {
    expect(busyKey(details)).toBe("errBusy");
  });
});

describe("a dish whose number moved (DAN-211, text 81)", () => {
  it("says that the menu has changed, in both languages", () => {
    expect(COPY.en[errorKey("menu_changed")]).toBe("The menu has changed. Check your order and try again.");
    expect(COPY["zh-Hant"][errorKey("menu_changed")]).toBe("餐牌已更改。請檢查訂單後再試。");
  });
});
