"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Intent } from "./payment-stand";
import { FORM_WAIT_MS, askForStripeScriptAgain } from "./stripe-wait";

/** While the bank is still working on a payment, Stripe is asked again this often. */
export const ASK_STRIPE_EVERY_MS = 10_000;
/** With Stripe's script there, a question it has not answered by now is taken as not answered (DAN-262). */
export const STRIPE_ANSWER_MS = 8_000;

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
 * A try to pay made on the page: `paying` says one has started, and that what
 * Stripe said before is forgotten, then that it is over. A question put or
 * answered while it is on its way is news only of money with the bank or taken. `unsure` says it met a
 * fault that is not the card's or the form's: `faulted` stands until the next
 * try, and Stripe is asked at once and every 10 seconds until it answers.
 *
 * `slow`: 15 seconds are gone and Stripe's script is not there, so neither is an
 * answer: the page says the form did not load, and `retry` asks for the script
 * anew. The question is asked when it comes.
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
    let next: ReturnType<typeof setTimeout> | undefined;
    const away = () => document.visibilityState === "hidden";

    async function question(): Promise<Intent | null> {
      let limit: ReturnType<typeof setTimeout> | undefined;
      try {
        const { loadStripe } = await import("@stripe/stripe-js");
        const stripe = await loadStripe(publishableKey!, stripeAccount ? { stripeAccount } : undefined);
        clearTimeout(scriptWait.current);
        if (!stripe || gone) return null;
        const late = new Promise<{ paymentIntent?: undefined }>((resolve) => {
          limit = setTimeout(() => resolve({}), STRIPE_ANSWER_MS);
        });
        const { paymentIntent } = await Promise.race([stripe.retrievePaymentIntent(clientSecret!), late]);
        return paymentIntent ?? null;
      } catch {
        return null;
      } finally {
        clearTimeout(limit);
        clearTimeout(scriptWait.current);
      }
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
      // Put while a try was on its way, a question may answer with the payment as it was before that try ended.
      const during = trying.current;
      const intent = await question();
      if (gone || mine !== round.current) return;
      asking = null;
      const before = latest.current?.secret === clientSecret ? latest.current : null;
      const news = !(during || trying.current) || ["processing", "succeeded", "requires_capture"].includes(intent?.status ?? "") ? intent : null;
      latest.current = { secret: clientSecret!, intent: news ?? before?.intent ?? null, faulted: before?.faulted ?? false };
      setKnown(latest.current);
      if (more) {
        more = false;
        void ask();
      } else if ((latest.current.intent?.status === "processing" || (latest.current.faulted && !latest.current.intent)) && !away()) {
        next = setTimeout(() => void ask(), ASK_STRIPE_EVERY_MS);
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
  }, [awaitScript]);
  return { answered: ours, slow: !ours && slow, intent: ours ? known.intent : null, faulted: ours && known.faulted, ask, paying, unsure, retry };
}
