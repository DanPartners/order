"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { placeOrder, sentOrder } from "./api";
import { ApiError } from "./api-error";
import { cartKey, cartRefused, sendAnswered, sentByThisPage, unansweredCart, unansweredKey } from "./send-key";
import { sameGuest, type TableCart } from "./table-cart";
import type { PublicOrder } from "./types";

/** How long after the shop could not be reached it is asked again. */
const AGAIN = 4000;

/** No word from the shop: the order may be there or not. Anything else is its answer. */
export const noAnswer = (error: unknown) => !(error instanceof ApiError) || error.code === "unreachable" || error.code === "error";

/**
 * Nothing learnt of a table's cart sent before: no answer, or too many
 * requests from this address just now (DAN-260), where the shop has not looked
 * at the cart at all.
 */
export const notHeard = (error: unknown) => noAnswer(error) || (error instanceof ApiError && error.code === "rate_limited");

/**
 * Sends the table's cart again at the version this phone sent before, with its
 * key: the shop answers with the order it made of it, and refuses it where it
 * never arrived and the cart has moved on. It places nothing.
 */
export const askForCart = (token: string, version: number) =>
  placeOrder({
    customerName: "",
    phone: "",
    notes: "",
    lines: [],
    payWith: "at_shop",
    allergensConfirmed: true,
    table: null,
    tableToken: token,
    tableCart: { version, sendKey: cartKey(token, version) },
  });

/**
 * The table's cart this phone sent and never heard back about (DAN-257).
 *
 * When the line comes back, the table's own channel is often first: the cart
 * is empty, as it went to the shop, or it waits for this phone's payment.
 * There is nothing left on the bill to press Send for, and the guest would
 * not know that their order went through. So the page sends the same cart
 * again, once, with the same key, and the shop answers with the order it
 * placed (`onFound`). Asking places nothing: the cart is only asked about
 * once it has moved on from the version that was sent, and a cart sent at an
 * old version is refused.
 *
 * `idle`: nothing is being sent, and no order is on the bill. `billOpen`: a
 * payment still to be made is found only when the bill is up to pay it on.
 */
export function useLostSend({
  table,
  idle,
  billOpen,
  onFound,
}: {
  table: { token: string; cart: TableCart | null } | null;
  idle: boolean;
  billOpen: boolean;
  onFound: (placed: { token: string; order: PublicOrder }) => void;
}) {
  const token = table?.token ?? null;
  const cart = table?.cart ?? null;
  const version = cart?.version ?? null;
  const toPay = billOpen && Boolean(cart?.paying && sameGuest(cart.sending, cart.you));
  const [tries, setTries] = useState(0);
  const found = useEffectEvent(onFound);
  useEffect(() => {
    if (!idle || token === null || version === null) return;
    const sent = unansweredCart(token);
    if (sent === null || (version <= sent && !toPay)) return;
    let left = false;
    let timer: number | undefined;
    askForCart(token, sent).then(
      (placed) => {
        if (left) return;
        sendAnswered();
        found(placed);
      },
      (error: unknown) => {
        if (left) return;
        if (notHeard(error)) timer = window.setTimeout(() => setTries((n) => n + 1), AGAIN);
        // It never arrived, and someone has changed the cart since: it is on the bill as it is now, to send.
        else cartRefused();
      },
    );
    return () => {
      left = true;
      window.clearTimeout(timer);
    };
  }, [idle, token, version, toPay, tries]);
}

/**
 * This phone's own order that was sent and never heard back about (DAN-211,
 * text 76). The shop is asked whether it has it, with no press: when the
 * browser says it is online again, when the page is seen again, when the page
 * is loaded, and otherwise every few seconds until it answers. Asking places
 * nothing. `onFound` hears of an order the shop has; where it has none,
 * nothing is said.
 *
 * `idle`: nothing is being sent, no order is on the bill, and no question
 * about one is up.
 */
export function useSentOrder({ idle, onFound }: { idle: boolean; onFound: (placed: { token: string; order: PublicOrder }) => void }) {
  const found = useEffectEvent(onFound);
  useEffect(() => {
    if (!idle) return;
    let left = false;
    let asking = false;
    let timer: number | undefined;
    const later = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void ask(), AGAIN);
    };
    async function ask() {
      window.clearTimeout(timer);
      // One question at a time, and none while the page is out of sight: it is asked when the page is seen again.
      if (left || asking || document.visibilityState === "hidden") return;
      const key = unansweredKey();
      if (!key) return;
      asking = true;
      try {
        const there = await sentOrder(key);
        // Not an answer about an order that is no longer the one asked about: it was answered or sent again meanwhile.
        if (!left && there && unansweredKey() === key) found(there);
      } catch (error) {
        if (!left && notHeard(error)) later();
      } finally {
        asking = false;
      }
    }
    // Sent by this page: the line has a moment to come back. From before the page was loaded: asked now.
    if (sentByThisPage()) later();
    else void ask();
    const back = () => void ask();
    window.addEventListener("online", back);
    window.addEventListener("pageshow", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      left = true;
      window.clearTimeout(timer);
      window.removeEventListener("online", back);
      window.removeEventListener("pageshow", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [idle]);
}
