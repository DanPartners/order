"use client";

import { useMemo } from "react";
import { ApiError } from "./api-error";
import { add, MAX_QTY, roomFor, type Basket, type BasketEntry, type Room, dishOf, named } from "./basket";
import { useLocal, writeLocal } from "./storage";
import { heldAfterClose } from "./ordering";
import { seatClosed, setSeat, useSeat, useTableClosed } from "./table";
import { isPromoRefusal } from "./promo";
import { addToTableCart, basketOf, sameGuest, sayCartProblem, setTableCartExtras, tapTableCartLine, useTableCart, type TableCart, addKey, dropCartProblem, type CartProblem } from "./table-cart";
import { reloadShop, useShop } from "./use-shop";

type Taken = Pick<BasketEntry, "number" | "itemId" | "options" | "addons">;

/**
 * The basket this visit orders from (DAN-136). At a table that takes orders,
 * the table's shared cart, which every phone there sees and changes; anywhere
 * else, the phone's own basket, for collection and delivery, which stays as
 * it was while the phone is at a table.
 */
export type OrderBasket = {
  basket: Basket;
  /** The table's cart, while ordering from it: its token and the cart as the shop last said (null until it has). */
  table: { token: string; cart: TableCart | null } | null;
  /** How many more of a dish taken this way the order takes (DAN-211, text 29). */
  room: (taken: Taken) => Room;
  /** Adds `qty` of a dish taken this way. */
  add: (taken: Taken, qty: number) => void;
  /** Adds to a line of the bill, or takes from it with a minus; a line at nothing goes. */
  change: (entry: BasketEntry, by: number) => void;
  /**
   * Sets the code or the ticked charges of the table's bill (DAN-211, text 83). Rejects only for a code the shop
   * refuses, to be said by its field; every other refusal is said as for a dish. Away from a table it does nothing.
   */
  setExtras: (change: { addons?: string[]; promoCode?: string }) => Promise<void>;
};

const NONE: Basket = [];

/** What a refused change means for the page around it, beyond saying so. */
function afterRefusal(code: string) {
  // A dish sold out, stopped being served at this time of day (DAN-166) or changed since the menu loaded: show the menu as it is now.
  if (["sold_out", "not_served", "unknown_item", "bad_item", "menu_changed", "bad_options", "bad_addon"].includes(code)) void reloadShop();
}

/** Nothing is added after a table closed under the phone, until the guest scans again or asks for collection (DAN-274). */
export function useOrderingHeld(): boolean {
  const closed = useTableClosed();
  const state = useShop();
  return state.status === "ready" && heldAfterClose(state.shop.ordering, closed);
}

export function useOrderBasket(): OrderBasket {
  const { basket: own } = useLocal();
  const held = useOrderingHeld();
  const seat = useSeat();
  const state = useShop();
  // Shared only where the shop takes orders from its tables: switched off, a phone at a table orders for collection, from its own basket.
  const tablesOn = state.status === "ready" && state.shop.ordering.table;
  const token = seat && tablesOn ? seat.token : null;
  const cart = useTableCart(token);
  const shared = useMemo(() => (cart ? basketOf(cart) : NONE), [cart]);

  // Held: the bill is put away, and the phone's own basket waits as it is for the guest to ask for collection.
  if (held) return { basket: NONE, table: null, room: (taken) => roomFor(NONE, taken), add: () => undefined, change: () => undefined, setExtras: async () => {} };

  if (!token || !seat) {
    return {
      basket: own,
      table: null,
      room: (taken) => roomFor(own, taken),
      // Kept with the dish's names, to say it by should the menu lose it (DAN-279).
      add: (taken, qty) => writeLocal({ basket: named(add(own, taken, qty), state.status === "ready" ? state.menu.items : []) }),
      change: (entry, by) => writeLocal({ basket: add(own, entry, by) }),
      setExtras: async () => {},
    };
  }

  const refused = (error: unknown, add?: CartProblem["add"], line?: boolean) => {
    const code = error instanceof ApiError ? error.code : "error";
    afterRefusal(code);
    // The table closed or has a new key: the phone is no longer at it. Its bill is out: it takes nothing new.
    if (code === "table_closed" || code === "table_code_old") seatClosed();
    if (code === "table_paying") setSeat({ ...seat, status: "paying" });
    sayCartProblem(code, add, line);
  };
  return {
    basket: shared,
    table: { token, cart },
    // At a table a dish joins this guest's own lines only.
    room: (taken) => roomFor(shared, taken, shared.filter((entry) => sameGuest(entry.by, cart?.you))),
    add: (taken, qty) => {
      const line = { number: taken.number, itemId: taken.itemId, options: [...taken.options], addons: [...taken.addons] };
      const key = addKey(line);
      const dish = state.status === "ready" ? dishOf(state.menu.items, taken) : undefined;
      // This dish's own note goes as it is tried again; another's stays its time.
      dropCartProblem(key);
      addToTableCart(token, line, qty).catch((error) => refused(error, dish && { key, number: dish.number, nameEn: dish.nameEn, nameZh: dish.nameZh ?? dish.nameEn }));
    },
    change: (entry, by) => {
      if (!entry.id) return;
      tapTableCartLine(token, entry.id, by, entry.qty, MAX_QTY).catch((error) => refused(error, undefined, true));
    },
    setExtras: (change) => {
      return setTableCartExtras(token, change).catch((error: unknown) => {
        const code = error instanceof ApiError ? error.code : "error";
        // A code in the call: too many tries are wrong codes, nearly always.
        if (change.promoCode && (isPromoRefusal(code) || code === "rate_limited")) throw error;
        refused(error);
      });
    },
  };
}
