"use client";

import { loadStripe, type Stripe, type StripeElements } from "@stripe/stripe-js";
import { useEffect, useRef, useState } from "react";
import { stripeAppearance } from "@/lib/apply-theme";
import { useI18n } from "@/lib/i18n";
import type { ThemeChoice } from "@/lib/theme";
import { States } from "@/stageshow/kit/motion/States";
import { Spinner } from "@/stageshow/kit/parts/Spinner";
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
  theme,
  returnUrl,
  onPaid,
  formId,
  onState,
}: {
  publishableKey: string;
  stripeAccount?: string | null;
  clientSecret: string;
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
      const elements = stripe.elements({ clientSecret, appearance: stripeAppearance(theme), locale: locale === "zh-Hant" ? "zh-HK" : "en-GB" });
      // The phone's wallet: Apple Pay or Google Pay only. Link, PayPal and the rest are not offered.
      const express = elements.create("expressCheckout", {
        paymentMethods: { applePay: "auto", googlePay: "auto", link: "never", paypal: "never", amazonPay: "never", klarna: "never" },
        buttonType: { applePay: "plain", googlePay: "plain" },
        buttonTheme: { applePay: "black", googlePay: "black" },
        buttonHeight: 52,
        layout: { maxColumns: 1, maxRows: 2, overflow: "never" },
      });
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
      const element = elements.create("payment", { layout: "tabs", wallets: { applePay: "never", googlePay: "never" } });
      element.on("ready", () => setReady(true));
      element.mount(mountRef.current);
      stripeRef.current = { stripe, elements };
      // A new theme or language mounts a fresh form: the old one goes first. Taken off the page (going back to a table's
      // bill, DAN-145), Stripe may have destroyed it already, and says so by throwing: nothing is left to do then.
      destroy = () => {
        for (const part of [express, element]) {
          try {
            part.destroy();
          } catch {
            // Already destroyed.
          }
        }
      };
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
      {wallets ? (
        <p className="flex items-center gap-3 type-hint text-ink-soft before:h-px before:flex-1 before:bg-rule after:h-px after:flex-1 after:bg-rule">{t("orPayByCard")}</p>
      ) : null}
      <div ref={mountRef} />
      {!ready ? <Hint>{t("paymentLoading")}</Hint> : null}
      {failed ? <Notice tone="alert">{failed}</Notice> : null}
      {formId ? null : (
        <Button type="submit" variant="accent" className="bill-button min-h-14 w-full text-lg" disabled={!ready} aria-busy={paying || undefined} data-state={paying ? "busy" : "idle"} data-testid="pay-button">
          <States value={paying ? "busy" : "idle"} states={{ idle: t("payNow"), busy: <Spinner size={22} /> }} />
        </Button>
      )}
    </form>
  );
}
