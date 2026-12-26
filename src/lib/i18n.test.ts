import { describe, expect, it } from "vitest";
import { REFUSALS } from "./bookings";
import { allergenName, busyKey, COPY, copyFor, errorKey, NO_PHONE, type CopyKey } from "./i18n";
import { ALLERGENS } from "./types";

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
    expect(COPY.en.statusPreparing).toBe("Your order is being prepared.");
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

/** The names this site no longer uses, each with the one it has (DAN-301). */
const OLD_NAMES: Record<"en" | "zh-Hant", RegExp> = {
  en: /receipt|restaurant|card form|\btap\b|\bpick\b|delivery price/i,
  "zh-Hant": /帳單|收據|櫃枱|店員|餐廳|示範店舖|商店|店鋪|送貨地址|郵遞區號|總數|做好|枱上點餐|打開|本頁/,
};
/** Words the shop owner agreed, or that a brief gave, as they are. */
const SAID_PLEASE: CopyKey[] = ["errTooLarge", "errPromoTries", "demoDetails"];

describe("one name for one thing (DAN-301)", () => {
  it("has no name that was given up", () => {
    for (const locale of ["en", "zh-Hant"] as const) {
      for (const noPhone of [false, true]) {
        for (const [key, text] of Object.entries(copyFor(locale, noPhone))) {
          expect(text, key).not.toMatch(OLD_NAMES[locale]);
        }
      }
    }
  });

  it("calls what a delivery costs the delivery fee while it is worked out too", () => {
    expect(COPY.en.feeWorking).toBe("Working out the delivery fee…");
    expect(COPY["zh-Hant"].feeWorking).toBe("正在計算運費…");
  });

  it("does not say please for a routine step", () => {
    for (const [key, text] of Object.entries(COPY.en)) if (!SAID_PLEASE.includes(key as CopyKey)) expect(text, key).not.toMatch(/please/i);
  });

  it("starts a line that stands alone with a capital", () => {
    // A word that belongs to a figure or to a longer sentence has none: "3 items", "15 min", "from £6.80".
    const partOf: CopyKey[] = ["item", "items", "each", "inOrder", "priceFrom", "waitMinutesUnit", "demoNewTab", "privacyNotice", "headOnline", "headCounter", "headLeaving", "headBank", "headCash", "promoWayCollection", "promoWayDelivery", "promoWayEatIn"];
    for (const [key, text] of Object.entries(COPY.en)) if (!partOf.includes(key as CopyKey)) expect(text, key).toMatch(/^[A-Z{+0-9]/);
  });

  it("is set with the marks of type, not the keyboard's: a curly apostrophe, one ellipsis, no space that lets a figure leave its unit", () => {
    for (const locale of ["en", "zh-Hant"] as const) {
      for (const noPhone of [false, true]) {
        for (const [key, text] of Object.entries(copyFor(locale, noPhone))) {
          expect(text, key).not.toMatch(/['"]|\.\.\.|\d x |[\u2013\u2014]/);
          expect(text, key).not.toMatch(/(\d|\{n\}) (minutes?|hours?|people|person|letters|characters|分鐘|小時|位|個字)/);
        }
      }
    }
  });

  it("names the same figures and places in both languages", () => {
    const marks = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
    for (const key of Object.keys(COPY.en) as CopyKey[]) expect(marks(COPY["zh-Hant"][key]), key).toEqual(marks(COPY.en[key]));
  });
});

describe("the 14 allergens", () => {
  it("have the names the law gives them (DAN-309), always in English, and on a page in Chinese beside the Chinese", () => {
    const inEnglish = ["Celery", "Cereals containing gluten", "Crustaceans", "Eggs", "Fish", "Lupin", "Milk", "Molluscs", "Mustard", "Nuts", "Peanuts", "Sesame", "Soya", "Sulphur dioxide and sulphites"];
    const inChinese = ["芹菜", "含麩質穀物", "甲殼類", "蛋", "魚", "羽扇豆", "奶", "軟體動物", "芥末", "堅果", "花生", "芝麻", "大豆", "二氧化硫及亞硫酸鹽"];
    expect(ALLERGENS.map((each) => allergenName(each, "en"))).toEqual(inEnglish);
    // The two names keep to one line: "蛋" is not left at the end of one with "Eggs" on the next.
    expect(ALLERGENS.map((each) => allergenName(each, "zh-Hant"))).toEqual(inChinese.map((name, at) => `${name}\u00a0${inEnglish[at]}`));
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

  it("says only to order again where an order's card cannot be taken (DAN-262)", () => {
    expect(copyFor("en", false).orderNoCard).toBe("Card payment is not available right now. Already paid? Do not pay again: this page changes by itself. Not paid? Order again and pay another way, or call the shop.");
    expect(copyFor("en", true).orderNoCard).toBe("Card payment is not available right now. Already paid? Do not pay again: this page changes by itself. Not paid? Order again and pay another way.");
    expect(copyFor("zh-Hant", false).orderNoCard).toBe("現在未能用卡付款。如已付款，請勿再次付款，這一頁會自動更新。如未付款，請重新點餐並選擇其他付款方式，或致電店舖。");
    expect(copyFor("zh-Hant", true).orderNoCard).toBe("現在未能用卡付款。如已付款，請勿再次付款，這一頁會自動更新。如未付款，請重新點餐並選擇其他付款方式。");
  });

  it("says nothing was charged there once the shop's word is that the bank does not have it (DAN-262)", () => {
    expect(copyFor("en", false).orderNoCardNotCharged).toBe("Card payment is not available right now. Nothing was charged. Order again and pay another way, or call the shop.");
    expect(copyFor("en", true).orderNoCardNotCharged).toBe("Card payment is not available right now. Nothing was charged. Order again and pay another way.");
    expect(copyFor("en", false).orderNoCardNotChargedAnother).toBe("Card payment is not available right now. Nothing was charged. Pay another way, or call the shop.");
    expect(copyFor("en", true).orderNoCardNotChargedAnother).toBe("Card payment is not available right now. Nothing was charged. Pay another way.");
    expect(copyFor("zh-Hant", false).orderNoCardNotCharged).toBe("現在未能用卡付款，沒有扣款。請重新點餐並選擇其他付款方式，或致電店舖。");
    expect(copyFor("zh-Hant", true).orderNoCardNotCharged).toBe("現在未能用卡付款，沒有扣款。請重新點餐並選擇其他付款方式。");
    expect(copyFor("zh-Hant", false).orderNoCardNotChargedAnother).toBe("現在未能用卡付款，沒有扣款。請改用其他付款方式，或致電店舖。");
    expect(copyFor("zh-Hant", true).orderNoCardNotChargedAnother).toBe("現在未能用卡付款，沒有扣款。請改用其他付款方式。");
  });

  // The button that calls is not drawn without a number, and nor is the line under an order on its way (DAN-211, text 31).
  // The words for booking a table have their own test below.
  it("has a twin for every sentence that says to call the shop", () => {
    const button = ["call", "callShop", "orderLate"];
    for (const [locale, says] of [["en", /call the shop|call them/i], ["zh-Hant", /致電店舖/]] as const) {
      const calling = Object.entries(COPY[locale]).filter(([key, text]) => !button.includes(key) && says.test(text));
      expect(calling.length).toBeGreaterThan(8);
      for (const [key] of calling) {
        for (const language of ["en", "zh-Hant"] as const) expect(NO_PHONE[language][key as CopyKey], `${language} ${key}`).toBeTruthy();
      }
      for (const [key, text] of Object.entries(copyFor(locale, true))) if (!button.includes(key)) expect(text, key).not.toMatch(says);
    }
  });

  it("has a twin for every sentence that gives the shop's number", () => {
    // Drawn only where there is a number.
    const but = ["bookMore", "notAccepted"];
    const numbered = (Object.keys(COPY.en) as CopyKey[]).filter((key) => !but.includes(key) && COPY.en[key].includes("{phone}"));
    expect(numbered.length).toBeGreaterThan(2);
    for (const locale of ["en", "zh-Hant"] as const) for (const key of numbered) expect(copyFor(locale, true)[key], `${locale} ${key}`).not.toContain("{phone}");
  });

  it("names nobody to call anywhere on the booking pages, refusals included (DAN-211, text 53)", () => {
    // "Call us on {phone}" is drawn only with a number.
    const but = ["bookMore"];
    const booking = [...(Object.keys(COPY.en) as CopyKey[]).filter((key) => key.startsWith("book")), ...Object.values(REFUSALS)];
    for (const [locale, says] of [["en", /\bcall\b/i], ["zh-Hant", /致電/]] as const) {
      const calling = booking.filter((key) => !but.includes(key) && says.test(COPY[locale][key]));
      expect(calling.length).toBeGreaterThanOrEqual(10);
      for (const key of calling) expect(copyFor(locale, true)[key], `${locale} ${key}`).not.toMatch(says);
    }
  });

  it("says a largest party of one as one person, where there is a number to call (DAN-211, text 53)", () => {
    expect(COPY.en.bookTooManyOne).toBe("Online we take 1\u00a0person. For more, call us.");
    expect(COPY["zh-Hant"].bookTooManyOne).toBe("網上訂座最多 1\u00a0位，人數更多請致電。");
  });

  it("says these on the booking pages, word for word (DAN-211, text 53)", () => {
    const words: [CopyKey, string, string][] = [
      ["bookTooManyOne", "Online we take 1\u00a0person.", "網上訂座最多 1\u00a0位。"],
      ["bookMoreCall", "More than {n}? Ask at the shop.", "多於 {n}\u00a0位？請到店舖查詢。"],
      ["errBookingsFull", "Online booking is full for today. Ask at the shop.", "今日網上訂座已滿，請到店舖查詢。"],
      ["errBookingsOff", "We are not taking bookings online now. Ask at the shop.", "現時不接受網上訂座，請到店舖查詢。"],
      ["errBookingLimited", "Too many bookings from here. Try again later.", "這裡的訂座次數太多，請稍後再試。"],
      ["errBookingGone", "This booking link no longer works. Use the link in your latest email, or ask at the shop.", "此訂座連結已失效，請使用最新電郵中的連結，或到店舖查詢。"],
      ["errTooLate", "The booking time has come, so it cannot be cancelled online. Ask at the shop.", "訂座時間已到，無法在網上取消，請到店舖查詢。"],
      ["bookingStarted", "The booking time has come. To change anything, ask at the shop.", "訂座時間已到，如需更改請到店舖查詢。"],
    ];
    for (const [key, en, zh] of words) {
      expect(copyFor("en", true)[key], key).toBe(en);
      expect(copyFor("zh-Hant", true)[key], key).toBe(zh);
      expect(copyFor("en", false)[key], key).toBe(COPY.en[key]);
      expect(copyFor("zh-Hant", false)[key], key).toBe(COPY["zh-Hant"][key]);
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

describe("the bill says what is missing, and what is too much (DAN-211, text 29)", () => {
  const says = (key: CopyKey, en: string, zh: string) => {
    expect(COPY.en[key], key).toBe(en);
    expect(COPY["zh-Hant"][key], key).toBe(zh);
  };

  it("that an address is too long, and where directions go", () => {
    says("addressLong", "Up to 120\u00a0letters. Go back one step to put directions in the note for the shop.", "最多 120\u00a0個字。指示請返回上一步，寫在給店舖的備註。");
  });

  it("that the note is full, and names nobody to call where there is no number", () => {
    says("noteFull", "The note is full (200\u00a0letters). For anything more, call the shop.", "備註已滿（最多 200\u00a0字）。如需補充，請致電店舖。");
    expect(copyFor("en", true).noteFull).toBe("The note is full (200\u00a0letters).");
    expect(copyFor("zh-Hant", true).noteFull).toBe("備註已滿（最多 200\u00a0字）。");
  });

  it("that 20 of a dish and 30 lines are the most", () => {
    says("lineFull", "20 is the most online. For more, call the shop.", "網上每款最多 20\u00a0份。如需更多，請致電店舖。");
    expect(copyFor("en", true).lineFull).toBe("20 is the most online.");
    expect(copyFor("zh-Hant", true).lineFull).toBe("網上每款最多 20\u00a0份。");
    says("errBasketFull", "Your order has 30\u00a0lines, the most it takes. Send it, then add more.", "你的訂單已有 30\u00a0行，已達上限。請先送出，再加入其他項目。");
  });

  it("how much more food a delivery needs", () => {
    says("deliveryShort", "Add {short} more food for delivery. The {minimum} minimum is without the delivery charge.", "外送最低消費為 {minimum}（不包括運費），還差 {short}。");
  });
});
