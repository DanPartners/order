import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ApiError, loadOrder, loadShop, photoUrl, placeOrder } from "../api";
import { brandLogo } from "../brand";
import type { PlaceOrderInput } from "../types";
import { DemoBackend } from "./backend";
import { PEARL_PARTY } from "./pearl-party";
import { DEMO_SLUGS, demoShopAt } from "./shops";

/** The demo shops built into the site, by address name (DAN-104), and Pearl Party, the bubble tea shop. */

const offline = () => Promise.reject(new Error("a demo shop sends nothing"));

const order = (patch: Partial<PlaceOrderInput> = {}): PlaceOrderInput => ({
  customerName: "Mei",
  phone: "07700 900123",
  notes: "",
  lines: [{ number: 3, qty: 2, options: ["large", "pearls", "pudding"] }],
  payWith: "at_shop",
  allergensConfirmed: true,
  confirmed: ["allergens"],
  table: null,
  fulfilment: "collection",
  ...patch,
});

function pearl() {
  let saved: string | null = null;
  return new DemoBackend(PEARL_PARTY.menu, { read: () => saved, write: (value) => void (saved = value) }, () => Date.UTC(2026, 11, 2, 15, 0, 0));
}

describe("the demo shops", () => {
  it("are Takoyaki Party at demo and Pearl Party at pearl-party", () => {
    expect(DEMO_SLUGS).toEqual(["demo", "pearl-party"]);
    expect(demoShopAt("demo")?.shop.name).toBe("Takoyaki Party");
    expect(demoShopAt("pearl-party")?.shop.name).toBe("Pearl Party");
    expect(demoShopAt("goldendragon")).toBeNull();
  });

  it.each(DEMO_SLUGS)("%s is whole: every item in a category, every name its own, every picture on the site", async (slug) => {
    const { shop, menu, groups } = await loadShop({ shop: slug, fetchImpl: offline });
    const demo = demoShopAt(slug)!;
    expect(menu.items.length).toBeGreaterThan(0);
    const categories = new Set(menu.categories.map((category) => category.id));
    expect(new Set(menu.items.map((item) => item.number)).size).toBe(menu.items.length);
    expect(new Set(menu.items.map((item) => item.id)).size).toBe(menu.items.length);
    for (const item of menu.items) {
      expect(categories.has(item.categoryId)).toBe(true);
      expect(item.pricePence).toBeGreaterThan(0);
      const choices = (item.options ?? []).flatMap((group) => group.choices.map((choice) => choice.id));
      // An order names a choice by its id alone, so no two in one item share one.
      expect(new Set(choices).size).toBe(choices.length);
      for (const group of item.options ?? []) expect(group.choices.length).toBeGreaterThan(0);
    }
    // Card and pay at the counter, collection only, with no Stripe key and no emailed bills.
    expect(shop.ordering).toMatchObject({ collection: true, table: false, delivery: false, card: true, payInPerson: true, bankTransfer: false });
    expect(shop.stripePublishableKey).toBeNull();
    expect(shop.emailBills).toBe(false);
    expect(groups.find((group) => group.id === "allergens")?.on).toBe(true);
    // Its logo and every picture it names are this site's own files.
    expect(photoUrl(brandLogo(shop.brand), "thumb", null, slug)).toMatch(/^\/_demo\//);
    for (const picture of Object.values(demo.pictures)) {
      for (const path of [picture.thumb, picture.large]) {
        expect(path).toMatch(/^\/_demo\//);
        expect(existsSync(join(process.cwd(), "public", path))).toBe(true);
      }
    }
    // No em dashes in anything a customer reads.
    expect(JSON.stringify({ shop, menu })).not.toContain("—");
  });

  it("are fresh copies: changing what one call gave does not change the demo", async () => {
    const first = await loadShop({ shop: "pearl-party" });
    first.menu.items[0].pricePence = 1;
    first.shop.name = "Changed";
    const again = await loadShop({ shop: "pearl-party" });
    expect(again.menu.items[0].pricePence).toBe(450);
    expect(again.shop.name).toBe("Pearl Party");
  });

  it("keep their own pictures: one demo's names mean nothing at another's address", () => {
    expect(photoUrl("demo/logo", "thumb", null, "demo")).toBe("/_demo/logo.svg");
    expect(photoUrl("demo/logo", "thumb", null, "pearl-party")).toBe("/_demo/pearl-party/logo.svg");
    expect(photoUrl("demo/takoyaki-1", "thumb", null, "pearl-party")).toBeNull();
    expect(photoUrl("demo/drink-1", "thumb", null, "demo")).toBeNull();
    // Each drink's photo, in menu order (DAN-104).
    const drinks: [number, string][] = [
      [1, "Classic Pearl Milk Tea"],
      [2, "Brown Sugar Pearl Milk"],
      [3, "Taro Milk Tea"],
      [4, "Hokkaido Milk Tea"],
      [5, "Mango Passion Green Tea"],
      [6, "Lychee Rose Oolong"],
      [7, "Fresh Lemon Black Tea"],
      [8, "Strawberry Yakult"],
      [9, "Matcha Red Bean Latte"],
      [10, "Cheese Foam Jasmine"],
      [11, "Mango Pomelo Sago"],
    ];
    for (const [number, name] of drinks) {
      const item = PEARL_PARTY.menu.items.find((entry) => entry.number === number);
      expect(item?.nameEn).toBe(name);
      expect(photoUrl(item?.photo, "thumb", null, "pearl-party")).toBe(`/_demo/pearl-party/drink-${number}-thumb.webp`);
      expect(photoUrl(item?.photo, "large", null, "pearl-party")).toBe(`/_demo/pearl-party/drink-${number}.webp`);
    }
    // A name an object has of its own is no picture.
    expect(photoUrl("constructor", "thumb", null, "pearl-party")).toBeNull();
  });

  it("keep their own orders and numbers", async () => {
    const atPearl = await placeOrder(order(), { shop: "pearl-party", fetchImpl: offline });
    expect(atPearl.order.number).toBe(1);
    const atTakoyaki = await placeOrder(order({ lines: [{ number: 1, qty: 1, options: [] }] }), { shop: "demo", fetchImpl: offline });
    expect(atTakoyaki.order.number).toBe(1);
    expect((await loadOrder(atPearl.token, { shop: "pearl-party" })).totalPence).toBe(1400);
    // Takoyaki Party knows nothing of Pearl Party's order.
    const elsewhere = await loadOrder(atPearl.token, { shop: "demo" }).catch((error: unknown) => error);
    expect(elsewhere).toBeInstanceOf(ApiError);
    expect((elsewhere as ApiError).code).toBe("not_found");
  });
});

describe("Pearl Party, the bubble tea demo shop", () => {
  it("is eleven drinks in milk tea, fruit tea and specials, in taro purple", async () => {
    const { shop, menu } = await loadShop({ shop: "pearl-party", fetchImpl: offline });
    expect(shop.nameZh).toBe("珍珠派對");
    expect(shop.brand).toEqual({ colour: "#7b4fa6", logo: "demo/logo" });
    expect(menu.categories.map((category) => [category.nameEn, category.nameZh])).toEqual([
      ["Milk tea", "奶茶"],
      ["Fruit tea", "水果茶"],
      ["Specials", "特飲"],
    ]);
    expect(menu.items.map((item) => [item.number, item.categoryId, item.pricePence])).toEqual([
      [1, "milk-tea", 450],
      [2, "milk-tea", 520],
      [3, "milk-tea", 490],
      [4, "milk-tea", 480],
      [5, "fruit-tea", 490],
      [6, "fruit-tea", 490],
      [7, "fruit-tea", 420],
      [8, "fruit-tea", 480],
      [9, "specials", 540],
      [10, "specials", 520],
      [11, "specials", 580],
    ]);
    expect(menu.addons).toEqual([]);
  });

  it("asks every drink its size, sugar and ice, and offers any toppings it does not already have", () => {
    for (const item of PEARL_PARTY.menu.items) {
      const groups = item.options ?? [];
      expect(groups.map((group) => [group.id, group.kind])).toEqual([
        ["size", "one"],
        ["sugar", "one"],
        ["ice", "one"],
        ["toppings", "any"],
      ]);
      expect(groups[0].choices.map((choice) => [choice.id, choice.pricePence])).toEqual([
        ["regular", 0],
        ["large", 80],
      ]);
      expect(groups[1].choices.map((choice) => choice.id)).toEqual(["sugar-100", "sugar-70", "sugar-50", "sugar-30", "sugar-0"]);
      expect(groups[2].choices.map((choice) => choice.id)).toEqual(["ice-normal", "ice-less", "ice-none"]);
      const toppings = groups[3].choices.map((choice) => choice.id);
      const has = item.number === 9 ? ["red-bean"] : item.number === 10 ? ["cheese-foam"] : [];
      expect(toppings).toEqual(["pearls", "coconut-jelly", "pudding", "popping-boba", "red-bean", "cheese-foam"].filter((id) => !has.includes(id)));
    }
    const toppings = PEARL_PARTY.menu.items[0].options![3].choices;
    expect(toppings.map((choice) => [choice.id, choice.pricePence, choice.allergens])).toEqual([
      ["pearls", 60, []],
      ["coconut-jelly", 60, []],
      ["pudding", 70, ["eggs", "milk"]],
      ["popping-boba", 70, []],
      ["red-bean", 60, []],
      ["cheese-foam", 90, ["milk"]],
    ]);
  });

  it("prices the size and every topping, and takes Regular, full sugar and normal ice when nothing else is chosen", () => {
    const demo = pearl();
    const quoted = demo.quote({
      lines: [
        { number: 3, qty: 2, options: ["large", "pearls", "pudding"] },
        { number: 7, qty: 1, options: [] },
        { number: 5, qty: 1, options: ["sugar-30", "ice-less", "popping-boba", "coconut-jelly"] },
      ],
    });
    expect(quoted.lines.map((line) => [line.number, line.unitPricePence, line.totalPence])).toEqual([
      // Taro Milk Tea £4.90 + Large £0.80 + pearls £0.60 + pudding £0.70.
      [3, 700, 1400],
      [7, 420, 420],
      // Mango Passion Green Tea £4.90 + popping boba £0.70 + coconut jelly £0.60.
      [5, 620, 620],
    ]);
    expect(quoted.lines[0].options?.map((option) => option.choiceId)).toEqual(["large", "sugar-100", "ice-normal", "pearls", "pudding"]);
    expect(quoted.lines[1].options?.map((option) => option.choiceId)).toEqual(["regular", "sugar-100", "ice-normal"]);
    expect(quoted.lines[2].options?.map((option) => option.choiceId)).toEqual(["regular", "sugar-30", "ice-less", "coconut-jelly", "popping-boba"]);
    expect(quoted.totalPence).toBe(2440);
  });

  it("refuses choices that do not fit the drink, as the shop would", () => {
    const demo = pearl();
    const refused = (options: string[], number = 1) => {
      try {
        demo.quote({ lines: [{ number, qty: 1, options }] });
      } catch (error) {
        return error instanceof ApiError ? error.code : "thrown";
      }
      return "priced";
    };
    expect(refused(["regular", "large"])).toBe("bad_options");
    expect(refused(["sugar-100", "sugar-0"])).toBe("bad_options");
    // A topping the drink already has is not offered again.
    expect(refused(["cheese-foam"], 10)).toBe("bad_options");
    expect(refused(["red-bean"], 9)).toBe("bad_options");
    // A takoyaki choice is no drink's.
    expect(refused(["eight"])).toBe("bad_options");
    expect(refused(["pearls", "coconut-jelly", "pudding", "popping-boba", "red-bean", "cheese-foam"])).toBe("priced");
  });
});
