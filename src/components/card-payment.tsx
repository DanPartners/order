"use client";

import type { Appearance, Stripe, StripeElements, StripeError } from "@stripe/stripe-js";
import { useEffect, useRef, useState } from "react";
import { stripeAppearance } from "@/lib/apply-theme";
import { closeParts, paymentMethods, stripeLocale, walletButtons } from "@/lib/stripe-form";
import { formatPence } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { withSum } from "@/lib/order-button";
import { stripeFor } from "@/lib/stripe-once";
import { useFormWait } from "@/lib/stripe-wait";
import type { ThemeChoice } from "@/lib/theme";
import { States } from "@/stageshow/kit/motion/States";
import { Spinner } from "@/stageshow/kit/parts/Spinner";
import { PaymentUse } from "./details-use";
import { FormFailed, OrAnotherWay } from "./stripe-methods";
import { Button, Hint, Notice } from "./ui";

/** How the card form stands, for a Pay button kept outside it: whether Stripe's form is ready, and whether a payment is going through. */
export type CardState = { ready: boolean; paying: boolean };

/**
 * Stripe's own payment form, in the shop's colours. Card details go from here
 * to Stripe; this site and the Dan cloud never see them. When Stripe says
 * the payment went through, `onPaid` runs so the page can ask the cloud to
 * check with Stripe, rather than wait for Stripe's notification.
 *
 * The phone's own wallet comes first (RK, 2 Dec 2026, DAN-101): Stripe's
 * Express Checkout shows Apple Pay or Google Pay where the phone has it, and
 * a tap opens the phone's own payment sheet. Stripe shows them only on a
 * domain registered for the shop's Stripe account (the cloud's to do); until
 * then, and on a phone without a wallet, the card form is all there is. The
 * card form keeps no wallet tabs of its own, so a wallet is offered once.
 *
 * With Stripe Connect the payment belongs to the shop's own Stripe account
 * (`stripeAccount`), opened through Dan's platform key. `returnUrl`: where a
 * payment that has to leave the page (a bank's check) comes back to.
 *
 * The Pay button is the form's own on the order's page. On the bill it is the
 * bill's one button, at its foot (DAN-114): the bill gives `formId` and
 * presses its button for this form, and `onState` tells it when the form is
 * ready and when a payment is going through.
 *
 * The form is made once and kept, so a card being typed stays (DAN-262): a new
 * language or new colours are given to the one that stands.
 */
