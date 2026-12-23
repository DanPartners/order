"use client";

import { useEffect, useRef, useState } from "react";
import { ApiError, loadOrder, paySquareOrder } from "@/lib/api";
import { useI18n, type CopyKey } from "@/lib/i18n";
import { afterRefusal, loadSquare, poundsText, squareCardStyle, verificationFor, type SquareCard, type SquareToken, type SquareWallet } from "@/lib/square";
import type { ThemeChoice } from "@/lib/theme";
import type { PublicOrder } from "@/lib/types";
import { States } from "@/stageshow/kit/motion/States";
import { Spinner } from "@/stageshow/kit/parts/Spinner";
import type { CardState } from "./card-payment";
import { Button, Hint, Notice } from "./ui";

/** How often, and for how long, to ask how a payment went when its answer was lost. The cloud asks Square after a minute. */
const ASK_EVERY_MS = 4000;
const ASK_FOR_MS = 120_000;

/**
 * Square's own payment form, for a shop that takes cards on Square (DAN-98).
 * Card details go from here to Square; this site and the Dan cloud never see
 * them. Square gives back a token, the cloud charges it, and `onPaid` runs.
 *
 * The phone's own wallet comes first, as with Stripe (DAN-243): Apple Pay or
 * Google Pay where the phone has it. Apple Pay shows only on an address
 * registered with Square (the cloud's to do); until then, and on a phone
 * without a wallet, the card form is all there is.
 *
 * A payment whose answer never came may have gone through, so the customer
 * is told not to pay again, and the page asks until the order says.
 *
 * `formId` and `onState`: as `CardPayment`, for the bill's one Pay button.
 */
