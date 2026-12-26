import { describe, expect, it } from "vitest";
import { add, allergenRows, canAddAllergens, allergensOf, allergenState, choicesNow, count, countOf, extrasFor, firstChoices, followed, keyOf, leastPrice, lineAllergens, lines, listsAllergens, MAX_LINES, MAX_QTY, named, offSale, onLabels, orderLines, parse, plain, plainLineOf, roomFor, total, unitWithExtras, withParts, type Basket } from "./basket";
import type { Addon, MenuItem, OptionGroup } from "./types";

function dish(number: number, pricePence: number, extra: Partial<MenuItem> = {}): MenuItem {
  return {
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
  };
}

const menu = [
  dish(81, 390, { allergens: ["eggs", "soya"] }),
  dish(25, 820, { allergens: ["gluten"] }),
  dish(201, 1240, { kind: "set", includes: [{ number: 25, qty: 1 }, { number: 81, qty: 1 }], allergens: ["sesame"] }),
  dish(5, 300, { soldOut: true }),
];

const SIZES: OptionGroup[] = [
  {
    id: "size",
    nameEn: "Size",
    nameZh: "份量",
    kind: "one",
    choices: [
      { id: "regular", nameEn: "Regular", nameZh: "正常", pricePence: 0, allergens: [] },
      { id: "large", nameEn: "Large", nameZh: "大", pricePence: 150, allergens: [] },
    ],
  },
  { id: "extras", nameEn: "Extras", nameZh: "加料", kind: "any", choices: [{ id: "egg", nameEn: "Fried egg", nameZh: "煎蛋", pricePence: 80, allergens: ["eggs", "milk"] }] },
];
const withSizes = menu.map((item) => (item.number === 25 ? { ...item, options: SIZES } : item));
const addon = (id: string, scope: Addon["scope"], more: Partial<Addon> = {}): Addon => ({ id, nameEn: id, nameZh: id, scope, level: scope === "bill" ? "bill" : "category", targets: [], kind: "fixed", value: 50, auto: false, required: false, ...more });
const entry = (number: number, qty: number, options: string[] = [], addons: string[] = []) => ({ number, qty, options, addons });
/** A dish as the menu has it: its number and its id. */
const of = (number: number) => ({ number, id: `item-${number}` });
/** A line as it is added from the menu: with the dish's id. */
const chosen = (number: number, qty: number, options: string[] = [], addons: string[] = []) => ({ number, itemId: `item-${number}`, qty, options, addons });

