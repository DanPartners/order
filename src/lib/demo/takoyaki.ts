import { brandTheme } from "../brand";
import { allergensGroup, type ConstraintGroup } from "../constraints";
import type { Allergen, Category, Menu, MenuItem, OptionGroup, Shop } from "../types";
import type { Words } from "../words";

/**
 * Takoyaki Party (章魚燒派對), the demo shop (RK, 2 Dec 2026, DAN-100). It is
 * built into this site and answers at the address name `demo`
 * (`order.dan.partners/demo`, or `NEXT_PUBLIC_DAN_SHOP=demo` locally), so it
 * needs no cloud and nothing is sent anywhere. Ryan plans to move it to the
 * cloud later: everything here is in the shapes the shop's API answers with,
 * so it can be seeded there as it is.
 *
 * The menu is a takoyaki menu Ryan shared: nine flavours, each 6 or 8 pieces,
 * its HK$ prices taken at a quarter in pounds. The English names are
 * translations, and the allergens are a demo's, not a kitchen's.
 */

/** The address name the demo answers at. The cloud keeps it from every shop (`RESERVED_SLUGS`). */
export const DEMO_SHOP = "demo";

/** Takoyaki orange: deep enough for white words on it. */
export const DEMO_COLOUR = "#d9480f";

/** Every shop's fixed words (Menu, Item, Items, Being prepared; DAN-93). */
export const DEMO_WORDS: Words = {
  catalogEn: "Menu",
  catalogZh: "餐牌",
  itemEn: "Item",
  itemZh: "食品",
  itemsEn: "Items",
  itemsZh: "食品",
  preparingEn: "Being prepared",
  preparingZh: "製作中",
  allergenCheck: true,
  custom: false,
};

export const DEMO_SHOP_DETAILS: Shop = {
  name: "Takoyaki Party",
  nameZh: "章魚燒派對",
  // A demo has no street and no phone: nothing here should send anyone anywhere.
  address: "",
  city: "",
  phone: "",
  theme: brandTheme({ colour: DEMO_COLOUR, logo: null }),
  payments: { card: true, atShop: true },
  ordering: {
    acceptingOrders: true,
    open: true,
    table: false,
    collection: true,
    delivery: false,
    deliveryFeePence: null,
    deliveryMinimumPence: null,
    payInPerson: true,
    cashOnDelivery: false,
    card: true,
    bankTransfer: false,
    deliveryQuoted: false,
    deliveryFreeOverPence: null,
    payments: {
      table: { inPerson: false, card: false, bankTransfer: false },
      collection: { inPerson: true, card: true, bankTransfer: false },
      delivery: { inPerson: false, card: false, bankTransfer: false },
    },
  },
  // The demo's card step is its own: Stripe is never loaded.
  stripePublishableKey: null,
  stripeAccount: null,
  emailBills: false,
  brand: { colour: DEMO_COLOUR, logo: "demo/logo" },
  boardPreset: "standard",
};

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

const ORDER: Allergen[] = ["celery", "gluten", "crustaceans", "eggs", "fish", "lupin", "milk", "molluscs", "mustard", "nuts", "peanuts", "sesame", "soya", "sulphites"];
const withBase = (...more: Allergen[]): Allergen[] => ORDER.filter((allergen) => BASE.includes(allergen) || more.includes(allergen));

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
  // Each flavour's photo, bundled with the site (see photos.ts); none until it is there.
  photo: `demo/takoyaki-${flavour.number}`,
  options: PIECES,
}));

export const DEMO_MENU: Menu = { categories: CATEGORIES, items: ITEMS, addons: [] };

/** The allergens are every shop's group, checked on every order. */
export const DEMO_GROUPS: ConstraintGroup[] = [allergensGroup(true)];

/** The shop, its menu, its words and its groups, as `loadShop` gives them. Fresh copies, so nothing outside can change the demo. */
export function demoShop(): { shop: Shop; menu: Menu; words: Words; groups: ConstraintGroup[] } {
  return structuredClone({ shop: DEMO_SHOP_DETAILS, menu: DEMO_MENU, words: DEMO_WORDS, groups: DEMO_GROUPS });
}