export function SquarePayment({
  applicationId,
  locationId,
  environment,
  theme,
  label,
  order,
  token,
  onPaid,
  formId,
  onState,
}: {
  applicationId: string;
  locationId: string;
  environment?: string | null;
  theme: ThemeChoice;
  /** Who is paid, on the phone's wallet sheet. */
  label: string;
  order: PublicOrder;
  token: string;
  onPaid: () => void;
  formId?: string;
  onState?: (state: CardState) => void;
}) {
  const { t } = useI18n();
  const cardMount = useRef<HTMLDivElement>(null);
  const googleMount = useRef<HTMLDivElement>(null);
  const card = useRef<SquareCard | null>(null);
  const [apple, setApple] = useState<SquareWallet | null>(null);
  const [google, setGoogle] = useState<SquareWallet | null>(null);
  const [ready, setReady] = useState(false);
  const [paying, setPaying] = useState(false);
  /** Since when the page has been asking how a payment went. */
  const [unsure, setUnsure] = useState(false);
  const [failed, setFailed] = useState<CopyKey | null>(null);
  const amount = poundsText(order.totalPence);

  useEffect(() => {
    let cancelled = false;
    const made: { destroy: () => Promise<unknown> }[] = [];
    /** Kept to be taken away with the page; already gone, it is taken away at once. */
    const keep = <T extends { destroy: () => Promise<unknown> }>(part: T): T | null => {
      if (cancelled) {
        void part.destroy().catch(() => undefined);
        return null;
      }
      made.push(part);
      return part;
    };
    void loadSquare(environment)
      .then(async (sdk) => {
        if (cancelled) return;
        const payments = sdk.payments(applicationId, locationId);
        // Each wallet says itself whether this phone has it, by failing when it has not.
        const request = () => payments.paymentRequest({ countryCode: "GB", currencyCode: "GBP", total: { amount, label } });
        const wallet = async <T extends SquareWallet>(start: () => Promise<T>, show: (wallet: T) => Promise<void> | void) => {
          try {
            const found = keep(await start());
            if (found) await show(found);
          } catch {
            // Not on this phone, or not for this shop: the card form is there.
          }
        };
        void wallet(() => payments.applePay(request()), setApple);
        void wallet(
          () => payments.googlePay(request()),
          async (found) => {
            if (!googleMount.current) return;
            await found.attach(googleMount.current, { buttonColor: "black", buttonSizeMode: "fill", buttonType: "short" });
            if (!cancelled) setGoogle(found);
          },
        );
        const form = keep(await payments.card({ style: squareCardStyle(theme) }));
        if (!form || !cardMount.current) return;
        await form.attach(cardMount.current);
        if (cancelled) return;
        card.current = form;
        setReady(true);
      })
      .catch(() => {
        if (!cancelled) setFailed("errCardForm");
      });
    return () => {
      cancelled = true;
      card.current = null;
      setApple(null);
      setGoogle(null);
      setReady(false);
      for (const part of made) void part.destroy().catch(() => undefined);
    };
  }, [applicationId, locationId, environment, theme, amount, label]);

  // The latest of each: the page around it may draw again, and that is no reason to tell it, or to ask, again.
  const told = useRef({ onPaid, onState });
  useEffect(() => {
    told.current = { onPaid, onState };
  }, [onPaid, onState]);
  useEffect(() => {
    told.current.onState?.({ ready, paying });
  }, [ready, paying]);

  // The answer was lost: the order itself says how it went.
  useEffect(() => {
    if (!unsure) return;
    const until = Date.now() + ASK_FOR_MS;
    const timer = window.setInterval(() => {
      loadOrder(token)
        .then((now) => {
          if (now.status !== "awaiting_payment") {
            setUnsure(false);
            told.current.onPaid();
          } else if (Date.now() > until) {
            // Square has been asked by now, and has no payment.
            setUnsure(false);
            setFailed("paymentFailed");
            setPaying(false);
          }
        })
        .catch(() => undefined);
    }, ASK_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [unsure, token]);

  /** `ask` starts in the tap itself: a phone opens its wallet only then. */
  async function pay(ask: () => Promise<SquareToken>) {
    if (paying) return;
    setPaying(true);
    setFailed(null);
    let source: string;
    try {
      const answer = await ask();
      if (answer.status !== "OK" || !answer.token) {
        // A wallet the customer closed is no failure.
        if (answer.status !== "Cancel") setFailed("paymentFailed");
        setPaying(false);
        return;
      }
      source = answer.token;
    } catch {
      setFailed("paymentFailed");
      setPaying(false);
      return;
    }
    try {
      await paySquareOrder(token, source);
      onPaid();
    } catch (error) {
      const next = afterRefusal(error instanceof ApiError ? error.code : "unreachable");
      if (next === "wait") {
        setUnsure(true);
        return;
      }
      setFailed(next === "off" ? "errCardUnavailable" : error instanceof ApiError && error.code === "rate_limited" ? "errPayLimited" : "paymentFailed");
      setPaying(false);
    }
  }

  const wallets = Boolean(apple || google);
  return (
    <form
      id={formId}
      className="space-y-stack"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const form = card.current;
        if (form) void pay(() => form.tokenize(verificationFor(order)));
      }}
      data-testid="square-payment"
    >
      {/* Hidden until the phone says it has a wallet, so nothing jumps when it has none. */}
      <div className={wallets ? "space-y-2" : "pointer-events-none absolute h-0 overflow-hidden opacity-0"} inert={!wallets || paying || undefined} data-testid="wallet-buttons" aria-hidden={!wallets || undefined}>
        {apple ? <button type="button" className="apple-pay-button" aria-label="Apple Pay" onClick={() => void pay(() => apple.tokenize())} data-testid="square-apple-pay" /> : null}
        <div ref={googleMount} className={google ? "h-[3.25rem]" : ""} onClick={() => (google ? void pay(() => google.tokenize()) : undefined)} data-testid="square-google-pay" />
      </div>
      {wallets ? (
        <p className="flex items-center gap-3 type-hint text-ink-soft before:h-px before:flex-1 before:bg-rule after:h-px after:flex-1 after:bg-rule">{t("orPayByCard")}</p>
      ) : null}
      <div ref={cardMount} inert={paying || undefined} data-testid="square-card" />
      {!ready && !failed ? <Hint>{t("paymentLoading")}</Hint> : null}
      {unsure ? (
        <p className="notice-strong" role="status" data-testid="payment-unsure">
          {t("paymentUnsure")}
        </p>
      ) : null}
      {failed ? <Notice tone="alert">{t(failed)}</Notice> : null}
      {formId ? null : (
        <Button type="submit" variant="accent" className="bill-button w-full text-lg" disabled={!ready} aria-busy={paying || undefined} data-state={paying ? "busy" : "idle"} data-testid="pay-button">
          <States value={paying ? "busy" : "idle"} states={{ idle: t("payNow"), busy: <Spinner size={22} /> }} />
        </Button>
      )}
    </form>
  );
}