describe("basket", () => {
  it("adds, removes and caps a dish at the server's limit", () => {
    let basket = add([], plain(of(81)));
    basket = add(basket, plain(of(81)));
    expect(basket).toEqual([chosen(81, 2)]);
    expect(add(basket, plain(of(81)), -2)).toEqual([]);
    expect(add([], plain(of(81)), 50)).toEqual([chosen(81, MAX_QTY)]);
    // Taking from a line that is not there does nothing.
    expect(add([], plain(of(81)), -1)).toEqual([]);
  });

  it("keeps the same dish taken two ways as two lines", () => {
    let basket = add([], { number: 25, options: ["large", "egg"], addons: ["sauce"] }, 2);
    // The same choices in another order are the same line.
    basket = add(basket, { number: 25, options: ["egg", "large"], addons: ["sauce"] });
    basket = add(basket, { number: 25, options: ["regular"], addons: [] });
    expect(basket.map((line) => [keyOf(line), line.qty])).toEqual([
      ["25|egg,large|sauce", 3],
      ["25|regular|", 1],
    ]);
    expect(countOf(basket, of(25))).toBe(4);
    expect(countOf(basket, of(81))).toBe(0);
    expect(plainLineOf(basket, of(25))).toBeNull();
    expect(plainLineOf(add([], plain(of(81))), of(81))).toEqual(chosen(81, 1));
    expect(plainLineOf([], of(81))).toBeNull();
  });

  it("refuses a new line once the order has as many as the server allows", () => {
    let basket: Basket = [];
    for (let n = 1; n <= MAX_LINES; n += 1) basket = add(basket, plain(of(n)));
    expect(add(basket, plain(of(999)))).toBe(basket);
    expect(add(basket, plain(of(1)))[0]).toEqual(chosen(1, 2));
  });

  it("prices against the current menu and drops dishes that are gone or sold out", () => {
    const found = lines([entry(81, 2), entry(5, 1), entry(777, 3)], menu);
    expect(found.map((line) => line.item.number)).toEqual([81]);
    expect(count(found)).toBe(2);
    expect(total(found)).toBe(780);
  });

  it("keeps every dish of a cart held while it is paid for, as the shop does (DAN-261)", () => {
    const later = [...menu, dish(6, 200, { notServed: true }), dish(7, 250, { soldOut: true, allergens: ["milk"] })];
    const cart = [entry(81, 1), entry(7, 1), entry(6, 1), entry(777, 1)];
    expect(lines(cart, later).map((line) => line.item.number)).toEqual([81]);
    const held = lines(cart, later, [], true);
    // One the menu no longer has cannot be drawn at all.
    expect(held.map((line) => line.item.number)).toEqual([81, 7, 6]);
    expect(total(held)).toBe(390 + 250 + 200);
    expect(held.flatMap((line) => lineAllergens(line, later).listed)).toEqual(expect.arrayContaining(["eggs", "soya", "milk"]));
  });

  it("adds what each choice costs to the dish, and says exactly how each line is taken", () => {
    const sauce = addon("sauce", "item");
    const found = lines([entry(25, 2, ["egg", "large"], ["sauce"]), entry(25, 1, ["regular"]), entry(81, 1)], withSizes, [sauce, addon("bag", "bill")]);
    // 8.20 + 1.50 + 0.80, and the plain one.
    expect(found.map((line) => line.unitPence)).toEqual([1050, 820, 390]);
    expect(found[0].choices.map((choice) => choice.id)).toEqual(["large", "egg"]);
    expect(found[0].addons).toEqual([sauce]);
    expect(total(found)).toBe(2 * 1050 + 820 + 390);
    expect(orderLines(found, true)).toEqual([
      chosen(25, 2, ["large", "egg"], ["sauce"]),
      chosen(25, 1, ["regular"]),
      chosen(81, 1),
    ]);
    // A shop with no options and no add-ons gets a dish and how many, as before.
    expect(orderLines(lines([entry(81, 2)], menu), false)).toEqual([{ number: 81, itemId: "item-81", qty: 2 }]);
    expect(firstChoices(withSizes.find((item) => item.number === 25)!)).toEqual(["regular"]);
    expect(firstChoices(menu[0])).toEqual([]);
  });

  it("offers a dish its own extras and its category's, and no other dish's (DAN-86)", () => {
    const egg = addon("egg", "item", { level: "item", targets: ["item-25"] });
    const dip = addon("dip", "item", { level: "category", targets: ["starters"] });
    const large = addon("large", "item", { level: "category", targets: ["rice"] });
    const box = addon("box", "item");
    const all = [egg, dip, large, box, addon("bag", "bill")];
    const rice = withSizes.find((item) => item.number === 25)!;
    const other = withSizes.find((item) => item.number === 81)!;
    expect(rice.categoryId).toBe("rice");
    expect(extrasFor(rice, all).map((entry) => entry.id)).toEqual(["egg", "large", "box"]);
    expect(extrasFor(other, all).map((entry) => entry.id)).toEqual(["large", "box"]);
    // A basket line holding an extra its dish does not have is left out: the shop would refuse it.
    expect(lines([entry(25, 1, ["large"], ["egg"])], withSizes, all)).toHaveLength(1);
    expect(lines([entry(81, 1, [], ["egg"])], withSizes, all)).toHaveLength(0);
    expect(lines([entry(81, 1, [], ["dip"])], withSizes, all)).toHaveLength(0);
    expect(lines([entry(81, 1, [], ["box"])], withSizes, all)).toHaveLength(1);
  });

  it("leaves out a line whose choices no longer fit the dish, rather than send what the shop would refuse", () => {
    const sauce = addon("sauce", "item");
    const fits = (line: ReturnType<typeof entry>, addons: Addon[] = [sauce]) => lines([line], withSizes, addons).length === 1;
    expect(fits(entry(25, 1, ["large"]))).toBe(true);
    // A choice the dish no longer has; two sizes at once; an add-on the shop has taken away, or one for the bill.
    expect(fits(entry(25, 1, ["jumbo"]))).toBe(false);
    expect(fits(entry(25, 1, ["regular", "large"]))).toBe(false);
    expect(fits(entry(25, 1, ["large"], ["sauce"]), [])).toBe(false);
    expect(fits(entry(25, 1, ["large"], ["bag"]), [addon("bag", "bill")])).toBe(false);
    expect(fits(entry(81, 1, ["large"]))).toBe(false);
    // No size named (the owner added sizes since): the first, as the shop itself would take.
    const defaulted = lines([entry(25, 1)], withSizes);
    expect(defaulted[0].choices.map((choice) => choice.id)).toEqual(["regular"]);
    expect(defaulted[0].unitPence).toBe(820);
  });

  it("lists every allergen of a line, in the shop's order: the item, those inside a set meal, and the choices taken", () => {
    const listed = (basket: Basket, items: MenuItem[]) => lineAllergens(lines(basket, items)[0], items).listed;
    expect(listed([entry(201, 1)], menu)).toEqual(["gluten", "eggs", "sesame", "soya"]);
    expect(listed([entry(25, 1, ["regular"])], withSizes)).toEqual(["gluten"]);
    // The fried egg brings eggs and milk that the dish itself does not have.
    expect(listed([entry(25, 1, ["regular", "egg"])], withSizes)).toEqual(["gluten", "eggs", "milk"]);
  });

  it("says whether an item's card carries the Allergens mark: its own, or one only a choice brings", () => {
    expect(listsAllergens(dish(81, 390, { allergens: ["eggs"] }), menu)).toBe(true);
    // Nothing of its own, but the fried egg it can be taken with brings eggs and milk.
    expect(listsAllergens(dish(7, 500, { options: SIZES }), menu)).toBe(true);
    expect(listsAllergens(dish(7, 500, { options: [SIZES[0]] }), menu)).toBe(false);
    expect(listsAllergens(dish(5, 300), menu)).toBe(false);
  });

  it("marks an item that only an extra brings an allergen to (DAN-310), and not for one the item does not have", () => {
    const cheese = addon("cheese", "item", { level: "item", targets: ["item-5"], allergens: ["milk"] });
    expect(listsAllergens(dish(5, 300), menu, [cheese])).toBe(true);
    expect(listsAllergens(dish(7, 500), menu, [cheese])).toBe(false);
    expect(listsAllergens(dish(5, 300), menu, [{ ...cheese, allergens: [] }])).toBe(false);
    // Beside what the dish itself says: something below can add to it, or nobody has said what it brings (DAN-310).
    expect(canAddAllergens(dish(5, 300), [cheese], [])).toBe(true);
    expect(canAddAllergens(dish(5, 300), [cheese], ["milk"])).toBe(false);
    expect(canAddAllergens(dish(5, 300), [{ ...cheese, allergens: [], noAllergens: false }], ["milk"])).toBe(true);
    expect(canAddAllergens(dish(5, 300), [{ ...cheese, allergens: [], noAllergens: true }], [])).toBe(false);
    expect(canAddAllergens(dish(5, 300), [{ ...cheese, value: -80 }], [])).toBe(false);
    expect(canAddAllergens(dish(7, 500, { options: SIZES }), [], [])).toBe(true);
    expect(canAddAllergens(dish(7, 500, { options: [SIZES[0]] }), [], [])).toBe(false);
  });

  describe("a set meal brings what its dishes bring (DAN-211, text 69)", () => {
    const parts = [dish(1, 560, { allergens: ["gluten", "crustaceans"] }), dish(25, 790, { allergens: ["gluten"] }), dish(81, 390, { allergens: ["eggs"] }), dish(5, 300)];
    const set = (includes: number[], extra: Partial<MenuItem> = {}) => dish(101, 2400, { kind: "set", includes: includes.map((number) => ({ number, qty: 2 })), ...extra });

    it("is the set and the dishes it includes, in the menu's order, without one taken off the menu", () => {
      const meal = set([81, 1, 99]);
      expect(withParts(meal, [...parts, meal]).map((each) => each.number)).toEqual([101, 1, 81]);
      expect(withParts(parts[0], parts)).toEqual([parts[0]]);
    });

    it("lists the set's own allergens and each dish's, once, as the bill does", () => {
      const meal = set([1, 25, 81, 5], { allergens: ["sesame"] });
      // In one order everywhere: on its page, and in the check before ordering.
      expect(allergensOf(meal, parts)).toEqual(["gluten", "crustaceans", "eggs", "sesame"]);
      expect(lineAllergens(lines([entry(101, 1)], [...parts, meal])[0], [...parts, meal]).listed).toEqual(allergensOf(meal, parts));
      expect(allergensOf(set([99, 5]), parts)).toEqual([]);
      // A dish alone is as it was.
      expect(allergensOf(parts[0], parts)).toEqual(["gluten", "crustaceans"]);
    });

    it("counts a dish that is sold out: it is still on the menu", () => {
      const soldOut = [...parts.filter((each) => each.number !== 81), { ...parts[2], soldOut: true }];
      const meal = set([81, 5]);
      expect(allergensOf(meal, soldOut)).toEqual(["eggs"]);
      expect(listsAllergens(meal, soldOut)).toBe(true);
      expect(lineAllergens(lines([entry(101, 1)], [...soldOut, meal])[0], [...soldOut, meal]).listed).toEqual(["eggs"]);
    });

    it("counts a dish listed in two entries once", () => {
      // The shop's cloud adds the two together as it reads a menu file, so this is the site's own care.
      const meal = set([1, 1, 25]);
      expect(withParts(meal, parts).map((each) => each.number)).toEqual([101, 1, 25]);
      expect(allergensOf(meal, parts)).toEqual(["gluten", "crustaceans"]);
      expect(lineAllergens(lines([entry(101, 1)], [...parts, meal])[0], [...parts, meal]).listed).toEqual(["gluten", "crustaceans"]);
    });

    it("carries the mark when only a dish in it lists one", () => {
      expect(listsAllergens(set([81]), parts)).toBe(true);
      expect(listsAllergens(set([5]), parts)).toBe(false);
      expect(listsAllergens(set([99]), parts)).toBe(false);
    });
  });

  it("reads a stored basket defensively, one saved before options included", () => {
    // Before options, the basket was dish number to quantity.
    expect(parse({ 81: 2, x: 1, 0: 3, 1000: 1, 25: -1, 201: 2.5, 5: 99 })).toEqual([entry(5, MAX_QTY), entry(81, 2)]);
    expect(parse("nonsense")).toEqual([]);
    expect(parse(null)).toEqual([]);
    expect(
      parse([
        { number: 25, qty: 2, options: ["large", "large", "<script>", 7], addons: ["sauce"] },
        { number: 25, qty: 1, options: ["large"], addons: ["sauce"] },
        { number: 81, qty: 0 },
        { number: "81", qty: 1 },
        null,
        "x",
      ]),
    ).toEqual([entry(25, 3, ["large"], ["sauce"])]);
  });
});

