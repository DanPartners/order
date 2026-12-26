import { describe, expect, it } from "vitest";
import { billFileName, billModel, billNext, numberOnBill, paidAtShop, paidOnline, toPayAtCounter, type BillNext } from "./bill";
import { wrap } from "./bill-image";
import { copyFor } from "./i18n";
import type { KeptAllergens, PublicOrder, Seller, Shop } from "./types";

const shop = { name: "Golden Dragon", nameZh: "金龍", address: "1 High St", city: "Leeds", phone: "0113 496 0000" };
const t = (key: string) => `[${key}]`;

function order(patch: Partial<PublicOrder> = {}): PublicOrder {
  return {
    number: 12,
    status: "new",
    createdAt: "2026-11-30T18:42:00Z",
    customerName: "Alex",
    notes: "",
    fulfilment: "collection",
    table: null,
    lines: [
      {
        number: 81,
        nameEn: "Egg fried rice",
        nameZh: "蛋炒飯",
        qty: 2,
        unitPricePence: 550,
        totalPence: 1100,
        options: [{ nameEn: "Large", nameZh: "大", pricePence: 100 }],
        addons: [],
      },
    ],
    addons: [{ id: "service", nameEn: "Service", nameZh: "服務費", kind: "percent", value: 1000, amountPence: 110 }],
    totalPence: 1210,
    payment: { method: "at_shop", status: "due" },
    clientSecret: null,
    payBy: null,
    ...patch,
  } as PublicOrder;
}