export function CardPayment({
  publishableKey,
  stripeAccount,
  clientSecret,
  amountPence,
  theme,
  returnUrl,
  onPaid,
  onPaying,
  onUnsure,
  formId,
  onState,
  formWait,
}: {
  publishableKey: string;
  stripeAccount?: string | null;
  clientSecret: string;
  /** What is paid, said on the form's own button. */
  amountPence: number;
  theme: ThemeChoice;
  returnUrl?: string;
  onPaid: () => void;
  /** A try to pay has started (`true`), or is over. */
  onPaying?: (paying: boolean) => void;
  /**
   * A try met a fault that is not the card's or the form's: it may be with the bank, or made. With this the page says so
   * itself; without it (the bill) the form says what Stripe said.
   */
  onUnsure?: () => void;
  formId?: string;
  onState?: (state: CardState) => void;
  /** The page's own clock for this form, running since it began to wait for one. Without it (the bill) the form has its own. */
  formWait?: { late: boolean; again: () => void };
}) {
  const { t, locale } = useI18n();
  const mountRef = useRef<HTMLDivElement>(null);
  const expressRef = useRef<HTMLDivElement>(null);
  const stripeRef = useRef<{ stripe: Stripe; elements: StripeElements } | null>(null);
  const [ready, setReady] = useState(false);
  // Stripe's script or its form did not load, or neither said so and 15 seconds are gone (DAN-262).
  const [broken, setBroken] = useState(false);
  const own = useFormWait(!ready && !formWait);
  const wait = formWait ?? own;
  const [attempt, setAttempt] = useState(0);
  // Compared as text: the shop read again has the same colours in a new object.
  const look = JSON.stringify(stripeAppearance(theme));
  // What the page wants of the form now, and what the form was last given.
  const wanted = useRef({ locale, look });
  const given = useRef({ locale, look });
  const [wallets, setWallets] = useState(false);
  const [paying, setPaying] = useState(false);
  // Why a payment did not go through: Stripe's words, or null where it has none and the page's are said.
  const [failed, setFailed] = useState<{ words: string | null } | null>(null);
  const unsure = useRef(onUnsure);
  const trying = useRef(onPaying);
  useEffect(() => {
    unsure.current = onUnsure;
    trying.current = onPaying;
  }, [onUnsure, onPaying]);

  /** Confirms the payment: null where it went through, else Stripe's error, or "rejected" where the call itself failed. */
  const confirm = (stripe: Stripe, elements: StripeElements, back: string): Promise<StripeError | "rejected" | null> =>
    stripe.confirmPayment({ elements, redirect: "if_required", confirmParams: { return_url: back } }).then(
      (result) => result.error ?? null,
      () => "rejected" as const,
    );

  function started() {
    setFailed(null);
    trying.current?.(true);
  }

  /** A try is over. Where the page takes a fault of the line itself, Stripe's sentence for it is never shown (DAN-262). */
  function over(fault: StripeError | "rejected" | null) {
    trying.current?.(false);
    if (!fault) return onPaid();
    setPaying(false);
    const error = fault === "rejected" ? null : fault;
    if (error?.type !== "card_error" && error?.type !== "validation_error" && unsure.current) return unsure.current();
    setFailed({ words: error?.message ?? null });
  }

  useEffect(() => {
    let cancelled = false;
    let destroy = () => {};
    const back = returnUrl ?? window.location.href;
    const broke = () => {
      if (!cancelled) setBroken(true);
    };
    void stripeFor(publishableKey, stripeAccount).then((stripe) => {
      if (cancelled || !mountRef.current || !expressRef.current) return;
      if (!stripe) return broke();
      given.current = wanted.current;
      const elements = stripe.elements({ clientSecret, appearance: JSON.parse(given.current.look) as Appearance, locale: stripeLocale(given.current.locale) });
      const express = walletButtons(elements);
      express.on("ready", (event) => setWallets(Boolean(event.availablePaymentMethods)));
      express.on("confirm", (event) => {
        started();
        void confirm(stripe, elements, back).then((fault) => {
          if (fault) event.paymentFailed({ reason: "fail" });
          over(fault);
        });
      });
      express.mount(expressRef.current);
      const element = paymentMethods(elements);
      element.on("ready", () => {
        setBroken(false);
        setReady(true);
      });
      element.on("loaderror", () => {
        setReady(false);
        broke();
      });
      element.mount(mountRef.current);
      stripeRef.current = { stripe, elements };
      destroy = () => closeParts(express, element);
    }, broke);
    return () => {
      cancelled = true;
      destroy();
      stripeRef.current = null;
      setReady(false);
      setWallets(false);
      setBroken(false);
    };
    // `onPaid` is read when the payment confirms; a new one is no reason to mount the form again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publishableKey, stripeAccount, clientSecret, returnUrl, attempt]);

  useEffect(() => {
    wanted.current = { locale, look };
    const was = given.current;
    if (!stripeRef.current || (was.locale === locale && was.look === look)) return;
    stripeRef.current.elements.update({
      ...(was.locale !== locale ? { locale: stripeLocale(locale) } : {}),
      ...(was.look !== look ? { appearance: JSON.parse(look) as Appearance } : {}),
    });
    given.current = wanted.current;
  }, [locale, look]);

  // A script that failed is asked for again; one still on its way is waited for anew, and never asked for twice.
  function retry() {
    wait.again();
    setAttempt((n) => n + 1);
  }

  // The latest `onState`: the bill may draw again, and that is no reason to tell it again.
  const tell = useRef(onState);
  useEffect(() => {
    tell.current = onState;
  }, [onState]);
  useEffect(() => {
    tell.current?.({ ready, paying });
  }, [ready, paying]);

  async function pay() {
    const current = stripeRef.current;
    if (!current) return;
    setPaying(true);
    started();
    over(await confirm(current.stripe, current.elements, returnUrl ?? window.location.href));
  }

  return (
    <form
      id={formId}
      className="space-y-stack"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !paying) void pay();
      }}
      data-testid="card-payment"
    >
      {/* Hidden until Stripe says the phone has a wallet, so nothing jumps when it has none. */}
      <div ref={expressRef} className={wallets ? "" : "pointer-events-none absolute h-0 overflow-hidden opacity-0"} data-testid="wallet-buttons" aria-hidden={!wallets || undefined} />
      {wallets ? <OrAnotherWay /> : null}
      <div ref={mountRef} className={broken ? "hidden" : undefined} />
      {broken || (wait.late && !ready) ? <FormFailed onRetry={retry} /> : !ready ? <Hint>{t("paymentLoading")}</Hint> : null}
      {failed ? <Notice tone="alert">{failed.words ?? t("paymentFailed")}</Notice> : null}
      <PaymentUse by="stripe" />
      {formId ? null : (
        <Button type="submit" variant="accent" className="bill-button w-full text-lg" disabled={!ready} aria-busy={paying || undefined} data-state={paying ? "busy" : "idle"} data-testid="pay-button">
          <States value={paying ? "busy" : "idle"} states={{ idle: withSum(t("payNowSum"), formatPence(amountPence)), busy: <Spinner size={22} /> }} />
        </Button>
      )}
    </form>
  );
}
