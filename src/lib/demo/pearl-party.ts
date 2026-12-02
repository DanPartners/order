import type { Allergen, Category, MenuItem, OptionChoice, OptionGroup } from "../types";
import { DEMO_GROUPS, demoShopDetails, inOrder, type DemoPicture, type DemoShop } from "./common";

/**
 * Pearl Party (珍珠派對), a bubble tea shop and the second demo shop (RK,
 * 2 Dec 2026, DAN-104). It answers at the address name `pearl-party`
 * (`order.dan.partners/pearl-party`), a normal shop address: the cloud does
 * not keep that name from shops yet (DAN-105).
 *
 * Eleven drinks, each with its size, sugar, ice and any toppings. The
 * toppings are choices on the drink, not the shop's add-ons (RK, 2 Dec 2026).
 * The allergens are a demo's, not a kitchen's.
 */

/** Taro purple: deep enough for white words on it. */
export const PEARL_COLOUR = "#7b4fa6";

const CATEGORIES: Category[] = [
  { id: "milk-tea", nameEn: "Milk tea", nameZh: "奶茶", sort: 1 },
  { id: "fruit-tea", nameEn: "Fruit tea", nameZh: "水果茶", sort: 2 },
  { id: "specials", nameEn: "Specials", nameZh: "特飲", sort: 3 },
];

const choice = (id: string, nameEn: string, nameZh: string, pricePence = 0, allergens: Allergen[] = []): OptionChoice => ({ id, nameEn, nameZh, pricePence, allergens });

/** The first of each "choose one" is what a drink comes as when nothing else is chosen. */
const SIZE: OptionGroup = {
  id: "size",
  nameEn: "Size",
  nameZh: "杯型",
  kind: "one",
  choices: [choice("regular", "Regular", "正常杯"), choice("large", "Large", "大杯", 80)],
};

const SUGAR: OptionGroup = {
  id: "sugar",
  nameEn: "Sugar",
  nameZh: "甜度",
  kind: "one",
  choices: [
    choice("sugar-100", "100% sugar", "正常甜"),
    choice("sugar-70", "70% sugar", "少甜"),
    choice("sugar-50", "50% sugar", "半甜"),
    choice("sugar-30", "30% sugar", "微甜"),
    choice("sugar-0", "0% sugar", "無糖"),
  ],
};

const ICE: OptionGroup = {
  id: "ice",
  nameEn: "Ice",
  nameZh: "冰量",
  kind: "one",
  choices: [choice("ice-normal", "Normal ice", "正常冰"), choice("ice-less", "Less ice", "少冰"), choice("ice-none", "No ice", "走冰")],
};

const TOPPING_CHOICES: OptionChoice[] = [
  choice("pearls", "Pearls", "珍珠", 60),
  choice("coconut-jelly", "Coconut jelly", "椰果", 60),
  choice("pudding", "Egg pudding", "布甸", 70, ["eggs", "milk"]),
  choice("popping-boba", "Popping boba", "爆爆珠", 70),
  choice("red-bean", "Red bean", "紅豆", 60),
  choice("cheese-foam", "Cheese foam", "芝士奶蓋", 90, ["milk"]),
];

/** Any toppings, but not one the drink already has. */
const toppings = (already: string[] = []): OptionGroup => ({
  id: "toppings",
  nameEn: "Toppings",
  nameZh: "配料",
  kind: "any",
  choices: TOPPING_CHOICES.filter((topping) => !already.includes(topping.id)),
});

type Drink = Pick<MenuItem, "number" | "categoryId" | "nameEn" | "nameZh" | "descriptionEn" | "pricePence" | "allergens"> & {
  /** Toppings already in the drink, so not offered again. */
  has?: string[];
};

const MILK = inOrder("milk");