describe("the two prices on the menu (DAN-211, text 30)", () => {
  const group = (kind: "one" | "any", ...prices: number[]): OptionGroup => ({
    id: `g${prices.join("")}`,
    nameEn: "Group",
    nameZh: "",
    kind,
    choices: prices.map((pricePence, at) => ({ id: `c${at}`, nameEn: `C${at}`, nameZh: "", pricePence, allergens: [] })),
  });
  const least = (pricePence: number, ...options: OptionGroup[]) => leastPrice(dish(1, pricePence, { options }));

  it("starts at the least the dish can be had for", () => {
    // A child's portion takes money off; every size costs more; the whole price is on the sizes.
    expect(least(710, group("one", 0, -250, 200))).toEqual({ pence: 460, from: true });
    expect(least(420, group("one", 100, 300))).toEqual({ pence: 520, from: true });
    expect(least(0, group("one", 420, 620))).toEqual({ pence: 420, from: true });
    // The cheapest of each group that must be chosen from.
    expect(least(500, group("one", 0, 100), group("one", 50, 70))).toEqual({ pence: 550, from: true });
  });

  it("says from only where the choices of a group to choose one of differ in price", () => {
    expect(least(500)).toEqual({ pence: 500, from: false });
    expect(leastPrice(dish(1, 500))).toEqual({ pence: 500, from: false });
    expect(least(500, group("one", 0, 0))).toEqual({ pence: 500, from: false });
    expect(least(500, group("one", 100, 100))).toEqual({ pence: 600, from: false });
    // What may be left out does not change where the price starts.
    expect(least(500, group("any", -100, 80))).toEqual({ pence: 500, from: false });
  });

  const extra = (id: string, value: number, more: Partial<Addon> = {}): Addon => ({ id, nameEn: id, nameZh: "", scope: "item", level: "item", targets: [], kind: "fixed", value, auto: false, required: false, ...more });

  it("adds the extras ticked and the ones included to one of the dish", () => {
    const extras = [extra("egg", 120), extra("box", 20, { required: true }), extra("deal", -50)];
    expect(unitWithExtras(390, extras, [])).toBe(410);
    expect(unitWithExtras(390, extras, ["egg"])).toBe(530);
    expect(unitWithExtras(390, extras, ["egg", "deal"])).toBe(480);
    expect(unitWithExtras(390, [], [])).toBe(390);
  });

  it("gives no price once an extra that is a percentage applies: the shop works that out", () => {
    const share = extra("share", 1000, { kind: "percent" });
    expect(unitWithExtras(390, [share], [])).toBe(390);
    expect(unitWithExtras(390, [share], ["share"])).toBeNull();
    expect(unitWithExtras(390, [{ ...share, required: true }], [])).toBeNull();
  });
});

