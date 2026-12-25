import { describe, expect, it } from "vitest";
import { billModel } from "./bill";
import { COPY, copyFor, type CopyKey } from "./i18n";
import { changedWhen, changeWords, GIVE_BACK_SINCE, moneyBack, shopChanges, type ToldChange } from "./money";
import type { PublicOrder } from "./types";

/** An order made after the line of 25 December 2026, paid. */
function order(patch: Partial<PublicOrder> = {}): PublicOrder {
  return {
    number: 12,
    status: "new",
    createdAt: "2026-12-26T12:00:00Z",
    customerName: "Alex",
    phone: "",
    notes: "",
    fulfilment: "collection",
    table: null,
    lines: [],
    totalPence: 780,
    payment: { method: "card", status: "paid", onlineWay: "card" },
    paidPence: 780,
    clientSecret: null,
    payBy: null,
    ...patch,
  } as PublicOrder;
}
const change = (patch: Partial<ToldChange> = {}): ToldChange => ({ at: "2026-12-26T12:30:00Z", changes: [], lines: [], ...patch });
const rice = { number: 81, nameEn: "Egg fried rice", nameZh: "蛋炒飯", detail: "", beforeQty: 1, afterQty: 0 };

const card = { method: "card", status: "paid", onlineWay: "card" } as const;
const bankApp = { method: "card", status: "paid", onlineWay: "pay_by_bank" } as const;
const counter = { method: "at_shop", status: "paid" } as const;
const transfer = { method: "bank_transfer", status: "paid" } as const;
const WAYS = { card, bankApp, counter, transfer };

/** The sentences as the page says them, at a shop with a number or without one. */
const said = (given: PublicOrder, noPhone = false, locale: "en" | "zh-Hant" = "en") =>
  moneyBack(given).map((line) => copyFor(locale, noPhone)[line.key].replace("{sum}", line.pence === null ? "{sum}" : `£${(line.pence / 100).toFixed(2)}`));

const cancelled = (patch: Partial<PublicOrder>) => order({ status: "cancelled", ...patch });
const back = (paymentPence: number, counterPence = 0) => ({ paymentPence, counterPence });

