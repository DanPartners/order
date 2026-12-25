"use client";

import { useEffect, useRef, useState } from "react";
import { watchBackFromPay } from "./back-from-pay";
import { putOnBill, tryGiveUp } from "./give-up";
import type { CopyKey } from "./i18n";
import { forgetLatest } from "./placed";
import type { PublicOrder } from "./types";
import { reloadShop } from "./use-shop";
import type { Placed } from "@/components/bill-sheet";

/** The way back from an order that waits for its payment, as the checkout on the bill offers it. */
export type GiveUp = {
  /** It is being given up: nothing else is pressed meanwhile. */
  busy: boolean;
  /** Why the order was not given up, until another try to pay or to go back. */
  said: CopyKey | null;
  go: () => void;
  /** Another try to pay: what was said of going back is of the past. */
  forget: () => void;
};

/**
 * "Pay another way" (DAN-211, text 05): asks the shop to give the order up,
 * and only when it says it has, puts the dishes back and goes to the ways to
 * pay. It lives with the bill, which stays when the checkout is drawn again or
 * the bill is closed while the shop is being asked.
 */
export function useGiveUp({
  placed,
  onBack,
  onShow,
  onTaken,
}: {
  placed: Placed | null;
  /** The dishes are back: to the ways to pay. `done` once it is there. */
  onBack: (done: () => void) => void;
  /** It is with the shop after all: stamped, and its page opens. */
  onShow: (order: PublicOrder) => void;
  /** It is paid, and the shop could not be read just now: asked until it says so. */
  onTaken: (token: string) => void;
}): GiveUp {
  /** The order being given up, by its code. */
  const [asking, setAsking] = useState<string | null>(null);
  const [said, setSaid] = useState<{ token: string; key: CopyKey } | null>(null);
  // As it is when the answer comes.
  const now = useRef(placed);
  useEffect(() => {
    now.current = placed;
  });
  const running = useRef<string | null>(null);

  async function go() {
    const order = now.current;
    if (!order?.here || running.current === order.token) return;
    const { token, here } = order;
    running.current = token;
    setAsking(token);
    setSaid(null);
    /** The bill still shows this order: it was not closed meanwhile. */
    const still = () => now.current?.token === token;
    const stays = (key: CopyKey) => {
      running.current = null;
      setAsking(null);
      setSaid({ token, key });
    };

    const ending = await tryGiveUp(token);
    if (ending.kind === "said") return stays(ending.why);
    if (ending.kind === "back") {
      forgetLatest(token);
      putOnBill(here.basket);
      // The order may be what took the last of a dish, and prices can have moved since the menu was read.
      await reloadShop();
      if (still()) onBack(() => setAsking(null));
      return;
    }
    if (!still()) return;
    if (ending.kind === "show") onShow(ending.order);
    else onTaken(token);
  }

  return {
    busy: asking !== null && asking === placed?.token,
    said: said && said.token === placed?.token ? said.key : null,
    go: () => void go(),
    forget: () => setSaid(null),
  };
}

/** The phone's Back while `on` (`watchBackFromPay`): the page stays on the last step, and `pressed` is told, as things are by then. */
export function useBackFromPay(on: boolean, pressed: () => void) {
  const told = useRef(pressed);
  useEffect(() => {
    told.current = pressed;
  });
  useEffect(() => (on ? watchBackFromPay(() => told.current()) : undefined), [on]);
}
