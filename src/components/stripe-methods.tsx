"use client";

import type { StripeExpressCheckoutElementClickEvent, StripeExpressCheckoutElementConfirmEvent, StripePaymentElementChangeEvent } from "@stripe/stripe-js";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import type { StripeForm } from "@/lib/stripe-form";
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
 *
 * Stripe's form is one choice among the ways to pay. `chosen`: the customer is
 * paying with it. When they choose another way it folds to its row of tabs,
 * and touching it (`onChoose`) takes it up again. With a single way to pay
 * Stripe has no tabs to fold to, so it stays open and steps back instead.
 */
export function StripeMethods({
  form,
  failed,
  onRetry,
  chosen,
  onChoose,
  onReady,
  onWallet,
  onWalletPaid,
}: {
  form: StripeForm | null;
  failed: boolean;
  onRetry: () => void;
  chosen: boolean;
  onChoose: () => void;
  /** Whether Stripe's form is on the page and can be used. */
  onReady: (ready: boolean) => void;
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
  const [wallets, setWallets] = useState(false);
  const [folded, setFolded] = useState(false);
  // What the page asks now: Stripe's events are listened to once, and the page draws again meanwhile.
  const now = useRef({ chosen, onChoose, onReady, onWallet, onWalletPaid });
  useLayoutEffect(() => {
    now.current = { chosen, onChoose, onReady, onWallet, onWalletPaid };
  });

  // Put on the page, and taken off while it is still there. The form itself is kept for the next time (going back to the order).
  useLayoutEffect(() => {
    if (!form || !walletsAt.current || !methodsAt.current) return;
    const { express, payment } = form;
    let wasFolded = false;
    const readied = () => {
      setBroken(false);
      setReady(true);
      now.current.onReady(true);
      if (!now.current.chosen) quietly(() => payment.collapse());
    };
    const changed = (event: StripePaymentElementChangeEvent) => {
      // Opened from its tabs, it is chosen. The form also says how it is when it first appears: that is nobody's choice.
      if (wasFolded && !event.collapsed) now.current.onChoose();
      wasFolded = event.collapsed;
      setFolded(event.collapsed);
    };
    const touched = () => now.current.onChoose();
    const broke = () => {
      setBroken(true);
      setReady(false);
      now.current.onReady(false);
    };
    const walletsReady = (event: { availablePaymentMethods?: unknown }) => setWallets(Boolean(event.availablePaymentMethods));
    // No wallet's buttons, then: the ways to pay under them still work, or say themselves that they did not load.
    const walletsBroke = () => setWallets(false);
    const pressed = (event: StripeExpressCheckoutElementClickEvent) => now.current.onWallet(event);
    const agreed = (event: StripeExpressCheckoutElementConfirmEvent) => now.current.onWalletPaid(event);
    payment.on("ready", readied);
    payment.on("change", changed);
    payment.on("focus", touched);
    payment.on("loaderror", broke);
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
      payment.off("change", changed);
      payment.off("focus", touched);
      payment.off("loaderror", broke);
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

  // Another way was chosen: Stripe's form gives the choice up.
  useEffect(() => {
    if (form && ready && !chosen) quietly(() => form.payment.collapse());
  }, [form, ready, chosen]);

  const unusable = failed || broken;
  return (
    <div className="mt-3" data-testid="stripe-methods" data-chosen={chosen || undefined} data-ready={ready || undefined}>
      {/* Hidden until Stripe says the phone has a wallet, so nothing jumps when it has none. */}
      <div ref={walletsAt} className={wallets ? "" : "pointer-events-none absolute h-0 overflow-hidden opacity-0"} data-testid="wallet-buttons" aria-hidden={!wallets || undefined} />
      {wallets ? <OrAnotherWay /> : null}
      <div ref={methodsAt} className={`transition-opacity duration-200 ${unusable ? "hidden" : !chosen && !folded ? "opacity-55" : ""}`} />
      {unusable ? (
        <div className="space-y-2" data-testid="stripe-failed">
          <Notice tone="alert">{t("payFormFailed")}</Notice>
          <Button type="button" variant="line" onClick={onRetry}>
            {t("retry")}
          </Button>
        </div>
      ) : !ready ? (
        <Hint>{t("paymentLoading")}</Hint>
      ) : null}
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
