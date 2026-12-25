import { describe, expect, it } from "vitest";
import { lines, type Basket } from "./basket";
import { keptPrices } from "./kept-bill";
import type { Addon, MenuItem } from "./types";

const dish = (number: number, pricePence: number, extra: Partial<MenuItem> = {}): MenuItem => ({
  id: `item-${number}`,
  number,
  categoryId: "rice",
  nameEn: `Dish ${number}`,
  nameZh: "飯",
  descriptionEn: "",
  pricePence,
  allergens: [],
  soldOut: false,
  kind: "item",
  includes: [],
  ...extra,
});

const menu = [
  dish(81, 390, { options: [{ id: "size", nameEn: "Size", nameZh: "份量", kind: "one", choices: [{ id: "large", nameEn: "Large", nameZh: "大", pricePence: 150, allergens: [] }] }] }),
  dish(25, 820),
];

const extra = (given: Partial<Addon>): Addon => ({
  id: "sauce",
  nameEn: "Extra sauce",
  nameZh: "加醬",
  scope: "item",
  level: "item",
  targets: ["item-81"],
  kind: "fixed",
  value: 50,
  auto: false,
  required: false,
  ...given,
});

const basket: Basket = [
  { number: 81, qty: 2, options: ["large"], addons: ["sauce"] },
  { number: 25, qty: 1, options: [], addons: [] },
];

/** The same dishes with nothing ticked: a line whose tick the shop no longer has is left off the bill. */
const unticked: Basket = basket.map((entry) => ({ ...entry, addons: [] }));

/** The prices for these add-ons of the shop, as the closed shop's bill says them. */
const priced = (addons: Addon[], kept: Basket = basket) => keptPrices(lines(kept, menu, addons), addons);

describe("what a closed shop's bill says its dishes come to (DAN-211, text 70)", () => {
  it("is each dish with its choices, times how many, and all of them together", () => {
    expect(priced([], unticked)).toEqual({ each: [{ pence: 1080, extras: [] }, { pence: 820, extras: [] }], total: 1900 });
  });

  // As the first step says them: what the extra comes to on the line.
  it("counts the extras ticked and the ones the shop always includes, on the dishes they are on", () => {
    const ticked = extra({});
    const always = extra({ id: "box", level: "category", targets: [], value: 20, required: true });
    const offered = extra({ id: "chilli", value: 30 });
    expect(priced([ticked, always, offered])).toEqual({
      // (540 + 50 + 20) twice; 820 + 20.
      each: [
        { pence: 1220, extras: [{ addon: ticked, amountPence: 100 }, { addon: always, amountPence: 40 }] },
        { pence: 840, extras: [{ addon: always, amountPence: 20 }] },
      ],
      total: 2060,
    });
  });

  it("takes money off a dish no further than to nothing", () => {
    const off = extra({ targets: ["item-25"], value: -1000, required: true });
    expect(priced([off], unticked).each[1]).toEqual({ pence: 0, extras: [{ addon: off, amountPence: -820 }] });
  });

  // A percentage, and anything on the whole bill, is the shop's to work out, and it is not asked while it takes no orders.
  it("says no price for a dish with a percentage on it, and then no total", () => {
    const percent = extra({ kind: "percent", value: 1000 });
    expect(priced([percent])).toEqual({ each: [{ pence: null, extras: [{ addon: percent, amountPence: null }] }, { pence: 820, extras: [] }], total: null });
  });

  // A dish kept and not listed, or a promo code on the bill the customer saw.
  it("says no total where the list would not come to what is charged, and still each line's price", () => {
    const kept = keptPrices(lines(unticked, menu), [], true);
    expect(kept).toEqual({ each: [{ pence: 1080, extras: [] }, { pence: 820, extras: [] }], total: null });
  });

  it("says no total where the shop has something for the whole bill", () => {
    const bag = extra({ id: "bag", level: "bill", scope: "bill", targets: [], value: 10 });
    expect(priced([bag], unticked)).toEqual({ each: [{ pence: 1080, extras: [] }, { pence: 820, extras: [] }], total: null });
  });
});
