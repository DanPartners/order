import { describe, expect, it } from "vitest";
import { fillWords, needsAllergenCheck, normalizeWords, RESTAURANT_WORDS, type Words } from "./words";

const shop: Words = {
  catalogEn: "Shop",
  catalogZh: "商店",
  itemEn: "Product",
  itemZh: "產品",
  itemsEn: "Products",
  itemsZh: "產品",
  preparingEn: "Being packed",
  preparingZh: "包裝中",
  allergenCheck: false,
  custom: false,
};

describe("filling the shop's words into copy", () => {
  it("fills each placeholder in English, lower-casing the lower-case ones", () => {
    expect(fillWords("Back to the {catalog}", shop, "en")).toBe("Back to the shop");
    expect(fillWords("{Catalog}", shop, "en")).toBe("Shop");
    expect(fillWords("A {item} sold out. {Items} and {items}.", shop, "en")).toBe("A product sold out. Products and products.");
    expect(fillWords("Your order: {preparing}.", shop, "en")).toBe("Your order: being packed.");
    expect(fillWords("{Preparing}", shop, "en")).toBe("Being packed");
  });

  it("gives the Chinese word as it is, whichever the placeholder", () => {
    expect(fillWords("返回{catalog}", shop, "zh-Hant")).toBe("返回商店");
    expect(fillWords("{Catalog}", shop, "zh-Hant")).toBe("商店");
    expect(fillWords("你的訂單：{preparing}。", shop, "zh-Hant")).toBe("你的訂單：包裝中。");
  });

  it("reads as before for a restaurant", () => {
    expect(fillWords("{Catalog}", RESTAURANT_WORDS, "en")).toBe("Menu");
    expect(fillWords("{Catalog}", RESTAURANT_WORDS, "zh-Hant")).toBe("餐牌");
    expect(fillWords("None of these {items} list an allergen.", RESTAURANT_WORDS, "en")).toBe("None of these dishes list an allergen.");
    expect(fillWords("Your order: {preparing}.", RESTAURANT_WORDS, "en")).toBe("Your order: being cooked.");
  });

  it("keeps an abbreviation's capitals, and leaves other braces and plain copy alone", () => {
    expect(fillWords("The {items}", { ...shop, itemsEn: "TV sets" }, "en")).toBe("The TV sets");
    expect(fillWords("Table {number}", shop, "en")).toBe("Table {number}");
    expect(fillWords("Sold out", shop, "en")).toBe("Sold out");
  });

  it("does not read the shop's words as placeholders", () => {
    expect(fillWords("{item}", { ...shop, itemEn: "{items}" }, "en")).toBe("{items}");
  });
});

describe("the shop's words as the API gives them", () => {
  it("falls back to the restaurant's when words are missing, with the allergen check on", () => {
    for (const missing of [undefined, null, "words", 3]) {
      expect(normalizeWords(missing)).toEqual(RESTAURANT_WORDS);
    }
    expect(RESTAURANT_WORDS.allergenCheck).toBe(true);
    expect(RESTAURANT_WORDS.catalogEn).toBe("Menu");
  });

  it("takes what the shop sent, and the restaurant's word for any left empty or missing", () => {
    expect(normalizeWords(shop)).toEqual(shop);
    const partial = normalizeWords({ catalogEn: "Shop", itemEn: "  ", itemsEn: 5 });
    expect(partial.catalogEn).toBe("Shop");
    expect(partial.itemEn).toBe("Dish");
    expect(partial.itemsEn).toBe("Dishes");
  });

  it("turns the allergen check off only when the shop says false", () => {
    expect(normalizeWords({ ...shop, allergenCheck: false }).allergenCheck).toBe(false);
    expect(normalizeWords({ ...shop, allergenCheck: true }).allergenCheck).toBe(true);
    expect(normalizeWords({ ...shop, allergenCheck: undefined }).allergenCheck).toBe(true);
    expect(normalizeWords({ ...shop, allergenCheck: "no" }).allergenCheck).toBe(true);
  });
});

describe("the allergen step", () => {
  it("is skipped when the shop does not check allergens, and kept otherwise", () => {
    expect(needsAllergenCheck(shop)).toBe(false);
    expect(needsAllergenCheck({ ...shop, allergenCheck: true })).toBe(true);
    expect(needsAllergenCheck(RESTAURANT_WORDS)).toBe(true);
    expect(needsAllergenCheck(normalizeWords(undefined))).toBe(true);
  });
});