describe("a customer's bill", () => {
  it("says what was ordered, and one still to pay at the counter says it is not paid yet", () => {
    const bill = billModel(shop, order(), "en", t);
    expect(bill.shopName).toBe("Golden Dragon");
    expect(bill.shopLines).toEqual(["1 High St", "Leeds", "0113 496 0000"]);
    expect(bill.order).toBe("[billOrder] #0012");
    // London time.
    expect(bill.when).toBe("30\u00a0Nov 2026, 18:42");
    expect(bill.how).toBe("[wayCollection]");
    expect(bill.rows).toEqual([
      { label: "2\u00a0×\u00a0Egg fried rice", notes: ["Large"], amount: "£11.00", allergens: null },
      { label: "Service", notes: [], amount: "£1.10" },
    ]);
    expect(bill.total).toBe("£12.10");
    expect(bill.notProof).toBe("[billPayCounter]");
    // Unpaid: no payment receipt.
    expect(bill.payment).toBeNull();
  });

  it("hides the not-proof line once paid, and has payment details for an order paid online by card, and one the shop marked paid at the shop (DAN-118)", () => {
    const paid = order({ payment: { method: "card", status: "paid" }, paidPence: 1210 });
    expect(paidOnline(paid)).toBe(true);
    const paidBill = billModel(shop, paid, "en", t);
    expect(paidBill.notProof).toBeNull();
    expect(paidBill.payment).toEqual({ title: "[billPayment]", method: "[billPaidCard]", amountLabel: "[billAmountPaid]", amount: "£12.10", refunded: null });
    // What was taken stays, even when the bill changed afterwards.
    expect(billModel(shop, order({ payment: { method: "card", status: "paid" }, paidPence: 1000 }), "en", t).payment?.amount).toBe("£10.00");
    // Paid at the counter, once the shop marks it: the same part, as at the shop.
    const counter = order({ payment: { method: "at_shop", status: "paid" } });
    expect(paidAtShop(counter)).toBe(true);
    expect(billModel(shop, counter, "en", t).notProof).toBeNull();
    expect(billModel(shop, counter, "en", t).payment).toEqual({ title: "[billPayment]", method: "[billPaidAtShop]", amountLabel: "[billAmountPaid]", amount: "£12.10", refunded: null });
    for (const payment of [{ method: "bank_transfer", status: "paid" }] as const) {
      const bill = billModel(shop, order({ payment }), "en", t);
      // Paid another way: no not-proof line, and no Dan payment receipt.
      expect(bill.notProof, JSON.stringify(payment)).toBeNull();
      expect(bill.payment, JSON.stringify(payment)).toBeNull();
      // How it was paid is said all the same: the customer's copy has it, as the email that confirms an order does (DAN-313).
      expect(bill.paidBy, JSON.stringify(payment)).toBe("[billPaidTransfer]");
    }
    for (const said of [paidBill, billModel(shop, counter, "en", t), billModel(shop, order({ payment: { method: "bank_transfer", status: "due" } }), "en", t)]) expect(said.paidBy).toBeNull();
    // Still to pay: no payment receipt. At the counter, or to the driver, it is not paid yet; any other, and one that is over, is not proof of payment.
    for (const [patch, said] of [
      [{ payment: { method: "at_shop", status: "due" } }, "[billPayCounter]"],
      [{ payment: { method: "at_shop", status: "due" }, status: "ready" }, "[billPayCounter]"],
      [{ payment: { method: "at_shop", status: "due" }, fulfilment: "eat_in" }, "[billNotPaid]"],
      [{ payment: { method: "at_shop", status: "due" }, status: "completed", fulfilment: "eat_in" }, "[billNotPaid]"],
      [{ payment: { method: "at_shop", status: "due" }, fulfilment: "delivery" }, "[billPayDriver]"],
      [{ payment: { method: "at_shop", status: "due" }, status: "completed", fulfilment: "delivery" }, "[billNotProof]"],
      [{ payment: { method: "at_shop", status: "due" }, status: "cancelled" }, "[billNotProof]"],
      [{ payment: { method: "bank_transfer", status: "due" } }, "[billNotProof]"],
      [{ payment: { method: "card", status: "due" } }, "[billNotProof]"],
    ] as const) {
      const bill = billModel(shop, order(patch), "en", t);
      expect(bill.notProof, JSON.stringify(patch)).toBe(said);
      expect(bill.payment, JSON.stringify(patch)).toBeNull();
    }
    const due = billModel(shop, order({ payment: { method: "card", status: "due" } }), "en", t);
    expect(due.notProof).toBe("[billNotProof]");
    expect(due.payment).toBeNull();
    const refunded = billModel(shop, order({ status: "cancelled", refund: "refunded", payment: { method: "card", status: "paid" } }), "en", t);
    expect(refunded.cancelled).toBe("[billCancelled]");
    expect(refunded.notProof).toBeNull();
    expect(refunded.payment?.refunded).toBe("[billRefunded]");
  });

  it("says card only for a card: a bank app and any other way are said as they are, and so is the refund (DAN-244)", () => {
    for (const [onlineWay, paid, back] of [
      // From before the way was kept: by card.
      [undefined, "billPaidCard", "billRefunded"],
      [null, "billPaidCard", "billRefunded"],
      ["card", "billPaidCard", "billRefunded"],
      ["pay_by_bank", "billPaidBankApp", "billRefundedOnline"],
      ["link", "billPaidOnline", "billRefundedOnline"],
      ["other", "billPaidOnline", "billRefundedOnline"],
    ] as const) {
      const payment = { method: "card", status: "paid", onlineWay } as const;
      const bill = billModel(shop, order({ payment }), "en", t);
      expect(bill.payment?.method, String(onlineWay)).toBe(`[${paid}]`);
      expect(bill.payment?.refunded, String(onlineWay)).toBeNull();
      const cancelled = billModel(shop, order({ status: "cancelled", refund: "refunded", payment }), "en", t);
      expect(cancelled.payment?.refunded, String(onlineWay)).toBe(`[${back}]`);
    }
    // A way a newer cloud knows and this page does not: paid online, never by card.
    const newer = { method: "card", status: "paid", onlineWay: "a_new_one" } as unknown as PublicOrder["payment"];
    expect(billModel(shop, order({ payment: newer }), "en", t).payment?.method).toBe("[billPaidOnline]");
    // The counter is the counter, whatever is beside it.
    expect(billModel(shop, order({ payment: { method: "at_shop", status: "paid", onlineWay: null } }), "en", t).payment?.method).toBe("[billPaidAtShop]");
  });

  it("has the promo code after the shop's charges, and says a free order was free (DAN-67)", () => {
    const coded = order({ promo: { code: "LUNCH10", kind: "percent", value: 1000, amountPence: -121 }, totalPence: 1089 });
    expect(billModel(shop, coded, "en", t).rows.slice(1)).toEqual([
      { label: "Service", notes: [], amount: "£1.10" },
      { label: "[promoLine] 10%", notes: [], amount: "−£1.21" },
    ]);
    const words = (key: string) => (key === "promoLine" ? "Code {code}" : `[${key}]`);
    expect(billModel(shop, order({ promo: { code: "FIVEOFF", kind: "fixed", value: 500, amountPence: -500 } }), "en", words).rows.at(-1)).toEqual({ label: "Code FIVEOFF", notes: [], amount: "−£5.00" });
    // Taken to £0: nothing was paid, and the bill says it was a free order, not paid at the shop.
    const free = order({ promo: { code: "FREE", kind: "fixed", value: 5000, amountPence: -1210 }, totalPence: 0, payment: { method: "at_shop", status: "paid", free: true } });
    expect(billModel(shop, free, "en", t).payment).toEqual({ title: "[billPayment]", method: "[freeOrder]", amountLabel: "[billAmountPaid]", amount: "£0.00", refunded: null });
    expect(toPayAtCounter(free)).toBe(false);
  });

  it("says what was paid for a free order the shop has added to and taken the money for (DAN-273)", () => {
    const free = (paidPence?: number) => order({ totalPence: paidPence ?? 0, paidPence, payment: { method: "at_shop", status: "paid", free: true } });
    expect(billModel(shop, free(1240), "en", t).payment).toEqual({ title: "[billPayment]", method: "[billPaidAtShop]", amountLabel: "[billAmountPaid]", amount: "£12.40", refunded: null });
    // Nothing held, or a cloud that does not say: free, as before.
    for (const nothing of [0, undefined]) expect(billModel(shop, free(nothing), "en", t).payment).toEqual({ title: "[billPayment]", method: "[freeOrder]", amountLabel: "[billAmountPaid]", amount: "£0.00", refunded: null });
  });

  it("is still to pay at the counter until the shop marks it paid, while it is open (DAN-118)", () => {
    const due = { payment: { method: "at_shop", status: "due" }, status: "new", fulfilment: "collection" } as const;
    expect(toPayAtCounter(due)).toBe(true);
    expect(toPayAtCounter({ ...due, fulfilment: "eat_in" })).toBe(true);
    expect(toPayAtCounter({ ...due, payment: { method: "at_shop", status: "paid" } })).toBe(false);
    expect(toPayAtCounter({ ...due, payment: { method: "card", status: "due" } })).toBe(false);
    // Over: nothing to pay for here.
    for (const status of ["completed", "cancelled", "expired", "rejected"] as const) expect(toPayAtCounter({ ...due, status }), status).toBe(false);
    // A table that pays at the end is served first (DAN-239): still to pay, until the shop marks it Paid.
    expect(toPayAtCounter({ ...due, status: "completed", fulfilment: "eat_in" })).toBe(true);
    expect(toPayAtCounter({ ...due, status: "completed", fulfilment: "eat_in", payment: { method: "at_shop", status: "paid" } })).toBe(false);
    expect(toPayAtCounter({ ...due, status: "cancelled", fulfilment: "eat_in" })).toBe(false);
    // A cash delivery from before cash on delivery was switched off is paid to the driver, not at the counter.
    expect(toPayAtCounter({ ...due, fulfilment: "delivery" })).toBe(false);
  });

  it("is in the page's language, and says where it goes", () => {
    const zh = billModel(shop, order({ fulfilment: "eat_in", table: "7" }), "zh-Hant", t);
    expect(zh.shopName).toBe("金龍");
    expect(zh.rows[0]).toEqual({ label: "2\u00a0×\u00a0蛋炒飯", notes: ["大"], amount: "£11.00", allergens: null });
    expect(zh.how).toBe("[eatInAt] 7");
    const delivery = billModel(shop, order({ fulfilment: "delivery", address: "2 Mill Lane", deliveryFeePence: 300 }), "en", t);
    expect(delivery.how).toBe("[deliveringTo] 2 Mill Lane");
    expect(delivery.rows.at(-1)).toEqual({ label: "[deliveryFee]", notes: [], amount: "£3.00" });
    // Before the shop has numbered it.
    expect(billModel(shop, order({ number: null }), "en", t).order).toBe("[billOrder]");
  });

  describe("gives the allergens again, as the shop kept them with the order (DAN-308)", () => {
    const eggs = { id: "eggs", nameEn: "Eggs", nameZh: "蛋" };
    const soya = { id: "soya", nameEn: "Soya", nameZh: "大豆" };
    const rice = { nameEn: "Egg fried rice", nameZh: "蛋炒飯" };
    const chilli = { nameEn: "Chilli", nameZh: "辣椒" };
    const listed: KeptAllergens = { listed: [eggs, soya], notGivenFor: [] };
    const none: KeptAllergens = { listed: [], notGivenFor: [] };
    const blank: KeptAllergens = { listed: [], notGivenFor: [rice] };
    const bill = (lines: (KeptAllergens | null | undefined)[], { locale = "en" as "en" | "zh-Hant", phone = shop.phone, table = false } = {}) => {
      const [line] = order().lines;
      const ordered = order({ lines: lines.map((allergens) => ({ ...line, allergens })), ...(table ? { fulfilment: "eat_in" as const, table: "7" } : {}) });
      return billModel({ ...shop, phone }, ordered, locale, (key) => copyFor(locale, phone === "")[key]);
    };
    const says = (allergens: KeptAllergens | null | undefined, locale: "en" | "zh-Hant" = "en") => bill([allergens], { locale }).rows[0].allergens;

    it("under each item: those listed, none to declare, or what the shop has not given", () => {
      expect(says(listed)).toEqual({ words: "Allergens: Eggs, Soya", ask: false });
      expect(says(none)).toEqual({ words: "Allergens: Checked by the shop, none of the 14 to declare", ask: false });
      expect(says(blank)).toEqual({ words: "Allergens: Not given by the shop", ask: true });
      expect(says({ listed: [], notGivenFor: [chilli] })).toEqual({ words: "Allergens: Not given by the shop for Chilli", ask: true });
      // Beside what is listed the item is named too: its choice may be what is listed.
      expect(says({ listed: [eggs], notGivenFor: [rice, chilli] })).toEqual({ words: "Allergens: Eggs. Not given by the shop for Egg fried rice, Chilli", ask: true });
    });

    it("in Chinese with the law's English name beside each, the two on one line", () => {
      expect(says(listed, "zh-Hant")).toEqual({ words: "致敏原：蛋\u00a0Eggs、大豆\u00a0Soya", ask: false });
      expect(says(none, "zh-Hant")).toEqual({ words: "致敏原：店舖已核對，並無 14 種法定致敏原中任何須申報的成分", ask: false });
      expect(says(blank, "zh-Hant")).toEqual({ words: "致敏原：店舖未有提供", ask: true });
      expect(says({ listed: [eggs], notGivenFor: [rice, chilli] }, "zh-Hant")).toEqual({ words: "致敏原：蛋\u00a0Eggs。店舖未有提供「蛋炒飯」、「辣椒」的致敏原資料", ask: true });
    });

    it("and nothing where none were kept: a shop that sells no food, or an order from before", () => {
      expect(says(null)).toBeNull();
      expect(says(undefined)).toBeNull();
      expect(bill([null]).advice).toBeNull();
    });

    it("then once, under the total, whom to ask", () => {
      const phone = "0113\u00a0496\u00a00000";
      expect(bill([listed]).advice).toBeNull();
      expect(bill([listed, blank]).advice).toBe(`Some allergens are not given. Ask the shop before eating: ${phone}.`);
      expect(bill([none]).advice).toBe(`If you have an allergy, ask the shop about traces: ${phone}.`);
      expect(bill([none, blank]).advice).toBe(`Some allergens are not given. Ask the shop before eating: ${phone}. If you have an allergy, ask about traces too.`);
      expect(bill([none, blank], { locale: "zh-Hant" }).advice).toBe(`部分致敏原資料未有提供，食用前請先向店舖查詢：${phone}。如有過敏，亦請查詢微量致敏原。`);
      expect(bill([none], { locale: "zh-Hant" }).advice).toBe(`如有過敏，請向店舖查詢微量致敏原：${phone}。`);
    });

    it("who is a member of staff at a table, and the shop where it has no number", () => {
      expect(bill([blank], { table: true }).advice).toBe("Some allergens are not given. Ask a member of staff before eating.");
      expect(bill([none], { table: true }).advice).toBe("If you have an allergy, ask a member of staff about traces.");
      expect(bill([blank], { table: true, locale: "zh-Hant" }).advice).toBe("部分致敏原資料未有提供，食用前請先向員工查詢。");
      expect(bill([none], { table: true, locale: "zh-Hant" }).advice).toBe("如有過敏，請向員工查詢微量致敏原。");
      expect(bill([blank], { phone: "" }).advice).toBe("Some allergens are not given. Ask the shop before eating.");
      expect(bill([none], { phone: "" }).advice).toBe("If you have an allergy, ask the shop about traces.");
      expect(bill([blank], { phone: "", locale: "zh-Hant" }).advice).toBe("部分致敏原資料未有提供，食用前請先向店舖查詢。");
      expect(bill([none], { phone: "", locale: "zh-Hant" }).advice).toBe("如有過敏，請向店舖查詢微量致敏原。");
    });
  });

  describe("is a copy of the order to keep, with what the law asks of one (DAN-312, DAN-313)", () => {
    const seller: Seller = { legalName: "Mei Chan", companyNumber: null, registeredIn: null, registeredOffice: null, businessAddress: "1 High St, Leeds", email: "hello@dragon.example", phone: null, vatNumber: null };
    const bill = (patch: Partial<PublicOrder> = {}, { food = true, locale = "en" as "en" | "zh-Hant", of = {} as Partial<Shop> } = {}) => billModel({ ...shop, seller, ...of }, order(patch), locale, (key) => copyFor(locale, false)[key], food);

    it("who sells", () => {
      expect(bill().seller).toBe("Sold by Mei Chan, trading as Golden Dragon. Business address: 1 High St, Leeds. hello@dragon.example");
      expect(bill({}, { locale: "zh-Hant" }).seller).toBe("由 Mei Chan（以金龍名義營業）銷售。營業地址：1 High St, Leeds。hello@dragon.example");
      // A demo, an owner who has not said yet, and an older cloud.
      expect(bill({}, { of: { seller: null } }).seller).toBeNull();
      expect(bill({}, { of: { seller: undefined } }).seller).toBeNull();
    });

    it("that fresh food cannot be cancelled once the shop has accepted it, while the order stands", () => {
      const said = "Freshly made food and drink, and other food that spoils quickly, cannot be cancelled once the shop has accepted the order.";
      for (const status of ["awaiting_payment", "new", "preparing", "ready", "completed"] as const) expect(bill({ status }).noCancelling, status).toBe(said);
      for (const status of ["cancelled", "rejected", "expired"] as const) expect(bill({ status }).noCancelling, status).toBeNull();
      // A shop that sells goods, and a demo, which sells nothing.
      expect(bill({}, { food: false }).noCancelling).toBeNull();
      expect(bill({}, { of: { seller: null, demo: true } }).noCancelling).toBeNull();
    });

    it("and how it is paid, in the words of the email that confirms an order", () => {
      expect(bill().notProof).toBe("Not paid yet. Pay at the counter.");
      expect(bill({ fulfilment: "delivery" }).notProof).toBe("Not paid yet. Pay the driver in cash when it arrives.");
      expect(bill({ payment: { method: "bank_transfer", status: "paid" } }).paidBy).toBe("Paid by bank transfer.");
      expect(bill({}, { locale: "zh-Hant" }).notProof).toBe("尚未付款。請到櫃檯付款。");
      expect(bill({ fulfilment: "delivery" }, { locale: "zh-Hant" }).notProof).toBe("尚未付款。送到時付現金給司機。");
      expect(bill({ payment: { method: "bank_transfer", status: "paid" } }, { locale: "zh-Hant" }).paidBy).toBe("已用銀行轉賬付款。");
    });
  });

  it("names the saved image in plain letters", () => {
    expect(billFileName("Golden Dragon", 12)).toBe("golden-dragon-bill-0012.png");
    expect(billFileName("金龍", null)).toBe("shop-bill.png");
    expect(billFileName("  Café & Bar!  ", 3)).toBe("caf-bar-bill-0003.png");
    expect(billFileName("Golden Dragon", 12345)).toBe("golden-dragon-bill-12345.png");
  });
});

