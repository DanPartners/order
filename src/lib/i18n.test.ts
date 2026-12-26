import { describe, expect, it } from "vitest";
import { REFUSALS } from "./bookings";
import { COPY, copyFor, NO_PHONE, type CopyKey } from "./i18n";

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

  it("says only to order again where an order's card cannot be taken (DAN-262)", () => {
    expect(copyFor("en", false).orderNoCard).toBe("Card payment is not available right now. Already paid? Do not pay again: this page changes by itself. Not paid? Please order again and pay another way, or call the shop.");
    expect(copyFor("en", true).orderNoCard).toBe("Card payment is not available right now. Already paid? Do not pay again: this page changes by itself. Not paid? Please order again and pay another way.");
    expect(copyFor("zh-Hant", false).orderNoCard).toBe("現在未能用卡付款。如已付款，請勿再次付款，本頁會自動更新。如未付款，請重新點餐並選擇其他付款方式，或致電店舖。");
    expect(copyFor("zh-Hant", true).orderNoCard).toBe("現在未能用卡付款。如已付款，請勿再次付款，本頁會自動更新。如未付款，請重新點餐並選擇其他付款方式。");
  });

  // The button that calls is not drawn without a number. The words for booking a table have their own test below.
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

  it("names nobody to call anywhere on the booking pages, refusals included (DAN-211, text 53)", () => {
    // "Call us on {phone}" is drawn only with a number. "Please call the restaurant." is accepted by the brief and waits for RK.
    const but = ["bookMore", "bookMoreCall"];
    const booking = [...(Object.keys(COPY.en) as CopyKey[]).filter((key) => key.startsWith("book")), ...Object.values(REFUSALS)];
    for (const [locale, says] of [["en", /\bcall\b/i], ["zh-Hant", /致電/]] as const) {
      const calling = booking.filter((key) => !but.includes(key) && says.test(COPY[locale][key]));
      expect(calling.length).toBeGreaterThanOrEqual(10);
      for (const key of calling) expect(copyFor(locale, true)[key], `${locale} ${key}`).not.toMatch(says);
    }
  });

  it("says a largest party of one as one person, where there is a number to call (DAN-211, text 53)", () => {
    expect(COPY.en.bookTooManyOne).toBe("Online we take 1 person. For more, please call.");
    expect(COPY["zh-Hant"].bookTooManyOne).toBe("網上訂座最多 1 位，人數更多請致電。");
  });

  it("says these on the booking pages, word for word (DAN-211, text 53)", () => {
    const words: [CopyKey, string, string][] = [
      ["bookTooManyOne", "Online we take 1 person.", "網上訂座最多 1 位。"],
      ["errBookingsFull", "Online booking is full for today. Please ask at the shop.", "今日網上訂座已滿，請到店舖查詢。"],
      ["errBookingsOff", "We are not taking bookings online now. Please ask at the shop.", "現時不接受網上訂座，請到店舖查詢。"],
      ["errBookingLimited", "Too many bookings from here. Try again later.", "這裡的訂座次數太多，請稍後再試。"],
      ["errBookingGone", "This booking link no longer works. Use the link in your latest email, or ask at the shop.", "此訂座連結已失效，請使用最新電郵中的連結，或到店舖查詢。"],
      ["errTooLate", "The booking time has come, so it cannot be cancelled online. Please ask at the shop.", "訂座時間已到，無法在網上取消，請到店舖查詢。"],
      ["bookingStarted", "The booking time has come. To change anything, please ask at the shop.", "訂座時間已到，如需更改請到店舖查詢。"],
    ];
    for (const [key, en, zh] of words) {
      expect(copyFor("en", true)[key], key).toBe(en);
      expect(copyFor("zh-Hant", true)[key], key).toBe(zh);
      expect(copyFor("en", false)[key], key).toBe(COPY.en[key]);
      expect(copyFor("zh-Hant", false)[key], key).toBe(COPY["zh-Hant"][key]);
    }
  });
});

describe("the bill says what is missing, and what is too much (DAN-211, text 29)", () => {
  const says = (key: CopyKey, en: string, zh: string) => {
    expect(COPY.en[key], key).toBe(en);
    expect(COPY["zh-Hant"][key], key).toBe(zh);
  };

  it("that an address is too long, and where directions go", () => {
    says("addressLong", "Up to 120 letters. Go back one step to put directions in the note for the shop.", "最多 120 個字。指示請返回上一步，寫在給店舖的備註。");
  });

  it("that the note is full, and names nobody to call where there is no number", () => {
    says("noteFull", "The note is full (200 letters). For anything more, call the shop.", "備註已滿（最多 200 字）。如需補充，請致電店舖。");
    expect(copyFor("en", true).noteFull).toBe("The note is full (200 letters).");
    expect(copyFor("zh-Hant", true).noteFull).toBe("備註已滿（最多 200 字）。");
  });

  it("that 20 of a dish and 30 lines are the most", () => {
    says("lineFull", "20 is the most online. For more, call the shop.", "網上每款最多 20 份。如需更多，請致電店舖。");
    expect(copyFor("en", true).lineFull).toBe("20 is the most online.");
    expect(copyFor("zh-Hant", true).lineFull).toBe("網上每款最多 20 份。");
    says("errBasketFull", "Your order has 30 lines, the most it takes. Send it, then add more.", "你的訂單已有 30 行，已達上限。請先送出，再加。");
  });

  it("how much more food a delivery needs", () => {
    says("deliveryShort", "Add {short} more food for delivery. The {minimum} minimum is without the delivery charge.", "外送最低消費為 {minimum}（不包括運費），還差 {short}。");
  });
});
