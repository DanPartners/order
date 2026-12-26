import { describe, expect, it } from "vitest";
import { COPY, type CopyKey } from "./i18n";
import { menuHead } from "./menu-head";
import type { Way } from "./ordering";
import type { Ordering, WayPayments } from "./types";

const all: WayPayments = { card: true, inPerson: true, bankTransfer: true };
const online: WayPayments = { card: true, inPerson: false, bankTransfer: false };
const online_or_counter: WayPayments = { ...online, inPerson: true };

const shop = (patch: Partial<Ordering> = {}): Ordering => ({
  acceptingOrders: true,
  table: true,
  collection: true,
  delivery: true,
  deliveryFeePence: 250,
  deliveryMinimumPence: 1500,
  payInPerson: true,
  cashOnDelivery: false,
  card: true,
  bankTransfer: false,
  payments: { table: online_or_counter, collection: online_or_counter, delivery: online_or_counter },
  ...patch,
});
const en = (ordering: Ordering, ways: Way[]) => menuHead(ordering, ways, "en", (key: CopyKey) => COPY.en[key]).join(" ");
const zh = (ordering: Ordering, ways: Way[]) => menuHead(ordering, ways, "zh-Hant", (key: CopyKey) => COPY["zh-Hant"][key]).join("");

describe("the top of the menu", () => {
  it("says how to pay, what a delivery adds and the least it can come to", () => {
    const ordering = shop({ payments: { table: online, collection: online, delivery: online } });
    expect(en(ordering, ["collection", "delivery"])).toBe("Pay online. Prices include any VAT. Delivery is £2.50 extra. Minimum delivery order £15.00.");
    expect(zh(ordering, ["collection", "delivery"])).toBe("可網上付款。價錢已包括增值稅（如適用）。運費另加 £2.50。外送最低消費 £15.00。");
  });

  it("names each way of paying, however many there are", () => {
    expect(en(shop(), ["collection"])).toBe("Pay online or at the counter. Prices include any VAT.");
    expect(zh(shop(), ["collection"])).toBe("可網上付款或到櫃檯付款。價錢已包括增值稅（如適用）。");
    const three = shop({ payments: { table: all, collection: all, delivery: all } });
    expect(en(three, ["collection"])).toBe("Pay online, at the counter or by bank transfer. Prices include any VAT.");
    expect(zh(three, ["collection"])).toBe("可網上付款、到櫃檯付款或以銀行轉賬付款。價錢已包括增值稅（如適用）。");
  });

  it("says each way of ordering's own where they are not paid the same", () => {
    const ordering = shop({ payments: { table: all, collection: online_or_counter, delivery: online } });
    expect(en(ordering, ["collection", "delivery"])).toMatch(/^Collection: pay online or at the counter\. Delivery: pay online\. Prices/);
    expect(zh(ordering, ["collection", "delivery"])).toMatch(/^自取：可網上付款或到櫃檯付款。外送：可網上付款。價錢/);
  });

  it("tells a table when it pays at the counter, and nothing of deliveries", () => {
    expect(en(shop(), ["eat_in"])).toBe("Pay online or at the counter. Prices include any VAT.");
    expect(en(shop({ tablePaysAtEnd: true }), ["eat_in"])).toBe("Pay online or at the counter before you leave. Prices include any VAT.");
    expect(zh(shop({ tablePaysAtEnd: true }), ["eat_in"])).toBe("可網上付款或於離開前到櫃檯付款。價錢已包括增值稅（如適用）。");
  });

  it("gives no figure for a courier, whose price depends on the address, and says when it is free", () => {
    const courier = shop({ payments: { table: online, collection: online, delivery: online }, deliveryQuoted: true, deliveryFeePence: null, deliveryFreeOverPence: 3000 });
    expect(en(courier, ["delivery"])).toBe("Pay online. Prices include any VAT. Delivery is extra, and its price depends on your address. It is free for food of £30.00 or more. Minimum delivery order £15.00.");
    expect(en({ ...courier, deliveryFreeOverPence: null }, ["delivery"])).not.toContain("free");
    expect(zh(courier, ["delivery"])).toBe("可網上付款。價錢已包括增值稅（如適用）。運費另計，視乎你的地址而定。食物滿 £30.00 免運費。外送最低消費 £15.00。");
  });

  it("says a delivery with no fee is free, and no minimum where there is none", () => {
    expect(en(shop({ deliveryFeePence: 0, deliveryMinimumPence: 0 }), ["delivery"])).toBe("Pay online or in cash on delivery. Prices include any VAT. Delivery is free.");
  });

  it("speaks of the prices alone on a menu that takes no order", () => {
    expect(en(shop(), [])).toBe("Prices include any VAT.");
  });
});
