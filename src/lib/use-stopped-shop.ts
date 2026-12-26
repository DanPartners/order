"use client";

import { useEffect, useState } from "react";
import { isToken } from "./api";
import { followOrder } from "./follow";
import { noteShopPhone } from "./shop-phone";
import type { StoppedShop } from "./types";
import { reloadShop, useShop } from "./use-shop";

/**
 * A shop that Dan has stopped, as an order's own page learns of it (DAN-211,
 * text 64). `asking`: the shop was not found, and the order has not answered
 * yet. `unheard`: nor has it for ten seconds. Null: not a stopped shop.
 */
export type Stopped = StoppedShop | "asking" | "unheard" | null;

/**
 * Every page first asks for the shop and its menu, and a stopped shop is not
 * found. Its order's page asks for the order all the same, which says whether
 * Dan has stopped the shop. `heard`: what the page that follows the order says,
 * for a shop stopped while the page stands open.
 */
export function useStoppedShop(token: string): { stopped: Stopped; heard: (shop: StoppedShop | null) => void } {
  const state = useShop();
  const missing = state.status === "error" && state.code === "no_shop" && isToken(token);
  const [open, heard] = useState<StoppedShop | null>(null);
  const [found, setFound] = useState<Stopped>("asking");

  useEffect(() => {
    if (!missing) return;
    return followOrder(token, {
      onData: ({ order }) => {
        if (order.shopStopped) return setFound(order.shopStopped);
        // The shop is back, or is there after all: it is read again. What was on the page stays until it has been.
        void reloadShop().then(() => setFound((was) => (was === "asking" ? null : was)));
      },
      onRefused: () => setFound(null),
      onNoAnswer: (none) => {
        if (none) setFound((was) => (was === "asking" ? "unheard" : was));
      },
    });
  }, [missing, token]);

  const stopped = missing ? found : open;
  // No sentence tells the customer to call a shop with no number (DAN-273): the shop itself never loaded to say.
  const phone = stopped && typeof stopped === "object" ? stopped.phone : null;
  useEffect(() => {
    if (phone !== null) noteShopPhone(phone);
  }, [phone]);
  return { stopped, heard };
}
