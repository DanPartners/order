"use client";

import type { StripeExpressCheckoutElementClickEvent, StripeExpressCheckoutElementConfirmEvent, StripeExpressCheckoutElementReadyEvent, StripePaymentElementChangeEvent } from "@stripe/stripe-js";
import { useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import type { StripeForm } from "@/lib/stripe-form";
import { PaymentUse } from "./details-use";
import { useFormWait } from "@/lib/stripe-wait";
import { Button, Hint, Notice } from "./ui";

/** Asks something of a part of Stripe's, which throws once it has destroyed the part. Whether it was done. */
function quietly(ask: () => void): boolean {
  try {
    ask();
    return true;
  } catch {
    return false;
  }
}

/**
 * The ways to pay the shop accepts through Stripe, in Stripe's own form
 * (DAN-242): the phone's wallet first (DAN-101), then Card, Pay By Bank App,
 * Link and whatever else the shop has on in Stripe. It has no button of its
 * own: the bill's one button sends the order and takes the payment.
 */
export function StripeMethods({
  form,
  failed,
  onRetry,
  onReady,
  onTyped,
  onWhole,
  onWallets,
  onWallet,
  onWalletPaid,
}: {
  form: StripeForm | null;
  failed: boolean;
  onRetry: () => void;
  /** Whether Stripe's form is on the page and can be used. */
  onReady: (ready: boolean) => void;
  /** The customer has typed something in it. */
  onTyped: () => void;
  /** What is chosen or typed in it is all there: Stripe asks for nothing more. */
  onWhole: () => void;
  /** The phone's own wallet by its name, as its button is there, or null: it has none. */
  onWallets: (name: string | null) => void;
  /** A wallet's button was pressed: its sheet opens once this resolves the event. */
  onWallet: (event: StripeExpressCheckoutElementClickEvent) => void;
  /** The customer agreed in the wallet's sheet. */
  onWalletPaid: (event: StripeExpressCheckoutElementConfirmEvent) => void;
}) {
  const { t } = useI18n();
  const walletsAt = useRef<HTMLDivElement>(null);
  const methodsAt = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [broken, setBroken] = useState(false);
  // Waited for, from the moment this is on the page, for 15 seconds, its script and itself (DAN-262): said so then, and
  // shown if it comes after all.
  const wait = useFormWait(!ready);
  const [wallets, setWallets] = useState(false);
  // What the page asks now: Stripe's events are listened to once, and the page draws again meanwhile.
  const now = useRef({ onReady, onTyped, onWhole, onWallets, onWallet, onWalletPaid });
  useLayoutEffect(() => {
    now.current = { onReady, onTyped, onWhole, onWallets, onWallet, onWalletPaid };
  });

  // Put on the page, and taken off while it is still there. The checkout keeps it there from then on, out of sight on its
  // other steps: taken off, Stripe's form loses what was typed in it (DAN-211, text 44).
  useLayoutEffect(() => {
    if (!form || !walletsAt.current || !methodsAt.current) return;
    const { express, payment } = form;
    const readied = () => {
      setBroken(false);
      setReady(true);
      now.current.onReady(true);
    };
    const broke = () => {
      setBroken(true);
      setReady(false);
      now.current.onReady(false);
    };
    const typed = (event: StripePaymentElementChangeEvent) => {
      if (event.empty === false && event.value.type === "card") now.current.onTyped();
      if (event.complete) now.current.onWhole();
    };
    const walletsReady = ({ availablePaymentMethods: has }: StripeExpressCheckoutElementReadyEvent) => {
      setWallets(Boolean(has));
      now.current.onWallets(has?.applePay ? "Apple Pay" : has?.googlePay ? "Google Pay" : null);
    };
    // No wallet's buttons, then: the ways to pay under them still work, or say themselves that they did not load.
    const walletsBroke = () => {
      setWallets(false);
      now.current.onWallets(null);
    };
    const pressed = (event: StripeExpressCheckoutElementClickEvent) => now.current.onWallet(event);
    const agreed = (event: StripeExpressCheckoutElementConfirmEvent) => now.current.onWalletPaid(event);
    payment.on("ready", readied);
    payment.on("loaderror", broke);
    payment.on("change", typed);
    express.on("ready", walletsReady);
    express.on("loaderror", walletsBroke);
    express.on("click", pressed);
    express.on("confirm", agreed);
    // Stripe destroys a part that did not load, and mounting it again throws: that must never take the page with it.
    if (!quietly(() => express.mount(walletsAt.current!))) walletsBroke();
    if (!quietly(() => payment.mount(methodsAt.current!))) broke();
    const { current: told } = now;
    return () => {
      payment.off("ready", readied);
      payment.off("loaderror", broke);
      payment.off("change", typed);
      express.off("ready", walletsReady);
      express.off("loaderror", walletsBroke);
      express.off("click", pressed);
      express.off("confirm", agreed);
      quietly(() => express.unmount());
      quietly(() => payment.unmount());
      setReady(false);
      setBroken(false);
      told.onReady(false);
    };
  }, [form]);

  const unusable = failed || broken;
  return (
    <div className="mt-3" data-testid="stripe-methods" data-ready={ready || undefined}>
      {/* Hidden until Stripe says the phone has a wallet, so nothing jumps when it has none. */}
      <div ref={walletsAt} className={wallets ? "" : "pointer-events-none absolute h-0 overflow-hidden opacity-0"} data-testid="wallet-buttons" aria-hidden={!wallets || undefined} />
      {wallets ? <OrAnotherWay /> : null}
      <div ref={methodsAt} className={unusable ? "hidden" : undefined} />
      {unusable || wait.late ? (
        <FormFailed
          onRetry={() => {
            wait.again();
            onRetry();
          }}
        />
      ) : !ready ? (
        <Hint>{t("paymentLoading")}</Hint>
      ) : null}
      <PaymentUse by="stripe" className="pt-3" />
    </div>
  );
}

/** Stripe's form did not load, or has not come (DAN-262): said, with a way to ask for it again. */
export function FormFailed({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div className="space-y-2" data-testid="stripe-failed">
      <Notice tone="alert">{t("payFormFailed")}</Notice>
      <Button type="button" variant="line" onClick={onRetry}>
        {t("retry")}
      </Button>
    </div>
  );
}

/** Between the phone's wallet and Stripe's other ways to pay. */
export function OrAnotherWay() {
  const { t } = useI18n();
  return (
    <p className="my-3 flex items-center gap-3 type-hint text-ink-soft before:h-px before:flex-1 before:bg-rule after:h-px after:flex-1 after:bg-rule">{t("orPayAnother")}</p>
  );
}
