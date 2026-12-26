"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { watchBackFromPay } from "./back-from-pay";
import { answersBack, orderedBasket, putOnBill, tryGiveUp } from "./give-up";
import type { CopyKey } from "./i18n";
import { forgetLatest, placedHere } from "./placed";
import type { Addon, PublicOrder } from "./types";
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
  lapsed,
  onBack,
  onShow,
  onTaken,
}: {
  placed: Placed | null;
  /** The shop has said that its time ran out. */
  lapsed: boolean;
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
  // As they are when the answer comes.
  const now = useRef(placed);
  const over = useRef(lapsed);
  useEffect(() => {
    now.current = placed;
    over.current = lapsed;
  });
  const running = useRef<string | null>(null);

  async function go() {
    const order = now.current;
    if (!order?.here || running.current === order.token) return;
    const { token, here } = order;
    running.current = token;
    setAsking(token);
    /** A try before this one was refused. */
    const again = said?.token === token;
    setSaid(null);
    /** The bill still shows this order: it was not closed meanwhile. */
    const still = () => now.current?.token === token;
    const stays = (key: CopyKey) => {
      running.current = null;
      setAsking(null);
      setSaid({ token, key });
    };

    const ending = await tryGiveUp(token);
    // An order that has run out of time is never paid: the shop stops the payment before it says so. So where a try was
    // refused already, a second refusal of one that has ended is no reason to keep its dishes (DAN-211, text 05).
    if (ending.kind === "back" || (ending.kind === "said" && again && over.current && still())) {
      forgetLatest(token);
      putOnBill(here.basket);
      // The order may be what took the last of a dish, and prices can have moved since the menu was read.
      await reloadShop();
      if (still()) onBack(() => setAsking(null));
      return;
    }
    if (ending.kind === "said") return stays(ending.why);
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

/**
 * "Pay another way" on an order's own page (DAN-211, text 05). The page has no
 * basket: once the shop has given the order up, its dishes are put back on the
 * bill from the order itself, and on the phone that placed it the rest too.
 * `live`: the order as the shop last said. `order`: the one to show. It does
 * not read as run out of time while the customer's own giving up is what ended
 * it, or may have been.
 */
export function useGiveUpOnPage({
  token,
  live,
  addons,
  onBack,
  onShow,
  onTaken,
}: {
  token: string;
  live: PublicOrder | null;
  /** The menu's, to tell the extras the customer ticked from the ones the shop adds. */
  addons: Addon[];
  /** The dishes are back: to the bill. */
  onBack: () => void;
  /** It is with the shop after all. */
  onShow: (order: PublicOrder) => void;
  /** It is paid, and the shop could not be read just now. */
  onTaken: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<CopyKey | null>(null);
  /** The order as it was when the link was pressed. */
  const [pressed, setPressed] = useState<PublicOrder | null>(null);
  const order = pressed && live?.status === "expired" ? pressed : live;
  // As it is when the answer comes.
  const latest = useRef(live);
  useEffect(() => {
    latest.current = live;
  });
  const running = useRef(false);
  const askedAgain = useRef(false);
  // Left meanwhile: the dishes still go back, and the customer stays where they went.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  async function go() {
    if (!order || running.current) return;
    running.current = true;
    setBusy(true);
    /** A try before this one was refused. */
    const again = said !== null;
    setSaid(null);
    setPressed(order);
    const ending = await tryGiveUp(token);
    // As on the bill: a second refusal of an order that has run out of time is no reason to keep its dishes.
    if (ending.kind === "back" || (ending.kind === "said" && again && latest.current?.status === "expired")) {
      forgetLatest(token);
      // Who ordered, where to and what was written go back only on the phone that placed it: anyone may have the link.
      if (placedHere(token)) answersBack(order, addons);
      putOnBill(orderedBasket(order, addons));
      // The order may be what took the last of a dish.
      await reloadShop();
      if (here.current) onBack();
      return;
    }
    running.current = false;
    setBusy(false);
    if (ending.kind === "said") return setSaid(ending.why);
    setPressed(null);
    if (ending.kind === "show") onShow(ending.order);
    else onTaken();
  }

  // Given up with the answer lost on the way, it then reads as run out of time: asked once more, as on the bill.
  const endedUnheard = live?.status === "expired" && said !== null && !busy;
  useEffect(() => {
    if (!endedUnheard || askedAgain.current) return;
    askedAgain.current = true;
    void go();
    // `go` is read as things are now; only the order ending is a reason to ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endedUnheard]);

  const forget = useCallback(() => {
    if (running.current) return;
    setSaid(null);
    setPressed(null);
  }, []);
  return { order, busy, said, go: () => void go(), forget };
}

/** The phone's Back while `on` (`watchBackFromPay`): the page stays on the last step, and `pressed` is told, as things are by then. */
export function useBackFromPay(on: boolean, pressed: () => void) {
  const told = useRef(pressed);
  useEffect(() => {
    told.current = pressed;
  });
  useEffect(() => (on ? watchBackFromPay(() => told.current()) : undefined), [on]);
}
