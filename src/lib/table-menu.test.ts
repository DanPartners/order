import { describe, expect, it } from "vitest";
import type { Ordering } from "./types";
import { dishesFromLines, itemMatches, largeTextApplies, menuSlices, mergeSitting, orderingAtTable, queryText, tableLine } from "./table-menu";

const basic: Ordering = {
  acceptingOrders: true,
  table: true,
  collection: true,
  delivery: false,
  deliveryFeePence: null,
  deliveryMinimumPence: null,
  payInPerson: true,
  cashOnDelivery: false,
  card: true,
  bankTransfer: false,
};

const payInPerson: Ordering = {
  ...basic,
  payments: {
    table: { inPerson: true, card: false, bankTransfer: false },
    collection: { inPerson: false, card: true, bankTransfer: false },
    delivery: { inPerson: false, card: true, bankTransfer: false },
  },
};

const payFromTable: Ordering = {
  ...payInPerson,
  payments: {
    table: { inPerson: true, card: true, bankTransfer: false },
    collection: { inPerson: false, card: true, bankTransfer: false },
    delivery: { inPerson: false, card: false, bankTransfer: false },
  },
};

const dish = (number: number, nameEn: string, nameZh: string, categoryId = "mains") => ({
  number,
  nameEn,
  nameZh,
  descriptionEn: "",
  categoryId,
  id: String(number),
  pricePence: 100,
  allergens: [],
  soldOut: false,
  kind: "item" as const,
  includes: [],
});

describe("the table menu", () => {
  it("is the table layout only while the visit is eat-in", () => {
    expect(orderingAtTable(["eat_in"])).toBe(true);
    expect(orderingAtTable(["collection"])).toBe(false);
    expect(orderingAtTable(["collection", "delivery"])).toBe(false);
    expect(orderingAtTable([])).toBe(false);
  });

  it("gives the banner a sentence only at a table, and says the phone pays only where it does (DAN-219)", () => {
    expect(tableLine(payInPerson, ["eat_in"])).toBe("heroTable");
    expect(tableLine(payFromTable, ["eat_in"])).toBe("heroTablePay");
    expect(tableLine(basic, ["eat_in"])).toBe("heroTablePay");
    expect(tableLine({ ...payInPerson, payments: { ...payInPerson.payments!, table: { inPerson: false, card: false, bankTransfer: true } } }, ["eat_in"])).toBe("heroTablePay");
    // Collection and delivery have none, including at a shop with tables.
    expect(tableLine(payInPerson, ["collection"])).toBeNull();
    expect(tableLine(payInPerson, ["collection", "delivery"])).toBeNull();
  });

  it("makes the type larger only at a table, and only when asked", () => {
    expect(largeTextApplies(true, true)).toBe(true);
    expect(largeTextApplies(true, false)).toBe(false);
    expect(largeTextApplies(false, true)).toBe(false);
  });

  it("matches a dish by English, Chinese or item number, and ignores capitals and surrounding spaces", () => {
    const eel = dish(12, "Eel and egg rice bowl", "鰻魚蛋飯");
    expect(queryText("  Beer ")).toBe("beer");
    expect(itemMatches(eel, "")).toBe(true);
    expect(itemMatches(eel, "  EEL ")).toBe(true);
    expect(itemMatches(eel, "鰻魚")).toBe(true);
    expect(itemMatches(eel, "12")).toBe(true);
    expect(itemMatches(eel, "chicken")).toBe(false);
    expect(itemMatches({ ...eel, descriptionEn: "With beef" }, "beef")).toBe(true);
  });

  it("drops categories a search empties, and keeps the menu's order", () => {
    const categories = [
      { id: "b", nameEn: "B", nameZh: "乙", sort: 2 },
      { id: "a", nameEn: "A", nameZh: "甲", sort: 1 },
    ];
    const items = [dish(2, "Ribs", "排骨", "b"), dish(1, "Toast", "多士", "a"), dish(3, "Soup", "湯", "a")];
    expect(menuSlices(categories, items, "toast").map((slice) => slice.items.map((item) => item.number))).toEqual([[1]]);
    expect(menuSlices(categories, items, "").map((slice) => slice.category.id)).toEqual(["a", "b"]);
    expect(menuSlices(categories, items, "nope")).toEqual([]);
  });

  it("lists each dish this sitting already sent once, and a different way of taking it on its own", () => {
    const first = dishesFromLines([
      { number: 4, qty: 2, options: [{ choiceId: "rare" }], addons: [] },
      { number: 4, qty: 1, options: [{ choiceId: "rare" }], addons: [{ id: "sauce" }] },
      { number: 9, qty: 0, options: [] },
    ]);
    expect(first).toEqual([
      { number: 4, options: ["rare"], addons: [] },
      { number: 4, options: ["rare"], addons: ["sauce"] },
    ]);
    const again = mergeSitting(first, dishesFromLines([{ number: 4, qty: 1, options: [{ choiceId: "rare" }] }, { number: 7, qty: 1, options: [] }]));
    expect(again.map((dish) => dish.number)).toEqual([4, 4, 7]);
    expect(again[0]).toEqual(first[0]);
  });
});