describe("a set meal short of a dish (DAN-261)", () => {
  const set = { id: "item-100", number: 100, categoryId: "sets", nameEn: "Set", nameZh: "套餐", pricePence: 1250, allergens: [], includes: [], soldOut: false, kind: "set" } as unknown as MenuItem;
  const short: MenuItem = { ...set, short: { number: 25, reason: "sold_out" } };

  it("cannot be ordered, and stays on an order that has it: the guest takes it off", () => {
    expect([offSale(set), offSale(short), offSale({ ...set, soldOut: true })]).toEqual([false, true, true]);
    expect(lines([{ number: 100, qty: 1, options: [], addons: [] }], [short])).toHaveLength(1);
  });
});

describe("a dish stays the dish that was chosen when its number moves to another (DAN-211, text 81)", () => {
  const rice = dish(81, 390, { id: "rice" });
  const beef = dish(42, 850, { id: "beef", allergens: ["soya"] });
  /** The two after their numbers were swapped, the rice dearer since. */
  const swapped = [{ ...rice, number: 42, pricePence: 400 }, { ...beef, number: 81 }];
  const kept = add([], plain(rice), 2);

  it("keeps the dish's id beside its number", () => {
    expect(kept).toEqual([{ number: 81, itemId: "rice", qty: 2, options: [], addons: [] }]);
    expect(parse(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
    // Anything that is no id is left out, and the line is read by its number.
    expect(parse([{ number: 81, itemId: "not an id", qty: 1 }, { number: 42, itemId: 7, qty: 1 }])).toEqual([entry(81, 1), entry(42, 1)]);
  });

  it("finds the dish by its id, and sends it with the number it has now", () => {
    const [line] = lines(kept, swapped);
    expect([line.item.id, line.item.number, line.unitPence]).toEqual(["rice", 42, 400]);
    expect(orderLines([line], false)).toEqual([{ number: 42, itemId: "rice", qty: 2 }]);
    expect(orderLines([line], true)).toEqual([{ number: 42, itemId: "rice", qty: 2, options: [], addons: [] }]);
  });

  it("never draws a dish as another that has its old number", () => {
    expect(lines(kept, [{ ...beef, number: 81 }])).toEqual([]);
    expect(lines(kept, [{ ...beef, number: 81 }], [], true)).toEqual([]);
  });

  it("keeps two dishes that had one number as two lines, each counted on its own card", () => {
    const newcomer = { ...beef, number: 81 };
    const two = add(kept, plain(newcomer));
    expect(two.map((line) => [line.itemId, line.qty])).toEqual([["rice", 2], ["beef", 1]]);
    expect([countOf(two, newcomer), countOf(two, swapped[0])]).toEqual([1, 2]);
    expect(plainLineOf(two, newcomer)).toEqual(two[1]);
    expect(add(two, plain(swapped[0]), -2)).toEqual([two[1]]);
    expect(keyOf(two[0])).not.toBe(keyOf(two[1]));
  });

  it("gives a line kept from before its id by its number, once, and follows the dish after", () => {
    const old = [entry(81, 1), entry(9, 1)];
    const read = followed(old, [rice, beef]);
    expect(read).toEqual([{ number: 81, itemId: "rice", qty: 1, options: [], addons: [] }, entry(9, 1)]);
    expect(followed(read, swapped)[0]).toMatchObject({ number: 42, itemId: "rice" });
    // Nothing to change: the same basket, so that nothing is written again.
    expect(followed(read, [rice, beef])).toBe(read);
    // Added to as it is now, or before it has its id: the same line.
    expect(add(read, plain(rice)).map((line) => line.qty)).toEqual([2, 1]);
    expect(add(old, plain(rice)).map((line) => line.qty)).toEqual([2, 1]);
  });
});

describe("the names kept with an order (DAN-279)", () => {
  const menuItem = { id: "item-81", number: 81, nameEn: "Egg fried rice", nameZh: "蛋炒飯", categoryId: "rice" };
  const entry = { number: 81, itemId: "item-81", qty: 1, options: [], addons: [] };

  it("keeps each dish's names and category as the menu has them, and reads them back", () => {
    const kept = named([entry], [menuItem]);
    expect(kept).toEqual([{ ...entry, nameEn: "Egg fried rice", nameZh: "蛋炒飯", categoryId: "rice" }]);
    expect(parse(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
    // Nothing new: the same order.
    expect(named(kept, [menuItem])).toBe(kept);
  });

  it("reads an order kept before this as it was, and keeps what a dish the menu has lost was called", () => {
    expect(parse([entry])).toEqual([entry]);
    const kept = named([entry], [menuItem]);
    expect(named(kept, [])).toBe(kept);
    expect(parse([{ ...entry, nameEn: 5, categoryId: "not an id!" }])).toEqual([entry]);
  });
});

describe("what an open sheet still has chosen (DAN-279)", () => {
  const group = (id: string, kind: "one" | "any", ...ids: string[]) => ({ id, kind, choices: ids.map((choice) => ({ id: choice })) }) as unknown as OptionGroup;

  it("takes the first left of a group whose chosen one has gone, and drops a gone extra choice", () => {
    const options = [group("size", "one", "regular", "small"), group("extras", "any", "egg")];
    expect(choicesNow({ options }, ["large", "cheese", "egg"])).toEqual(["regular", "egg"]);
    expect(choicesNow({ options }, ["small"])).toEqual(["small"]);
  });
});

describe("none of the 14, or not filled in (DAN-211, text 55)", () => {
  const listed = dish(1, 390, { allergens: ["eggs"], noAllergens: false });
  const none = dish(2, 310, { noAllergens: true });
  const blank = dish(3, 420, { noAllergens: false });
  const unsaid = dish(4, 420);
  const set = (parts: MenuItem[], extra: Partial<MenuItem> = {}) => dish(100, 990, { kind: "set", includes: parts.map((part) => ({ number: part.number, qty: 1 })), noAllergens: false, ...extra });
  const said = (item: MenuItem, items: MenuItem[]) => {
    const state = allergenState(item, [...items, item]);
    return { allergens: state.allergens, blank: state.blank.map((each) => each.number), none: state.none };
  };

  it("reads a dish by itself: what it lists, none, not filled in, or a cloud that does not say", () => {
    expect(said(listed, [])).toEqual({ allergens: ["eggs"], blank: [], none: false });
    expect(said(none, [])).toEqual({ allergens: [], blank: [], none: true });
    expect(said(blank, [])).toEqual({ allergens: [], blank: [3], none: false });
    expect(said(unsaid, [])).toEqual({ allergens: [], blank: [], none: false });
  });

  it("reads a set meal from its parts, whatever is said of the set", () => {
    const parts = [listed, none, blank];
    for (const own of [{}, { noAllergens: true }]) {
      expect(said(set([listed, none], own), parts)).toEqual({ allergens: ["eggs"], blank: [], none: false });
      expect(said(set([listed, blank], own), parts)).toEqual({ allergens: ["eggs"], blank: [3], none: false });
      expect(said(set([none, blank], own), parts)).toEqual({ allergens: [], blank: [3], none: false });
      expect(said(set([listed, none, blank], own), parts)).toEqual({ allergens: ["eggs"], blank: [3], none: false });
      expect(said(set([none], own), parts)).toEqual({ allergens: [], blank: [], none: true });
    }
    expect(said(set([blank]), parts)).toEqual({ allergens: [], blank: [3], none: false });
    expect(said(set([listed]), parts)).toEqual({ allergens: ["eggs"], blank: [], none: false });
    // A dish of the set that is not on the menu: what it contains is not known.
    expect(said(set([none, unsaid]), [none])).toEqual({ allergens: [], blank: [], none: false });
  });

  describe("one line of the order, as the shop keeps it (DAN-308, DAN-310)", () => {
    const choice = (id: string, extra: object) => ({ id, nameEn: id, nameZh: `${id}中`, pricePence: 0, allergens: [], ...extra });
    const sauces = [choice("chilli", { noAllergens: false }), choice("salt", { noAllergens: true }), choice("soy", { allergens: ["soya" as const], noAllergens: false })];
    const sauced = dish(5, 500, { noAllergens: true, options: [{ id: "sauce", nameEn: "Sauce", nameZh: "醬", kind: "any", choices: sauces }] });
    const meal = set([none, blank]);
    const menu = [listed, none, blank, unsaid, sauced, meal];
    const extra = (id: string, more: Partial<Addon>) => addon(id, "item", { level: "item", targets: ["item-2"], allergens: [], noAllergens: false, ...more });
    const extras = [
      extra("cheese", { allergens: ["milk"] }),
      extra("herbs", { noAllergens: true }),
      extra("seeds", {}),
      // What the shop always adds, and money off, which is no food.
      extra("dressing", { targets: ["item-3"], required: true, allergens: ["mustard"] }),
      extra("offer", { value: -50 }),
      extra("half", { kind: "percent", value: 1000, allergens: ["nuts"] }),
    ];
    const says = (number: number, options: string[] = [], addons: string[] = [], items = menu) => {
      const { listed, notGivenFor, known } = lineAllergens(lines([entry(number, 1, options, addons)], items, extras)[0], items);
      return { listed, notGiven: notGivenFor.map((each) => each.nameEn), known };
    };

    it("lists, says none, or names what is not filled in", () => {
      expect(says(1)).toEqual({ listed: ["eggs"], notGiven: [], known: true });
      expect(says(2)).toEqual({ listed: [], notGiven: [], known: true });
      expect(says(3, [], [])).toEqual({ listed: ["mustard"], notGiven: ["Dish 3"], known: true });
      // A cloud that does not say which of the two it is.
      expect(says(4)).toEqual({ listed: [], notGiven: [], known: false });
    });

    it("counts the choices taken, each by its own name where nobody has filled it in", () => {
      expect(says(5, ["salt"])).toEqual({ listed: [], notGiven: [], known: true });
      expect(says(5, ["soy", "chilli"])).toEqual({ listed: ["soya"], notGiven: ["chilli"], known: true });
      const { notGivenFor } = lineAllergens(lines([entry(5, 1, ["chilli"])], menu)[0], menu);
      expect(notGivenFor).toEqual([{ nameEn: "chilli", nameZh: "chilli中" }]);
    });

    it("counts the extras: those ticked, and the ones the shop always adds, but not money off", () => {
      expect(says(2, [], ["cheese"])).toEqual({ listed: ["milk"], notGiven: [], known: true });
      expect(says(2, [], ["herbs"])).toEqual({ listed: [], notGiven: [], known: true });
      expect(says(2, [], ["cheese", "seeds"])).toEqual({ listed: ["milk"], notGiven: ["seeds"], known: true });
      expect(says(2, [], ["half"])).toEqual({ listed: ["nuts"], notGiven: [], known: true });
      expect(says(2, [], ["offer"])).toEqual({ listed: [], notGiven: [], known: true });
      // Of a cloud from before an extra could say, nothing is known of it.
      const before = lineAllergens(lines([entry(2, 1, [], ["sauce"])], menu, [addon("sauce", "item")])[0], menu);
      expect(before).toEqual({ listed: [], notGivenFor: [], known: false });
    });

    it("reads a set meal from its items, and names the set itself where one of them is not on the menu", () => {
      expect(says(100)).toEqual({ listed: [], notGiven: ["Dish 3"], known: true });
      const short = [listed, set([listed, none])];
      expect(says(100, [], [], short)).toEqual({ listed: ["eggs"], notGiven: ["Dish 100"], known: true });
      // Nothing filled in for the set itself is no gap: its items speak for it.
      expect(says(100, [], [], [listed, none, set([listed, none])])).toEqual({ listed: ["eggs"], notGiven: [], known: true });
    });

    it("has a row for each way an item is taken, in the order they are on the bill", () => {
      const by = (id: string) => ({ id, name: "", number: 1 });
      const basket = [entry(5, 1, ["soy"]), entry(1, 2), entry(5, 1, ["salt"]), { ...entry(1, 1), id: "line-9", by: by("guest") }];
      const rows = allergenRows(lines(basket, menu, extras), menu);
      // The same item taken the same way by two guests of a table is one row.
      expect(rows.map((row) => [row.item.number, row.taken.map((each) => each.nameEn), row.allergens.listed])).toEqual([
        [5, ["soy"], ["soya"]],
        [1, [], ["eggs"]],
        [5, ["salt"], []],
      ]);
      expect(allergenRows(lines([entry(2, 1, [], ["cheese"])], menu, extras), menu)[0].taken.map((each) => each.nameEn)).toEqual(["cheese"]);
    });
  });
});

describe("the words on the label of what is sold ready packed (DAN-311)", () => {
  const cola = dish(42, 150, { nameEn: "Cola", readyPacked: true, labelText: "330 ml\nCarbonated water, sugar" });
  const crisps = dish(43, 120, { nameEn: "Crisps", readyPacked: true, labelText: "Potatoes, oil, salt" });

  it("are the item's own, as the shop typed them", () => {
    expect(onLabels(cola, [cola])).toEqual([{ item: cola, text: "330 ml\nCarbonated water, sugar" }]);
  });

  it("are none for food the shop makes, for one with no words yet, and on a cloud from before", () => {
    for (const item of [dish(81, 390), dish(81, 390, { readyPacked: false, labelText: "" }), dish(44, 100, { readyPacked: true, labelText: "" }), dish(44, 100, { readyPacked: true, labelText: "  " })]) {
      expect(onLabels(item, [item])).toEqual([]);
    }
  });

  it("are each of its items' for a set, and the set's own first", () => {
    const meal = dish(301, 900, { kind: "set", includes: [{ number: 43, qty: 1 }, { number: 81, qty: 1 }, { number: 42, qty: 2 }] });
    const items = [menu[0], cola, crisps, meal];
    expect(onLabels(meal, items).map(({ item }) => item.number)).toEqual([42, 43]);
    const hamper = { ...meal, readyPacked: true, labelText: "Packed for you by Golden Dragon" };
    expect(onLabels(hamper, items).map(({ item }) => item.number)).toEqual([301, 42, 43]);
  });
});

describe("room for more of a dish (DAN-211, text 29)", () => {
  const dishAt = (number: number) => ({ number, options: [], addons: [] });
  const thirty: Basket = Array.from({ length: MAX_LINES }, (_, at) => ({ number: 200 + at, qty: 1, options: [], addons: [] }));

  it("is what is left of 20 on the line it would join", () => {
    expect(roomFor([], dishAt(81))).toEqual({ left: 20, full: null });
    expect(roomFor([{ ...dishAt(81), qty: 18 }], dishAt(81))).toEqual({ left: 2, full: null });
    expect(roomFor([{ ...dishAt(81), qty: 20 }], dishAt(81))).toEqual({ left: 0, full: "line" });
    // The same dish taken another way is a line of its own.
    expect(roomFor([{ ...dishAt(81), qty: 20 }], { number: 81, options: ["large"], addons: [] })).toEqual({ left: 20, full: null });
  });

  it("is none for a dish that needs a line of its own once there are 30, and as it was for one that has a line", () => {
    expect(roomFor(thirty, dishAt(81))).toEqual({ left: 0, full: "order" });
    expect(roomFor(thirty, dishAt(200))).toEqual({ left: 19, full: null });
  });

  it("at a table is counted on this guest's own lines, and the 30 lines on everybody's", () => {
    const others: Basket = [{ ...dishAt(81), qty: 20 }];
    expect(roomFor(others, dishAt(81), [])).toEqual({ left: 20, full: null });
    expect(roomFor(thirty, dishAt(200), [])).toEqual({ left: 0, full: "order" });
  });
});
