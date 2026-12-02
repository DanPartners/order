import { brandTheme } from "../brand";
import { allergensGroup, type ConstraintGroup } from "../constraints";
import type { Allergen, Menu, Shop } from "../types";
import type { Words } from "../words";

/**
 * What every demo shop built into this site has in common (DAN-100,
 * DAN-104). A demo shop answers at its own address name, needs no cloud and
 * sends nothing anywhere. Each one is in the shapes the shop's customer API
 * answers with, so it can be seeded in the cloud as it is once demo shops
 * come from there (DAN-105).
 */

/** A picture the site serves itself, under `/_demo/` (a path no shop can have). */
export type DemoPicture = { thumb: string; large: string };

/** One demo shop: what `loadShop` answers with for its address name, and its pictures. */
export type DemoShop = {
  /** The address name it answers at: `order.dan.partners/<slug>`. */
  slug: string;
  shop: Shop;
  menu: Menu;
  words: Words;
  groups: ConstraintGroup[];
  /**
   * Its pictures, by the photo name its menu and logo use (`demo/...`).
   * Each shop has its own, as each real shop's photos are its own. An item
   * whose photo is not here simply has none.
   */
  pictures: Readonly<Record<string, DemoPicture>>;
};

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

/** The allergens are every shop's group, checked on every order. */
export const DEMO_GROUPS: ConstraintGroup[] = [allergensGroup(true)];

/**
 * A demo shop's details: a collection shop that takes card and pay at the
 * counter. It has no street and no phone, so nothing sends anyone anywhere;
 * no Stripe key, so its card step is its own and Stripe is never loaded; and
 * no emailed bills.
 */
export function demoShopDetails({ name, nameZh, colour, logo }: { name: string; nameZh: string; colour: string; logo: string }): Shop {
  return {
    name,
    nameZh,
    address: "",
    city: "",
    phone: "",
    theme: brandTheme({ colour, logo: null }),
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
    stripePublishableKey: null,
    stripeAccount: null,
    emailBills: false,
    brand: { colour, logo },
    boardPreset: "standard",
  };
}

/** The fourteen allergens in the order the shop lists them. */
const ALLERGEN_ORDER: Allergen[] = ["celery", "gluten", "crustaceans", "eggs", "fish", "lupin", "milk", "molluscs", "mustard", "nuts", "peanuts", "sesame", "soya", "sulphites"];

/** Allergens in the shop's order, each once. */
export function inOrder(...allergens: Allergen[]): Allergen[] {
  return ALLERGEN_ORDER.filter((allergen) => allergens.includes(allergen));
}