describe("the image's lines", () => {
  // Every character as wide as one unit.
  const measure = (text: string) => text.length;

  it("break at spaces, and anywhere in Chinese or one long word", () => {
    expect(wrap(measure, "Crispy aromatic duck", 10)).toEqual(["Crispy", "aromatic", "duck"]);
    expect(wrap(measure, "Egg fried rice", 40)).toEqual(["Egg fried rice"]);
    expect(wrap(measure, "香酥鴨四分一", 4)).toEqual(["香酥鴨四", "分一"]);
    expect(wrap(measure, "Supercalifragilistic", 8)).toEqual(["Supercal", "ifragili", "stic"]);
    expect(wrap(measure, "", 8)).toEqual([""]);
  });
});

/** What the bill's head says of the order's number once it is placed (DAN-211, text 78). */
describe("the number in the bill's head", () => {
  const card = (patch: Partial<PublicOrder> = {}) => order({ number: null, status: "awaiting_payment", payment: { method: "card", status: "due" }, ...patch } as Partial<PublicOrder>);

  it("is the order's own whenever it has one", () => {
    expect(numberOnBill(order(), false)).toBe(12);
    expect(numberOnBill(card({ number: 7 }), true)).toBe(7);
  });

  it("is awaited while a card order or a bank transfer waits for its payment", () => {
    expect(numberOnBill(card(), false)).toBe("awaited");
    expect(numberOnBill(card({ payment: { method: "bank_transfer", status: "due" } } as Partial<PublicOrder>), false)).toBe("awaited");
  });

  it("is not spoken of where the order is paid or free and the page has no number to hand", () => {
    // Stamped PAID, and the order with its number has not come.
    expect(numberOnBill(card(), true)).toBeNull();
    expect(numberOnBill(order({ number: null, payment: { method: "card", status: "paid" } } as Partial<PublicOrder>), false)).toBeNull();
    expect(numberOnBill(order({ number: null, payment: { method: "at_shop", status: "paid", free: true } } as Partial<PublicOrder>), false)).toBeNull();
  });
});

describe("a bill that waits for its payment, once it hears how the order stands (DAN-276)", () => {
  // The PAID stamp is only for an order paid and still on its way. "The shop could not take it" is `cancelled` with
  // `rejected`, and `rejected` is a transfer the shop has not received.
  const expected: Record<PublicOrder["status"], BillNext> = {
    awaiting_payment: "wait",
    new: "stamp",
    preparing: "stamp",
    ready: "stamp",
    completed: "page",
    cancelled: "page",
    rejected: "page",
    expired: "lapse",
  };
  for (const [status, next] of Object.entries(expected) as [PublicOrder["status"], BillNext][]) {
    for (const rejected of [true, false]) {
      it(`${status}, rejected ${rejected}: ${next}`, () => {
        expect(billNext(order({ status, rejected }))).toBe(next);
      });
    }
  }
});