describe("what a cancelled order says goes back (DAN-273)", () => {
  it("says nothing of an order that is not cancelled, or was not paid", () => {
    for (const payment of Object.values(WAYS)) {
      for (const status of ["new", "preparing", "ready", "completed"] as const) expect(moneyBack(order({ status, payment, giveBack: back(780) }))).toEqual([]);
      expect(moneyBack(cancelled({ payment: { method: payment.method, status: "due" }, giveBack: null, paidPence: null }))).toEqual([]);
    }
    expect(moneyBack(order({ status: "rejected", payment: { method: "bank_transfer", status: "due" }, paidPence: null }))).toEqual([]);
  });

  it("a card, through Stripe or Square: the sum, never in full, as the refund stands", () => {
    const at = (refund: string | null) => cancelled({ payment: card, refund, giveBack: back(780) });
    expect(said(at("refunded"))).toEqual(["£7.80 has been refunded to your card. It can take a few days to show."]);
    expect(said(at(null))).toEqual(["£7.80 is being refunded to your card."]);
    expect(said(at("pending"))).toEqual(["£7.80 is being refunded to your card. The refund is still on its way, which can take a few days."]);
    expect(said(at("failed"))).toEqual(["The shop will refund your payment. Call them if you have questions."]);
    expect(said(at("refunded"), false, "zh-Hant")).toEqual(["£7.80 已退款到你的卡，可能需要數天才會顯示。"]);
    expect(said(at(null), false, "zh-Hant")).toEqual(["£7.80 正在退款到你的卡。"]);
    expect(said(at("pending"), false, "zh-Hant")).toEqual(["£7.80 正在退款到你的卡。退款仍在處理，可能需要數天。"]);
    expect(said(at("failed"), true)).toEqual(["The shop will refund your payment. Ask at the shop if you have questions."]);
    // One from before the way was kept was paid by card.
    expect(said(cancelled({ payment: { method: "card", status: "paid" }, giveBack: back(780) }))).toEqual(["£7.80 is being refunded to your card."]);
  });

  it("paid online another way: the same without a card", () => {
    for (const onlineWay of ["pay_by_bank", "link", "other"] as const) {
      const at = (refund: string | null) => cancelled({ payment: { ...bankApp, onlineWay }, refund, giveBack: back(780) });
      expect(said(at("refunded"))).toEqual(["£7.80 has been refunded. It can take a few days to show."]);
      expect(said(at(null))).toEqual(["£7.80 is being refunded."]);
      expect(said(at("pending"))).toEqual(["£7.80 is being refunded. The refund is still on its way, which can take a few days."]);
      expect(said(at("refunded"), false, "zh-Hant")).toEqual(["£7.80 已退款，可能需要數天才會顯示。"]);
      expect(said(at(null), false, "zh-Hant")).toEqual(["£7.80 正在退款。"]);
      expect(said(at("pending"), false, "zh-Hant")).toEqual(["£7.80 正在退款。退款仍在處理，可能需要數天。"]);
      expect(said(at("failed"))).toEqual(["The shop will refund your payment. Call them if you have questions."]);
    }
  });

  it("a bank transfer: the shop sends it back, with and without a number", () => {
    const given = cancelled({ payment: transfer, giveBack: back(1170) });
    expect(said(given)).toEqual(["You paid £11.70 by bank transfer. The shop sends it back to you. Call them so they know where to send it."]);
    expect(said(given, false, "zh-Hant")).toEqual(["你已用銀行轉賬付款 £11.70，店舖會自行退回款項。請致電店舖安排。"]);
    expect(said(given, true)).toEqual(["You paid £11.70 by bank transfer. The shop sends it back to you. Ask at the shop so they know where to send it."]);
    expect(said(given, true, "zh-Hant")).toEqual(["你已用銀行轉賬付款 £11.70，店舖會自行退回款項。請到店舖查詢。"]);
  });

  it("paid at the counter: ask the shop for it back; money collected there on top has a line of its own", () => {
    const cash = "You paid £7.80 at the shop. Ask the shop for it back and show this page.";
    expect(said(cancelled({ payment: counter, giveBack: back(0, 780) }))).toEqual([cash]);
    expect(said(cancelled({ payment: counter, giveBack: back(0, 780) }), false, "zh-Hant")).toEqual(["你已在店舖付款 £7.80。請向店舖取回款項，並出示此頁。"]);
    const onTop = "You paid £3.90 at the shop. Ask the shop for it back and show this page.";
    expect(said(cancelled({ payment: card, refund: "refunded", giveBack: back(780, 390) }))).toEqual(["£7.80 has been refunded to your card. It can take a few days to show.", onTop]);
    expect(said(cancelled({ payment: transfer, giveBack: back(1170, 390) }))).toHaveLength(2);
    expect(said(cancelled({ payment: card, giveBack: back(0, 390) }))).toEqual([onTop]);
    expect(said(cancelled({ payment: transfer, giveBack: back(0, 390) }))).toEqual([onTop]);
  });

  // The cloud sends no `giveBack` once nothing is left, and says in `paidPence` that it holds nothing.
  it("nothing left to give back: no sentence about money, and nothing is on its way", () => {
    for (const payment of Object.values(WAYS)) {
      expect(moneyBack(cancelled({ payment, giveBack: null, paidPence: 0 }))).toEqual([]);
      expect(moneyBack(cancelled({ payment, giveBack: back(0, 0), paidPence: 0 }))).toEqual([]);
    }
  });

  it("without `giveBack` (a demo's pretend card, an older cloud) reads as it did", () => {
    for (const giveBack of [null, undefined]) {
      expect(said(cancelled({ payment: card, giveBack }))).toEqual(["Your payment is being refunded in full."]);
      expect(said(cancelled({ payment: card, giveBack, refund: "refunded", paidPence: undefined }))).toEqual(["Your payment has been refunded in full. It can take a few days to show."]);
      expect(said(cancelled({ payment: card, giveBack, refund: "pending" }))).toEqual(["Your payment is being refunded in full. The refund is still on its way, which can take a few days."]);
      expect(moneyBack(cancelled({ payment: counter, giveBack }))).toEqual([]);
      expect(moneyBack(cancelled({ payment: transfer, giveBack }))).toEqual([]);
    }
  });

  it("an order made before 25 December 2026, London time, reads as it did, whatever the cloud now sends", () => {
    expect(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", dateStyle: "short", timeStyle: "long" }).format(GIVE_BACK_SINCE)).toBe("25/12/2026, 00:00:00 GMT");
    const before = "2026-12-24T23:59:59Z";
    const after = "2026-12-25T00:00:00Z";
    for (const [payment, giveBack] of [[counter, back(0, 780)], [transfer, back(780)]] as const) {
      expect(moneyBack(cancelled({ payment, giveBack, createdAt: before }))).toEqual([]);
      expect(moneyBack(cancelled({ payment, giveBack, createdAt: after }))).toHaveLength(1);
    }
    expect(said(cancelled({ payment: card, refund: "refunded", giveBack: back(780), createdAt: before }))).toEqual(["Your payment has been refunded in full. It can take a few days to show."]);
    expect(said(cancelled({ payment: card, refund: "refunded", giveBack: back(780), createdAt: after }))).toEqual(["£7.80 has been refunded to your card. It can take a few days to show."]);
    // Nothing held, and still the old words: it is the order's age that says so.
    expect(said(cancelled({ payment: card, giveBack: null, paidPence: 0, createdAt: before }))).toEqual(["Your payment is being refunded in full."]);
  });
});

describe("what the shop changed since a paid order (DAN-273)", () => {
  const changes = [change({ lines: [rice] })];

  it("is told of a paid order by every way of paying, with what was paid and the total", () => {
    for (const payment of Object.values(WAYS)) {
      for (const status of ["new", "preparing", "ready", "completed"] as const) {
        expect(shopChanges(order({ status, payment, changes, totalPence: 470 }))).toEqual({ changes, paidPence: 780, totalPence: 470, due: { key: "changeDueBack", pence: 310 } });
      }
    }
    expect(shopChanges(order({ changes, totalPence: 1250 }))?.due).toEqual({ key: "changeToPay", pence: 470 });
    // Settled, or changed back: the changes stay and the line about the sum goes.
    expect(shopChanges(order({ changes, totalPence: 780 }))?.due).toBeNull();
    // A free order that now has a price.
    expect(shopChanges(order({ changes, payment: { ...counter, free: true }, paidPence: 0 }))?.due).toEqual({ key: "changeToPay", pence: 780 });
  });

  it("is not told of an order not paid, called off, turned down or run out, nor without a change", () => {
    expect(shopChanges(order({ changes, payment: { method: "at_shop", status: "due" }, paidPence: null }))).toBeNull();
    for (const status of ["cancelled", "rejected", "expired"] as const) expect(shopChanges(order({ changes, status }))).toBeNull();
    expect(shopChanges(order({ changes: [] }))).toBeNull();
    expect(shopChanges(order({ totalPence: 390 }))).toBeNull();
  });

  const words = (given: ToldChange, locale: "en" | "zh-Hant" = "en") => changeWords(given, locale, (key: CopyKey) => COPY[locale][key]);

  it("says each item added, taken off or in another quantity, by its name in the page's language and how it was taken", () => {
    const lines = [
      { ...rice, nameEn: "Spring rolls", nameZh: "春卷", beforeQty: 0, afterQty: 2 },
      rice,
      { ...rice, beforeQty: 2, afterQty: 1 },
      { ...rice, detail: "Large, Extra chilli", beforeQty: 0, afterQty: 1 },
    ];
    expect(words(change({ lines }))).toEqual(["Added: 2\u00a0×\u00a0Spring rolls", "Removed: 1\u00a0×\u00a0Egg fried rice", "Egg fried rice: 2 changed to 1", "Added: 1\u00a0×\u00a0Egg fried rice (Large, Extra chilli)"]);
    expect(words(change({ lines }), "zh-Hant")).toEqual(["新增：2\u00a0×\u00a0春卷", "移除：1\u00a0×\u00a0蛋炒飯", "蛋炒飯：由 2 改為 1", "新增：1\u00a0×\u00a0蛋炒飯（Large, Extra chilli）"]);
  });

  it("says each detail that changed, was added or removed, under the page's own word for it", () => {
    const fields = [
      { field: "customerName", before: "Sam", after: "Sam Lee" },
      { field: "phone", before: "", after: "07700 900123" },
      { field: "address", before: "1 High Street", after: "2 High Street" },
      { field: "notes", before: "No nuts", after: "" },
      { field: "table", before: "3", after: "5" },
      { field: "addons", before: "", after: "Service charge" },
      // One this page has no word for is left out.
      { field: "colour", before: "red", after: "blue" },
    ];
    expect(words(change({ changes: fields }))).toEqual([
      "Name: Sam changed to Sam Lee",
      "Phone number added: 07700 900123",
      "Delivery address: 1 High Street changed to 2 High Street",
      "Note for the shop removed",
      "Table: 3 changed to 5",
      "Charges and discounts on the bill added: Service charge",
    ]);
    expect(words(change({ changes: fields }), "zh-Hant")).toEqual([
      "姓名：由「Sam」改為「Sam Lee」",
      "新增電話號碼：07700 900123",
      "外送地址：由「1 High Street」改為「2 High Street」",
      "已移除給店舖的備註",
      "枱號：由「3」改為「5」",
      "新增賬單的收費及折扣：Service charge",
    ]);
    // What was typed is shown as typed.
    expect(words(change({ changes: [{ field: "notes", before: "{after}", after: "$& {label}" }] }))).toEqual(["Note for the shop: {after} changed to $& {label}"]);
  });

  it("writes the time as the page writes times, with the date when it was not today in London", () => {
    const now = Date.parse("2026-12-26T23:30:00Z");
    expect(changedWhen("2026-12-26T09:05:00Z", "en", now)).toBe("09:05");
    expect(changedWhen("2026-12-25T23:05:00Z", "en", now)).toBe("25\u00a0Dec 2026, 23:05");
    // In summer London is an hour ahead of this: 23:30 UTC is already the next day there.
    expect(changedWhen("2026-06-30T23:30:00Z", "en", Date.parse("2026-07-01T10:00:00Z"))).toBe("00:30");
  });

  it("has the lead-in, the sums and the last word in both languages, and with no number", () => {
    expect(COPY.en.changedAt).toBe("The shop changed this order at {time}:");
    expect(COPY["zh-Hant"].changedAt).toBe("店舖於 {time} 更改了這張訂單：");
    expect(COPY.en.changePaidTotal).toBe("You paid {paid}. The total is now {total}.");
    expect(COPY["zh-Hant"].changePaidTotal).toBe("你已支付 {paid}，現時總額為 {total}。");
    expect(COPY.en.changeDisagree).toBe("If you did not agree to this, call the shop: {phone}.");
    expect(COPY["zh-Hant"].changeDisagree).toBe("如你並未同意，請致電店舖：{phone}。");
    expect(copyFor("en", true).changeDisagree).toBe("If you did not agree to this, ask at the shop.");
    expect(copyFor("zh-Hant", true).changeDisagree).toBe("如你並未同意，請到店舖查詢。");
    expect(COPY.en.changeDueBack).toBe("The shop changed your order. {sum} is due back to you: ask the shop.");
    expect(COPY["zh-Hant"].changeDueBack).toBe("店舖已更改你的訂單，應退回 {sum} 給你，請向店舖查詢。");
    expect(COPY.en.changeToPay).toBe("The shop changed your order. {sum} is still to pay at the shop.");
    expect(COPY["zh-Hant"].changeToPay).toBe("店舖已更改你的訂單，尚欠 {sum}，請在店舖付款。");
    expect(COPY.en.changeSettled).toBe("If this is settled already, there is nothing more to do.");
    expect(COPY["zh-Hant"].changeSettled).toBe("如已處理，毋須再作安排。");
  });
});

describe("Amount paid on a changed order (DAN-273)", () => {
  const shop = { name: "Golden Dragon", nameZh: "金龍", address: "", city: "", phone: "" };
  const t = (key: CopyKey) => COPY.en[key];
  it("is what was paid, by card or at the counter, and a bank transfer's bill has none", () => {
    for (const payment of [card, counter]) expect(billModel(shop, order({ payment, paidPence: 700, totalPence: 390 }), "en", t).payment?.amount).toBe("£7.00");
    expect(billModel(shop, order({ payment: transfer, paidPence: 700, totalPence: 390 }), "en", t).payment).toBeNull();
  });
});
