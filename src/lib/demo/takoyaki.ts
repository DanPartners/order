import type { Allergen, Category, MenuItem, OptionGroup } from "../types";
import { DEMO_GROUPS, DEMO_WORDS, demoShopDetails, inOrder, type DemoPicture, type DemoShop } from "./common";

/**
 * Takoyaki Party (章魚燒派對), the first demo shop (RK, 2 Dec 2026, DAN-100).
 * It answers at the address name `demo` (`order.dan.partners/demo`, or
 * `NEXT_PUBLIC_DAN_SHOP=demo` locally). The cloud keeps that name from every
 * shop (`RESERVED_SLUGS`).
 *
 * The menu is a takoyaki menu Ryan shared: nine flavours, each 6 or 8 pieces,
 * its HK$ prices taken at a quarter in pounds. The English names are
 * translations, and the allergens are a demo's, not a kitchen's.
 */

/** Takoyaki orange: deep enough for white words on it. */
export const TAKOYAKI_COLOUR = "#d9480f";

const CATEGORIES: Category[] = [
  { id: "classics", nameEn: "Classics", nameZh: "經典口味", sort: 1 },
  { id: "molten", nameEn: "Cheesy & Molten", nameZh: "芝士流心", sort: 2 },
  { id: "luxe", nameEn: "Seafood & Truffle", nameZh: "海鮮松露", sort: 3 },
];

/** 6 or 8 pieces: the menu's two prices, 8 always £1.50 more. */
const PIECES: OptionGroup[] = [
  {
    id: "pieces",
    nameEn: "Pieces",
    nameZh: "粒數",
    kind: "one",
    choices: [
      { id: "six", nameEn: "6 pieces", nameZh: "6粒", pricePence: 0, allergens: [] },
      { id: "eight", nameEn: "8 pieces", nameZh: "8粒", pricePence: 150, allergens: [] },
    ],
  },
];

/** Batter (wheat, egg, dashi), octopus, the sauce and the mayo. */
const BASE: Allergen[] = ["gluten", "eggs", "fish", "molluscs", "mustard", "soya"];
const withBase = (...more: Allergen[]): Allergen[] => inOrder(...BASE, ...more);

type Flavour = Pick<MenuItem, "number" | "categoryId" | "nameEn" | "nameZh" | "descriptionEn" | "pricePence" | "allergens">;

const FLAVOURS: Flavour[] = [
  {
    number: 1,
    categoryId: "classics",
    nameEn: "Original Osaka",
    nameZh: "元祖大阪",
    descriptionEn: "The classic: octopus in a crisp shell, takoyaki sauce, Japanese mayo, bonito flakes and seaweed.",
    pricePence: 700,
    allergens: withBase(),
  },
  {
    number: 2,
    categoryId: "classics",
    nameEn: "Molten Egg & 3.7 Milk",
    nameZh: "3.7牛乳流心玉子",
    descriptionEn: "A runny egg custard made with rich 3.7% milk, poured over the classic.",
    pricePence: 775,
    allergens: withBase("milk"),
  },
  {
    number: 5,
    categoryId: "classics",
    nameEn: "Japanese Honey Mustard",
    nameZh: "和風蜜糖芥末",
    descriptionEn: "Sweet honey mustard, Japanese style, with a sprinkle of seaweed.",
    pricePence: 750,
    allergens: withBase(),
  },
  {
    number: 3,
    categoryId: "molten",
    nameEn: "Torched Lava Cheese Crunch",
    nameZh: "火炙熔岩芝士脆脆",
    descriptionEn: "Melted cheese torched until it bubbles, with a crunchy crumb on top.",
    pricePence: 800,
    allergens: withBase("milk"),
  },
  {
    number: 6,
    categoryId: "molten",
    nameEn: "Salted Egg Golden Lava",
    nameZh: "鹹蛋黃金流沙",
    descriptionEn: "Golden salted egg yolk sauce that flows when you bite in.",
    pricePence: 800,
    allergens: withBase("milk"),
  },
  {
    number: 4,
    categoryId: "luxe",
    nameEn: "Rich Black Truffle",
    nameZh: "超濃香黑松露",
    descriptionEn: "Black truffle mayo and shaved truffle crumbs, deep and earthy.",
    pricePence: 825,
    allergens: withBase("milk"),
  },
  {
    number: 7,
    categoryId: "luxe",
    nameEn: "Loaded Mentaiko",
    nameZh: "超正啖啖明太子",
    descriptionEn: "Spicy cod roe mayo, lightly torched, piled on generously.",
    pricePence: 825,
    allergens: withBase(),
  },
  {
    number: 8,
    categoryId: "luxe",
    nameEn: "Loaded Crab Roe",
    nameZh: "超爆多蟹籽",
    descriptionEn: "Heaped with bright crab roe that pops with every bite.",
    pricePence: 850,
    allergens: withBase(),
  },
  {
    number: 9,
    categoryId: "luxe",
    nameEn: "Snow Crab Roe",
    nameZh: "松葉蟹皇蟹膏",
    descriptionEn: "Snow crab roe and rich crab butter sauce, the most indulgent of the lot.",
    pricePence: 850,
    allergens: withBase("crustaceans"),
  },
];

const ITEMS: MenuItem[] = FLAVOURS.map((flavour) => ({
  ...flavour,
  id: `takoyaki-${flavour.number}`,
  soldOut: false,
  kind: "item",
  includes: [],
  photo: `demo/takoyaki-${flavour.number}`,
  options: PIECES,
}));

/**
 * The logo is drawn (a takoyaki in a party hat). The item photos are crops of
 * the takoyaki menu Ryan shared (RK, 2 Dec 2026, DAN-101): the food only,
 * without the menu's printed names and prices. The source is small, so each
 * is about 340px wide; the menu's cards show them at about that size. As the
 * first demo shop, its files sit at the top of `/_demo/`.
 */
const PICTURES: Record<string, DemoPicture> = {
  "demo/logo": { thumb: "/_demo/logo.svg", large: "/_demo/logo.svg" },
  ...Object.fromEntries(FLAVOURS.map(({ number }) => [`demo/takoyaki-${number}`, { thumb: `/_demo/takoyaki-${number}.webp`, large: `/_demo/takoyaki-${number}.webp` }])),
};

export const TAKOYAKI_PARTY: DemoShop = {
  slug: "demo",
  shop: demoShopDetails({ name: "Takoyaki Party", nameZh: "章魚燒派對", colour: TAKOYAKI_COLOUR, logo: "demo/logo" }),
  menu: { categories: CATEGORIES, items: ITEMS, addons: [] },
  words: DEMO_WORDS,
  groups: DEMO_GROUPS,
  pictures: PICTURES,
};
