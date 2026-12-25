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
 * `slow`: 15 seconds are gone and Stripe's script is not there, so neither is an
 * answer: the page says the form did not load, and `retry` asks for the script
 * anew. The question is asked when it comes.
 *
 * Stripe's script is imported as it is first needed: a demo's page and a Square
 * shop's never load it (DAN-110).
 */
export function usePaymentIntent({ publishableKey, stripeAccount, clientSecret }: Ways): { answered: boolean; slow: boolean; intent: Intent | null; ask: () => void; retry: () => void } {
  const [known, setKnown] = useState<{ secret: string; intent: Intent | null } | null>(null);
  const latest = useRef(known);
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
    let asking = false;
    // Asked for while a question was out: another follows it, as that one may be older than what happened.
    let more = false;
    let next: ReturnType<typeof setTimeout> | undefined;
    let limit: ReturnType<typeof setTimeout> | undefined;
    const away = () => document.visibilityState === "hidden";

    async function question(): Promise<Intent | null> {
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
      if (asking) {
        more = true;
        return;
      }
      asking = true;
      const intent = await question();
      asking = false;
      if (gone) return;
      const before = latest.current?.secret === clientSecret ? latest.current.intent : null;
      latest.current = { secret: clientSecret!, intent: intent ?? before };
      setKnown(latest.current);
      if (more) {
        more = false;
        void ask();
      } else if (latest.current.intent?.status === "processing" && !away()) {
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
      clearTimeout(limit);
      clearTimeout(scriptWait.current);
      document.removeEventListener("visibilitychange", seen);
      asker.current = () => undefined;
    };
  }, [publishableKey, stripeAccount, clientSecret]);

  const ours = known !== null && known.secret === clientSecret;
  const ask = useCallback(() => asker.current(), []);
  const retry = useCallback(() => {
    askForStripeScriptAgain();
    awaitScript();
  }, [awaitScript]);
  return { answered: ours, slow: !ours && slow, intent: ours ? known.intent : null, ask, retry };
}
