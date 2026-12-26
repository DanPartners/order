import { normalizeTheme } from "./theme";
import type { Menu, Shop, StoppedShop } from "./types";

/*
 * A shop that Dan has stopped answers its customers only with their order
 * (DAN-211, text 64). The order's page is drawn from a shop, so one is made of
 * what the order says: its name, number and address, taking no orders, with no
 * way to pay and nothing to email, and a menu with nothing on it.
 */
export function stoppedShop({ name, nameZh, phone, address, city }: StoppedShop): Shop {
  return {
    name,
    nameZh,
    phone,
    address,
    city,
    theme: normalizeTheme(null),
    brand: null,
    payments: { card: false, atShop: false },
    ordering: {
      acceptingOrders: false,
      table: false,
      collection: false,
      delivery: false,
      deliveryFeePence: null,
      deliveryMinimumPence: null,
      payInPerson: false,
      cashOnDelivery: false,
      card: false,
      bankTransfer: false,
    },
    stripePublishableKey: null,
    emailBills: false,
  };
}

export const stoppedMenu: Menu = { categories: [], items: [], addons: [], serving: null };
