"use client";

import type { Stripe } from "@stripe/stripe-js";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Intent } from "./payment-stand";
import { stripeFor } from "./stripe-once";

/** While the bank is still working on a payment, Stripe is asked again this often. */
export const ASK_STRIPE_EVERY_MS = 10_000;
/** With Stripe's script there, a question it has not answered by now lets the form be drawn (DAN-262). */
export const STRIPE_ANSWER_MS = 8_000;
/** What Stripe says of money that is with the bank, or taken: nothing may ask for it again. */
const MONEY = ["processing", "succeeded", "requires_capture"];

type Ways = { publishableKey: string | null; stripeAccount?: string | null; clientSecret: string | null };

/**
 * How an order's payment stands, asked of Stripe in the browser with the
 * order's own secret (DAN-262): once as the page opens, again when the
 * customer comes back to it, when `ask` says so, and every 10 seconds while
 * the bank is still working on it. Nothing is asked while the page is out of
 * sight, and nothing is kept on the phone.
 *
 * `answered`: the first question is over, one way or the other. `intent`: what
 * Stripe last said, or null where it has said nothing. A later question it does
 * not answer changes nothing, and neither does a shop that can no longer take a
 * card (no key to ask with).
 *
 * An answer later than 8 seconds is still heard, until a later question has
 * been answered. Where a form stands it takes its place only for money with the
 * bank or taken, so that what is typed stays. Money is news even where a try has
 * started since the question was put.
 *
 * A try to pay made on the page: `paying` says one has started, and that what
 * Stripe said before is forgotten, then that it is over. A question put or
 * answered while it is on its way is news only of money with the bank or taken. `unsure` says it met a
 * fault that is not the card's or the form's: `faulted` stands until the next
 * try, and Stripe is asked at once and every 10 seconds until it answers.
 *
 * `failed`: Stripe's script did not load. That is no answer, so no form is
 * drawn: the page says it did not load, and `retry` asks again, which asks for
 * the script anew. A script still on its way is waited for: the question is
 * asked when it comes. How long that is waited for is the page's to say.
 *
 * Stripe's script is imported as it is first needed: a demo's page and a Square
 * shop's never load it (DAN-110).
 */
export function usePaymentIntent({ publishableKey, stripeAccount, clientSecret }: Ways) {
  const [known, setKnown] = useState<{ secret: string; intent: Intent | null; faulted: boolean } | null>(null);
  const latest = useRef(known);
  // Goes up as a try starts or faults: an answer to a question from before then is not heard.
  const round = useRef(0);
  const trying = useRef(false);
  const asker = useRef<() => void>(() => undefined);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!publishableKey || !clientSecret) return;
    let gone = false;
    // The round of the question that is out, if one is.
    let asking: number | null = null;
    // Asked for while a question was out: another follows it, as that one may be older than what happened.
    let more = false;
    // How many questions have been put, and the latest of them that Stripe has answered: an older one's answer is old news.
    let put = 0;
    let heard = 0;
    let next: ReturnType<typeof setTimeout> | undefined;
    const away = () => document.visibilityState === "hidden";
    const before = () => (latest.current?.secret === clientSecret ? latest.current : null);

    /**
     * What Stripe answers: null where it does not in 8 seconds, or answers with an error. `late` hears what comes after
     * the 8 seconds. Undefined where its script did not load, which is no answer at all.
     */
    async function question(late: (intent: Intent) => void): Promise<Intent | null | undefined> {
      let stripe: Stripe | null = null;
      try {
        stripe = await stripeFor(publishableKey!, stripeAccount);
      } catch {
        // Its script did not load: asked for again by the next call.
      }
      if (gone) return null;
      if (!stripe) return undefined;
      setFailed(false);
      let limit: ReturnType<typeof setTimeout> | undefined;
      try {
        const answer = stripe.retrievePaymentIntent(clientSecret!).then(
          ({ paymentIntent }) => paymentIntent ?? null,
          () => null,
        );
        const first = await Promise.race([
          answer,
          new Promise<"late">((resolve) => {
            limit = setTimeout(() => resolve("late"), STRIPE_ANSWER_MS);
          }),
        ]);
        if (first !== "late") return first;
        void answer.then((intent) => intent && late(intent));
        return null;
      } catch {
        return null;
      } finally {
        clearTimeout(limit);
      }
    }

    /** What stands follows the answer, and Stripe is asked again while the bank has the money or a fault is not answered. */
    function take(intent: Intent | null, during: boolean) {
      const was = before();
      const news = !(during || trying.current) || MONEY.includes(intent?.status ?? "") ? intent : null;
      const now = { secret: clientSecret!, intent: news ?? was?.intent ?? null, faulted: was?.faulted ?? false };
      latest.current = now;
      setKnown(now);
      clearTimeout(next);
      if (!away() && (now.intent?.status === "processing" || (now.faulted && !now.intent))) next = setTimeout(() => void ask(), ASK_STRIPE_EVERY_MS);
    }

    async function ask() {
      clearTimeout(next);
      if (gone || away()) return;
      const mine = round.current;
      if (asking === mine) {
        more = true;
        return;
      }
      asking = mine;
      more = false;
      const number = ++put;
      // Put while a try was on its way, a question may answer with the payment as it was before that try ended.
      const during = trying.current;
      const intent = await question((answer) => {
        // A try or a fault since it was put (the round has moved on): only money is still news.
        if (gone || number < heard || (mine !== round.current && !MONEY.includes(answer.status))) return;
        heard = number;
        const now = before();
        // A form that stands keeps what is typed in it.
        const formStands = now?.intent?.status !== "processing" && !(now?.faulted && !now.intent);
        if (!formStands || MONEY.includes(answer.status)) take(answer, during);
      });
      if (gone) return;
      const stale = number < heard;
      if (intent) heard = Math.max(heard, number);
      if (mine !== round.current) {
        // Pay was pressed meanwhile. A card not filled in tries nothing, and nothing else is asked then (DAN-262).
        if (!stale && intent && MONEY.includes(intent.status)) take(intent, true);
        return;
      }
      asking = null;
      if (intent === undefined) {
        setFailed(true);
        return;
      }
      take(intent, during);
      if (more) {
        more = false;
        void ask();
      }
    }

    function seen() {
      if (away()) clearTimeout(next);
      else void ask();
    }

    asker.current = () => void ask();
    document.addEventListener("visibilitychange", seen);
    void ask();
    return () => {
      gone = true;
      clearTimeout(next);
      document.removeEventListener("visibilitychange", seen);
      asker.current = () => undefined;
    };
  }, [publishableKey, stripeAccount, clientSecret]);

  const ours = known !== null && known.secret === clientSecret;
  const ask = useCallback(() => asker.current(), []);
  /** A new try, or one that faulted: nothing Stripe said before it stands. */
  const forget = useCallback(
    (faulted: boolean) => {
      if (!clientSecret) return;
      round.current += 1;
      latest.current = { secret: clientSecret, intent: null, faulted };
      setKnown(latest.current);
    },
    [clientSecret],
  );
  const paying = useCallback(
    (on: boolean) => {
      trying.current = on;
      if (on) forget(false);
    },
    [forget],
  );
  const unsure = useCallback(() => {
    forget(true);
    asker.current();
  }, [forget]);
  // Asked before any form: the loader asks for a script that failed once more (DAN-262).
  const retry = useCallback(() => {
    setFailed(false);
    asker.current();
  }, []);
  return { answered: ours, failed: !ours && failed, intent: ours ? known.intent : null, faulted: ours && known.faulted, ask, paying, unsure, retry };
}
