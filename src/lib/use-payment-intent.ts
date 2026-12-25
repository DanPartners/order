"use client";

import type { Stripe } from "@stripe/stripe-js";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Intent } from "./payment-stand";
import { stripeFor } from "./stripe-once";
import { FORM_WAIT_MS, askForStripeScriptAgain } from "./stripe-wait";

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
 * An answer later than 8 seconds is still heard, where it is to the newest
 * question. Where a form stands it takes its place only for money with the bank
 * or taken, so that what is typed stays.
 *
 * A try to pay made on the page: `paying` says one has started, and that what
 * Stripe said before is forgotten, then that it is over. A question put or
 * answered while it is on its way is news only of money with the bank or taken. `unsure` says it met a
 * fault that is not the card's or the form's: `faulted` stands until the next
 * try, and Stripe is asked at once and every 10 seconds until it answers.
 *
 * `slow`: Stripe's script did not load, or 15 seconds are gone and it is not
 * there. Neither is an answer, so no form is drawn: the page says it did not
 * load, and `retry` asks for the script anew. The question is asked when it
 * comes.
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
  const [slow, setSlow] = useState(false);
  const scriptWait = useRef<ReturnType<typeof setTimeout>>(undefined);
  const awaitScript = useCallback(() => {
    clearTimeout(scriptWait.current);
    setSlow(false);
    scriptWait.current = setTimeout(() => setSlow(true), FORM_WAIT_MS);
  }, []);

  useEffect(() => {
    if (!publishableKey || !clientSecret) return;
    let gone = false;
    // The round of the question that is out, if one is.
    let asking: number | null = null;
    // Asked for while a question was out: another follows it, as that one may be older than what happened.
    let more = false;
    // How many questions have been put: a late answer is heard only for the newest.
    let newest = 0;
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
      clearTimeout(scriptWait.current);
      if (gone) return null;
      if (!stripe) return undefined;
      setSlow(false);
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
      const number = ++newest;
      // Put while a try was on its way, a question may answer with the payment as it was before that try ended.
      const during = trying.current;
      const intent = await question((answer) => {
        if (gone || number !== newest || mine !== round.current) return;
        const now = before();
        // A form that stands keeps what is typed in it.
        const formStands = now?.intent?.status !== "processing" && !(now?.faulted && !now.intent);
        if (!formStands || MONEY.includes(answer.status)) take(answer, during);
      });
      if (gone || mine !== round.current) return;
      asking = null;
      if (intent === undefined) {
        setSlow(true);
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
    // Waited for from here, where it is not there yet.
    if (!(window as { Stripe?: unknown }).Stripe) scriptWait.current = setTimeout(() => setSlow(true), FORM_WAIT_MS);
    void ask();
    return () => {
      gone = true;
      clearTimeout(next);
      clearTimeout(scriptWait.current);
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
  const retry = useCallback(() => {
    askForStripeScriptAgain();
    awaitScript();
    // Asked before any form: the loader asks for a script that failed once more (DAN-262).
    asker.current();
  }, [awaitScript]);
  return { answered: ours, slow: !ours && slow, intent: ours ? known.intent : null, faulted: ours && known.faulted, ask, paying, unsure, retry };
}
