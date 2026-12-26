"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { knowsWaits, loadOrder } from "./api";
import { bankWord, doubted } from "./payment-stand";

/**
 * While the page leans on the shop's word about a payment, the shop is asked this often: a second more than the
 * order's follower, so that the two do not stay in step and the cloud's 5 seconds keep these questions out.
 */
export const ASK_SHOP_EVERY_MS = 11_000;

/**
 * The shop's word on whether the bank has a waiting payment (`paymentAtBank`,
 * DAN-262), as the order's page keeps it. `hear`: what an answer said, where
 * nothing said wipes nothing. `doubt`: the money may have moved since, so a
 * "no" heard until now is dropped.
 *
 * `fromFollower`: what the order's follower heard. It does not say when it
 * asked, so after a `doubt` its "no" is not taken: it may be older than the
 * try, and "Nothing was charged" is never said on such an answer. A "no" then
 * comes only from the page's own questions, which are timed.
 *
 * The order is followed, but with the live channel open nothing asks for it
 * again, and the cloud asks Stripe only when somebody asks. So while `asking`,
 * the page asks every 11 seconds and whenever it starts to lean on the word
 * (`atOnce`), and never while it is out of sight.
 */
export function useBankWord() {
  const [said, setSaid] = useState<boolean | null>(null);
  // Goes up with each thing heard or doubted: an answer to a question put before then is not taken.
  const turn = useRef(0);
  const tried = useRef(false);
  const hear = useCallback((word: boolean | null | undefined) => {
    if (typeof word !== "boolean") return;
    turn.current += 1;
    setSaid((was) => bankWord(was, word));
  }, []);
  const fromFollower = useCallback(
    (word: boolean | null | undefined) => {
      if (word === false && tried.current) return;
      hear(word);
    },
    [hear],
  );
  const doubt = useCallback(() => {
    tried.current = true;
    turn.current += 1;
    setSaid(doubted);
  }, []);
  return { said, hear, fromFollower, doubt, turn };
}

export function useAskShopAboutBank(token: string, { turn, hear }: ReturnType<typeof useBankWord>, asking: boolean, atOnce: boolean) {
  useEffect(() => {
    // A cloud from before the newer fields is not asked: it has no word to give.
    if (!asking || !knowsWaits()) return;
    let gone = false;
    const ask = () => {
      if (document.visibilityState === "hidden") return;
      const mine = turn.current;
      loadOrder(token).then(
        (order) => {
          if (!gone && turn.current === mine) hear(order.paymentAtBank);
        },
        // No answer changes nothing: asked again in 11 seconds.
        () => undefined,
      );
    };
    if (atOnce) ask();
    const every = setInterval(ask, ASK_SHOP_EVERY_MS);
    return () => {
      gone = true;
      clearInterval(every);
    };
  }, [token, turn, hear, asking, atOnce]);
}
