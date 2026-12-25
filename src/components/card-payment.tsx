"use client";

import { loadStripe, type Stripe, type StripeElements } from "@stripe/stripe-js";
import { useEffect, useRef, useState } from "react";
import { stripeAppearance } from "@/lib/apply-theme";
import { closeParts, paymentMethods, stripeLocale, walletButtons } from "@/lib/stripe-form";
import { formatPence } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { withSum } from "@/lib/order-button";
import type { ThemeChoice } from "@/lib/theme";
import { States } from "@/stageshow/kit/motion/States";
import { Spinner } from "@/stageshow/kit/parts/Spinner";
import { PaymentUse } from "./details-use";
import { OrAnotherWay } from "./stripe-methods";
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
 */
export function CardPayment({
  publishableKey,
  stripeAccount,
  clientSecret,
  amountPence,
  theme,
  returnUrl,
  onPaid,
  formId,
  onState,
}: {
  publishableKey: string;
  stripeAccount?: string | null;
  clientSecret: string;
  /** What is paid, said on the form's own button. */
  amountPence: number;
  theme: ThemeChoice;
  returnUrl?: string;
  onPaid: () => void;
  formId?: string;
  onState?: (state: CardState) => void;
}) {
  const { t, locale } = useI18n();
  const mountRef = useRef<HTMLDivElement>(null);
  const expressRef = useRef<HTMLDivElement>(null);
  const stripeRef = useRef<{ stripe: Stripe; elements: StripeElements } | null>(null);
  const [ready, setReady] = useState(false);
  const [wallets, setWallets] = useState(false);
  const [paying, setPaying] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let destroy = () => {};
    const back = returnUrl ?? window.location.href;
    void loadStripe(publishableKey, stripeAccount ? { stripeAccount } : undefined).then((stripe) => {
      if (cancelled || !stripe || !mountRef.current || !expressRef.current) return;
      const elements = stripe.elements({ clientSecret, appearance: stripeAppearance(theme), locale: stripeLocale(locale) });
      const express = walletButtons(elements);
      express.on("ready", (event) => setWallets(Boolean(event.availablePaymentMethods)));
      express.on("confirm", (event) => {
        setFailed(null);
        void stripe.confirmPayment({ elements, redirect: "if_required", confirmParams: { return_url: back } }).then((result) => {
          if (result.error) {
            event.paymentFailed({ reason: "fail" });
            setFailed(result.error.message ?? t("paymentFailed"));
            return;
          }
          onPaid();
        });
      });
      express.mount(expressRef.current);
      const element = paymentMethods(elements);
      element.on("ready", () => setReady(true));
      element.mount(mountRef.current);
      stripeRef.current = { stripe, elements };
      // A new theme or language mounts a fresh form: the old one goes first.
      destroy = () => closeParts(express, element);
    });
    return () => {
      cancelled = true;
      destroy();
    };
    // `t` and `onPaid` are read when the payment confirms; a new one is no reason to mount the form again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publishableKey, stripeAccount, clientSecret, theme, locale, returnUrl]);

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
    setFailed(null);
    const result = await current.stripe.confirmPayment({
      elements: current.elements,
      redirect: "if_required",
      confirmParams: { return_url: returnUrl ?? window.location.href },
    });
    if (result.error) {
      setFailed(result.error.message ?? t("paymentFailed"));
      setPaying(false);
      return;
    }
    onPaid();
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
      <div ref={mountRef} />
      {!ready ? <Hint>{t("paymentLoading")}</Hint> : null}
      {failed ? <Notice tone="alert">{failed}</Notice> : null}
      <PaymentUse by="stripe" />
      {formId ? null : (
        <Button type="submit" variant="accent" className="bill-button w-full text-lg" disabled={!ready} aria-busy={paying || undefined} data-state={paying ? "busy" : "idle"} data-testid="pay-button">
          <States value={paying ? "busy" : "idle"} states={{ idle: withSum(t("payNowSum"), formatPence(amountPence)), busy: <Spinner size={22} /> }} />
        </Button>
      )}
    </form>
  );
}
