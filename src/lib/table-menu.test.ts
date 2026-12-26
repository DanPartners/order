import { describe, expect, it } from "vitest";
import type { Ordering } from "./types";
import { dishesFromLines, itemMatches, largeTextApplies, menuSlices, mergeSitting, orderingAtTable, queryText, tableLine, withDishIds } from "./table-menu";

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

  // How a customer writes a dish is not how the shop has written it (DAN-211, text 30).
  it.each([
    ["sweet and sour", "Sweet & sour chicken"],
    ["sour sweet", "Sweet & sour chicken"],
    ["salt & pepper", "Salt and pepper squid"],
    ["wonton", "Won ton soup"],
    ["won ton", "Wonton soup"],
    ["won-ton", "Won ton soup"],
    ["wontons", "Won ton soup"],
    ["chowmein", "Chicken chow mein"],
    ["prawns", "King prawn"],
    ["king prawns", "King prawn curry"],
    ["prawn", "King prawns"],
    ["crispy beef", "Crispy shredded beef"],
    ["egg rice", "Egg fried rice"],
    ["judias", "Judías verdes"],
    ["judías", "Judias verdes"],
    ["childs", "Child’s portion"],
    ["child's", "Child’s portion"],
    ["lodz", "Łódź soup"],
    ["７up", "7up"],
  ])("a search for %s finds %s", (typed, nameEn) => {
    expect(itemMatches(dish(12, nameEn, ""), typed)).toBe(true);
  });

  it("does not find what only looks alike: a last s left off still ends a word, and two words join only from the start of one", () => {
    expect(itemMatches(dish(12, "Peanut noodles", ""), "peas")).toBe(false);
    expect(itemMatches(dish(12, "Basil chicken", ""), "bass")).toBe(false);
    expect(itemMatches(dish(12, "Hot eal", ""), "tea")).toBe(false);
    expect(itemMatches(dish(12, "Sweet & sour chicken", ""), "sweet beef")).toBe(false);
    // Not from the number into the name.
    expect(itemMatches(dish(1, "2 spring rolls", ""), "12")).toBe(false);
    expect(itemMatches(dish(12, "Eel", ""), "!!")).toBe(false);
  });

  it("finds a letter, a number and Chinese with or without its spaces, as before", () => {
    const eel = dish(12, "Eel and egg rice bowl", "鰻魚 蛋飯");
    for (const typed of ["e", "1", "12", "蛋飯", "鰻魚蛋飯", "魚蛋", "鰻魚 蛋飯", "飯"]) expect(itemMatches(eel, typed), typed).toBe(true);
    expect(itemMatches(eel, "蝦")).toBe(false);
  });

  it("finds a dish by its name in the language the guest reads", () => {
    const prawn = dish(3, "King prawn", "大蝦");
    expect(itemMatches(prawn, "gambas")).toBe(false);
    expect(itemMatches(prawn, "gambas", "Gambas al ajillo")).toBe(true);
    expect(itemMatches(prawn, "虾", "大虾")).toBe(true);
    expect(itemMatches(prawn, "새우", "왕새우")).toBe(true);
    expect(itemMatches(prawn, "エビ", "大エビ")).toBe(true);
    const categories = [{ id: "mains", nameEn: "Mains", nameZh: "", sort: 1 }];
    const found = (raw: string) => menuSlices(categories, [prawn, dish(4, "Beef", "牛肉")], raw, (item) => (item.number === 3 ? "Gambas" : undefined)).flatMap((slice) => slice.items.map((item) => item.number));
    expect(found("gambas")).toEqual([3]);
    expect(found("beef")).toEqual([4]);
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

  it("remembers a sent dish by its id, so that it is offered again as itself when its number moves (DAN-211, text 81)", () => {
    const items = [{ id: "rice", number: 4, nameEn: "Rice" }, { id: "beef", number: 9, nameEn: "Beef" }];
    const sent = withDishIds(
      [
        { number: 4, qty: 1, nameEn: "Rice", options: [] },
        // This phone's menu has another dish at this number: no id rather than that one's.
        { number: 9, qty: 1, nameEn: "Duck", options: [] },
      ],
      items,
    );
    expect(dishesFromLines(sent)).toEqual([
      { number: 4, itemId: "rice", options: [], addons: [] },
      { number: 9, options: [], addons: [] },
    ]);
    // Kept from before without an id, and sent again: one card, which has the id.
    const merged = mergeSitting([{ number: 4, options: [], addons: [] }], dishesFromLines(sent.slice(0, 1)));
    expect(merged).toEqual([{ number: 4, itemId: "rice", options: [], addons: [] }]);
    // Another dish at the same number is another card.
    expect(mergeSitting(merged, [{ number: 4, itemId: "duck", options: [], addons: [] }])).toHaveLength(2);
  });
});
