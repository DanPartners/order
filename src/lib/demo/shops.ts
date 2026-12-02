import type { ConstraintGroup } from "../constraints";
import type { Menu, Shop } from "../types";
import type { Words } from "../words";
import type { DemoShop } from "./common";
import { PEARL_PARTY } from "./pearl-party";
import { TAKOYAKI_PARTY } from "./takoyaki";

/**
 * The demo shops built into this site, by the address name each answers at
 * (DAN-100, DAN-104). At these names the site answers from the browser and
 * calls neither the cloud nor Stripe; every other name is a real shop.
 *
 * Adding one is adding its data here, until demo shops come from the cloud
 * as a shop type at real addresses, added from the admin app (DAN-105). A
 * Map, so a name like `constructor` is never taken for one.
 */
const DEMO_SHOPS: ReadonlyMap<string, DemoShop> = new Map([TAKOYAKI_PARTY, PEARL_PARTY].map((demo) => [demo.slug, demo]));

/** The address names of the demo shops, in the order they came. */
export const DEMO_SLUGS: readonly string[] = [...DEMO_SHOPS.keys()];

/** The demo shop at this address name, or null for a real shop's. */
export function demoShopAt(shop: string | null | undefined): DemoShop | null {
  return (shop && DEMO_SHOPS.get(shop)) || null;
}

/** A demo shop, its menu, its words and its groups, as `loadShop` gives them. Fresh copies, so nothing outside can change the demo. */
export function loadDemoShop(demo: DemoShop): { shop: Shop; menu: Menu; words: Words; groups: ConstraintGroup[] } {
  return structuredClone({ shop: demo.shop, menu: demo.menu, words: demo.words, groups: demo.groups });
}