const DRINKS: Drink[] = [
  {
    number: 1,
    categoryId: "milk-tea",
    nameEn: "Classic Pearl Milk Tea",
    nameZh: "珍珠奶茶",
    descriptionEn: "Black tea shaken with milk, over chewy brown sugar pearls.",
    pricePence: 450,
    allergens: MILK,
  },
  {
    number: 2,
    categoryId: "milk-tea",
    nameEn: "Brown Sugar Pearl Milk",
    nameZh: "黑糖珍珠鮮奶",
    descriptionEn: "Fresh milk over warm brown sugar pearls, with caramel stripes down the cup. No tea in this one.",
    pricePence: 520,
    allergens: MILK,
  },
  {
    number: 3,
    categoryId: "milk-tea",
    nameEn: "Taro Milk Tea",
    nameZh: "香芋奶茶",
    descriptionEn: "Creamy taro blended into milk tea, nutty and gently sweet.",
    pricePence: 490,
    allergens: MILK,
  },
  {
    number: 4,
    categoryId: "milk-tea",
    nameEn: "Hokkaido Milk Tea",
    nameZh: "北海道奶茶",
    descriptionEn: "Rich, creamy milk tea with a toasty caramel note.",
    pricePence: 480,
    allergens: MILK,
  },
  {
    number: 5,
    categoryId: "fruit-tea",
    nameEn: "Mango Passion Green Tea",
    nameZh: "芒果百香綠茶",
    descriptionEn: "Jasmine green tea shaken with mango and passion fruit.",
    pricePence: 490,
    allergens: [],
  },
  {
    number: 6,
    categoryId: "fruit-tea",
    nameEn: "Lychee Rose Oolong",
    nameZh: "荔枝玫瑰烏龍",
    descriptionEn: "Floral oolong tea with lychee and a hint of rose.",
    pricePence: 490,
    allergens: [],
  },
  {
    number: 7,
    categoryId: "fruit-tea",
    nameEn: "Fresh Lemon Black Tea",
    nameZh: "鮮檸檬紅茶",
    descriptionEn: "Black tea with slices of fresh lemon, bright and zesty.",
    pricePence: 420,
    allergens: [],
  },
  {
    number: 8,
    categoryId: "fruit-tea",
    nameEn: "Strawberry Yakult",
    nameZh: "士多啤梨益力多",
    descriptionEn: "Strawberry shaken with the cultured milk drink, sweet and tangy.",
    pricePence: 480,
    allergens: MILK,
  },
  {
    number: 9,
    categoryId: "specials",
    nameEn: "Matcha Red Bean Latte",
    nameZh: "抹茶紅豆鮮奶",
    descriptionEn: "Stone-ground matcha poured over fresh milk and sweet red beans.",
    pricePence: 540,
    allergens: MILK,
    has: ["red-bean"],
  },
  {
    number: 10,
    categoryId: "specials",
    nameEn: "Cheese Foam Jasmine",
    nameZh: "芝士奶蓋茉莉綠茶",
    descriptionEn: "Jasmine green tea under a salted cream cheese foam. Sip it through the foam.",
    pricePence: 520,
    allergens: MILK,
    has: ["cheese-foam"],
  },
  {
    number: 11,
    categoryId: "specials",
    nameEn: "Mango Pomelo Sago",
    nameZh: "楊枝甘露",
    descriptionEn: "Mango, pomelo and sago in coconut milk: the Hong Kong dessert, in a cup.",
    pricePence: 580,
    allergens: MILK,
  },
];

const ITEMS: MenuItem[] = DRINKS.map(({ has, ...drink }) => ({
  ...drink,
  id: `pearl-${drink.number}`,
  soldOut: false,
  kind: "item",
  includes: [],
  photo: `demo/drink-${drink.number}`,
  options: [SIZE, SUGAR, ICE, toppings(has)],
}));

/**
 * The logo is drawn (a cup of pearl milk tea in a party hat). Each drink's
 * photo is `demo/drink-<number>`, in menu order (DAN-104): a thumb on the
 * card and the large one on the item sheet.
 */
const PICTURES: Record<string, DemoPicture> = {
  "demo/logo": { thumb: "/_demo/pearl-party/logo.svg", large: "/_demo/pearl-party/logo.svg" },
  ...Object.fromEntries(DRINKS.map(({ number }) => [`demo/drink-${number}`, { thumb: `/_demo/pearl-party/drink-${number}-thumb.webp`, large: `/_demo/pearl-party/drink-${number}.webp` }])),
};

export const PEARL_PARTY: DemoShop = {
  slug: "pearl-party",
  shop: demoShopDetails({ name: "Pearl Party", nameZh: "珍珠派對", colour: PEARL_COLOUR, logo: "demo/logo" }),
  menu: { categories: CATEGORIES, items: ITEMS, addons: [] },
  groups: DEMO_GROUPS,
  pictures: PICTURES,
};
