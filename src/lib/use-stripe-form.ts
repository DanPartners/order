"use client";

import type { Appearance } from "@stripe/stripe-js";
import { useEffect, useRef, useState } from "react";
import { stripeAppearance } from "./apply-theme";
import { useI18n } from "./i18n";
import type { StripeForm } from "./stripe-form";
import { FORM_WAIT_MS, askForStripeScriptAgain } from "./stripe-wait";
import type { Shop } from "./types";

/**
 * Stripe's form for the checkout, fetched before it is shown (DAN-242): from
 * the first time it is `wanted` (the bill is open, with something on it to
 * pay by card), Stripe.js is loaded and Stripe is asked which ways to pay the
 * shop accepts, so they are ready when the customer comes to pay. It is kept
 * from then on, and follows the total, the language and the shop's colours.
 * `amountPence`: nothing while the bill is being worked out again, and the
 * form keeps the amount it has.
 *
 * `failed`: it could not be loaded, or has not come after 15 seconds (DAN-262);
 * `retry` tries again. One that comes after all is given, and `failed` ends.
 */
export function useStripeForm({ shop, wanted, amountPence }: { shop: Shop; wanted: boolean; amountPence: number }): { form: StripeForm | null; failed: boolean; retry: () => void } {
  const { locale } = useI18n();
  const [asked, setAsked] = useState(false);
  if (wanted && !asked) setAsked(true);
  const [attempt, setAttempt] = useState(0);
  const [got, setGot] = useState<{ form: StripeForm | null } | null>(null);
  const [late, setLate] = useState(false);
  const { stripePublishableKey: publishableKey, stripeAccount, theme } = shop;
  const look = JSON.stringify(stripeAppearance(theme));
  // What the form was last given, so that Stripe is only told what is new to it.
  const given = useRef({ amountPence, locale, look });

  useEffect(() => {
    if (!asked || !publishableKey) return;
    let gone = false;
    let close = () => {};
    const wait = setTimeout(() => setLate(true), FORM_WAIT_MS);
    import("./stripe-form")
      .then(async ({ openStripeForm, closeParts }) => {
        const amount = amountPence || given.current.amountPence;
        given.current = { amountPence: amount, locale, look };
        const form = await openStripeForm({ publishableKey, stripeAccount, amountPence: amount, theme, locale });
        if (form) close = () => closeParts(form.express, form.payment);
        clearTimeout(wait);
        if (gone) close();
        else setGot({ form });
      })
      .catch(() => {
        clearTimeout(wait);
        if (!gone) setGot({ form: null });
      });
    return () => {
      gone = true;
      clearTimeout(wait);
      close();
      setGot(null);
      setLate(false);
    };
    // The total, the language and the colours are given to the form it has (below): none is a reason for another.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked, publishableKey, stripeAccount, attempt]);

  const form = got?.form ?? null;
  // What Stripe shows for the amount (a wallet's sheet), and which ways to pay take it, follow the bill.
  useEffect(() => {
    const was = given.current;
    if (!form || amountPence <= 0) return;
    const change = {
      ...(was.amountPence !== amountPence ? { amount: amountPence } : {}),
      ...(was.locale !== locale ? { locale: locale === "zh-Hant" ? ("zh-HK" as const) : ("en-GB" as const) } : {}),
      ...(was.look !== look ? { appearance: JSON.parse(look) as Appearance } : {}),
    };
    given.current = { amountPence, locale, look };
    if (Object.keys(change).length === 0) return;
    form.elements.update(change);
    form.wallets.update(change);
  }, [form, amountPence, locale, look]);

  function retry() {
    askForStripeScriptAgain();
    setAttempt((n) => n + 1);
  }

  return { form, failed: got ? got.form === null : late, retry };
}
