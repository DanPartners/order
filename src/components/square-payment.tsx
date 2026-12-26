"use client";

import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { ApiError, loadOrder, paySquareOrder } from "@/lib/api";
import { formatPence } from "@/lib/format";
import { useI18n, type CopyKey } from "@/lib/i18n";
import { withSum } from "@/lib/order-button";
import { afterRefusal, loadSquare, poundsText, squareCardStyle, verificationFor, type SquareCard, type SquareToken, type SquareWallet } from "@/lib/square";
import type { ThemeChoice } from "@/lib/theme";
import type { PublicOrder } from "@/lib/types";
import { States } from "@/stageshow/kit/motion/States";
import { Spinner } from "@/stageshow/kit/parts/Spinner";
import type { CardState } from "./card-payment";
import { PaymentUse } from "./details-use";
import { Button, Hint, Notice } from "./ui";

/** How often, and for how long, to ask how a payment went when its answer was lost. The cloud asks Square after a minute. */
const ASK_EVERY_MS = 4000;
const ASK_FOR_MS = 120_000;

/** The page's own way to press Pay on Square's card form, where the button is not the form's (`payRef`). */
/** `pay` settles once Square's part is over: paid, refused, or stopped before the order was asked for. */
export type SquarePay = { pay: () => Promise<void> };

/**
 * Square's own payment form, for a shop that takes cards on Square (DAN-98).
 * Card details go from here to Square; this site and the Dan cloud never see
 * them. Square gives back a token, the cloud charges it, and `onPaid` runs.
 *
 * It pays for an order there is already (the order's own page), or for one
 * placed from the checkout as it is paid: `place` is asked for the order once
 * Square has the card, so a card not typed whole places nothing. `allowed` is
 * asked first, as a wallet's sheet has to open from the tap itself.
 *
 * The phone's own wallet comes first, as with Stripe (DAN-243): Apple Pay or
 * Google Pay where the phone has it. Apple Pay shows only on an address
 * registered with Square (the cloud's to do); until then, and on a phone
 * without a wallet, the card form is all there is.
 *
 * A payment whose answer never came may have gone through, so the customer
 * is told not to pay again, and the page asks until the order says.
 *
 * `formId` and `onState`: as `CardPayment`, for the bill's one Pay button. On
 * the checkout, which is a form already, it is no form of its own: `payRef`
 * is how the bill's button presses Pay, and `onFailed` has the bill say by
 * that button why a payment did not go through.
 */
export function SquarePayment({
  applicationId,
  locationId,
  environment,
  theme,
  label,
  amountPence,
  customer,
  allowed,
  place,
  onPaid,
  formId,
  payRef,
  onState,
  onTyped,
  onFailed,
  onGoing,
}: {
  applicationId: string;
  locationId: string;
  environment?: string | null;
  theme: ThemeChoice;
  /** Who is paid, on the phone's wallet sheet. */
  label: string;
  amountPence: number;
  /** Who is paying, as far as they have said: told to their bank. */
  customer: Pick<PublicOrder, "customerName" | "phone">;
  /** Whether it can be paid as things are. When not, the page says what is missing. */
  allowed?: () => boolean;
  /** The order to pay for, by its token. Null: there is none to pay, and the page has said why. */
  place: () => Promise<string | null>;
  onPaid: (token: string) => void;
  formId?: string;
  payRef?: Ref<SquarePay>;
  onState?: (state: CardState) => void;
  /** The customer has typed a card number, as far as Square knows whose card it is. */
  onTyped?: () => void;
  /** Why a payment did not go through, or null as another is tried. Without it, said here. */
  onFailed?: (why: CopyKey | null) => void;
  /** A payment has started, or is over: told also by a form that was taken off the page meanwhile, as on a turned tablet (DAN-211, text 05). */
  onGoing?: (going: boolean) => void;
}) {
  const { t } = useI18n();
  const cardMount = useRef<HTMLDivElement>(null);
  const googleMount = useRef<HTMLDivElement>(null);
  const unsureNote = useRef<HTMLParagraphElement>(null);
  const card = useRef<SquareCard | null>(null);
  const [apple, setApple] = useState<SquareWallet | null>(null);
  const [google, setGoogle] = useState<SquareWallet | null>(null);
  const [ready, setReady] = useState(false);
  const [paying, setPaying] = useState(false);
  /** The order whose payment's answer was lost: the page is asking how it went. */
  const [unsure, setUnsure] = useState<string | null>(null);
  const [failed, setFailed] = useState<CopyKey | null>(null);
  const [broken, setBroken] = useState(false);
  const amount = poundsText(amountPence);
  // The shop read again has the same colours in a new object, and is no reason to take away a card half typed.
  const look = JSON.stringify(squareCardStyle(theme));

  // The latest of each: the page around it may draw again, and that is no reason to tell it, or to ask, again.
  const told = useRef({ onPaid, onState, onTyped, onFailed });
  useEffect(() => {
    told.current = { onPaid, onState, onTyped, onFailed };
  });

  // The card form, which stays as it is while the amount changes: what is typed in it is kept.
  useEffect(() => {
    let cancelled = false;
    let made: SquareCard | null = null;
    void loadSquare(environment)
      .then(async (sdk) => {
        if (cancelled) return;
        const form = await sdk.payments(applicationId, locationId).card({ style: JSON.parse(look) as ReturnType<typeof squareCardStyle> });
        // Taken away while Square was making it.
        if (cancelled || !cardMount.current) return void form.destroy().catch(() => undefined);
        made = form;
        form.addEventListener?.("cardBrandChanged", () => told.current.onTyped?.());
        await form.attach(cardMount.current);
        if (cancelled) return;
        card.current = form;
        setReady(true);
      })
      .catch(() => {
        if (!cancelled) setBroken(true);
      });
    return () => {
      cancelled = true;
      card.current = null;
      setReady(false);
      void made?.destroy().catch(() => undefined);
    };
  }, [applicationId, locationId, environment, look]);

  // The phone's wallets, whose sheet names the amount: made again when it changes. Each says itself whether this phone has it, by failing when it has not.
  useEffect(() => {
    let cancelled = false;
    const made: SquareWallet[] = [];
    void loadSquare(environment)
      .then((sdk) => {
        if (cancelled) return;
        const payments = sdk.payments(applicationId, locationId);
        const request = () => payments.paymentRequest({ countryCode: "GB", currencyCode: "GBP", total: { amount, label } });
        const wallet = async <T extends SquareWallet>(start: () => Promise<T>, show: (wallet: T) => Promise<void> | void) => {
          try {
            const found = await start();
            if (cancelled) return void found.destroy().catch(() => undefined);
            made.push(found);
            await show(found);
          } catch {
            // Not on this phone, or not for this shop: the card form is there.
          }
        };
        void wallet(() => payments.applePay(request()), setApple);
        void wallet(
          () => payments.googlePay(request()),
          async (found) => {
            if (!googleMount.current) return;
            await found.attach(googleMount.current, { buttonColor: "black", buttonSizeMode: "fill", buttonType: "long" });
            if (!cancelled) setGoogle(found);
          },
        );
      })
      // Square's script did not load: the card form says so.
      .catch(() => undefined);
    return () => {
      cancelled = true;
      setApple(null);
      setGoogle(null);
      for (const part of made) void part.destroy().catch(() => undefined);
    };
  }, [applicationId, locationId, environment, amount, label]);

  useEffect(() => {
    told.current.onState?.({ ready, paying });
  }, [ready, paying]);
  // Taken off the page (another way to pay is chosen): nothing here is ready any more, and a card still being checked is not charged.
  const gone = useRef(false);
  useEffect(() => {
    const { current: last } = told;
    gone.current = false;
    return () => {
      gone.current = true;
      last.onState?.({ ready: false, paying: false });
    };
  }, []);
  function sayFailed(why: CopyKey | null) {
    if (told.current.onFailed) told.current.onFailed(why);
    else setFailed(why);
  }

  // The answer was lost: the order itself says how it went.
  useEffect(() => {
    if (!unsure) return;
    unsureNote.current?.scrollIntoView({ block: "nearest" });
    const until = Date.now() + ASK_FOR_MS;
    const timer = window.setInterval(() => {
      loadOrder(unsure)
        .then((now) => {
          if (now.status !== "awaiting_payment") {
            setUnsure(null);
            told.current.onPaid(unsure);
          } else if (Date.now() > until) {
            // Square has been asked by now, and has no payment.
            setUnsure(null);
            sayFailed("paymentFailed");
            setPaying(false);
          }
        })
        .catch(() => undefined);
    }, ASK_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [unsure]);

  /** `ask` starts in the tap itself: a phone opens its wallet only then. */
  async function pay(ask: () => Promise<SquareToken>) {
    if (paying || (allowed && !allowed())) return;
    setPaying(true);
    sayFailed(null);
    onGoing?.(true);
    try {
      await take(ask);
    } finally {
      onGoing?.(false);
    }
  }

  async function take(ask: () => Promise<SquareToken>) {
    let source: string;
    try {
      const answer = await ask();
      // The customer went back while their bank was asking: nothing is placed, and nothing charged.
      if (gone.current) return;
      if (answer.status !== "OK" || !answer.token) {
        // A wallet the customer closed is no failure.
        if (answer.status !== "Cancel") sayFailed("paymentFailed");
        setPaying(false);
        return;
      }
      source = answer.token;
    } catch {
      if (gone.current) return;
      sayFailed("paymentFailed");
      setPaying(false);
      return;
    }
    const order = await place();
    if (!order) return setPaying(false);
    try {
      await paySquareOrder(order, source);
      told.current.onPaid(order);
    } catch (error) {
      const next = afterRefusal(error instanceof ApiError ? error.code : "unreachable");
      if (next === "wait") {
        setUnsure(order);
        return;
      }
      sayFailed(next === "off" ? "errCardUnavailable" : error instanceof ApiError && error.code === "rate_limited" ? "errPayLimited" : "paymentFailed");
      setPaying(false);
    }
  }

  /** Pay: with the card typed in Square's form. */
  async function payByCard() {
    const form = card.current;
    if (form) await pay(() => form.tokenize(verificationFor({ ...customer, totalPence: amountPence })));
  }
  useImperativeHandle(payRef, () => ({ pay: payByCard }));

  const wallets = Boolean(apple || google);
  const parts = (
    <>
      {/* Hidden until the phone says it has a wallet, so nothing jumps when it has none. */}
      <div className={wallets ? "space-y-2" : "pointer-events-none absolute h-0 overflow-hidden opacity-0"} inert={!wallets || paying || undefined} data-testid="wallet-buttons" aria-hidden={!wallets || undefined}>
        {apple ? <button type="button" className="apple-pay-button" aria-label="Apple Pay" onClick={() => void pay(() => apple.tokenize())} data-testid="square-apple-pay" /> : null}
        <div ref={googleMount} className={google ? "h-[3.25rem]" : ""} onClick={() => (google ? void pay(() => google.tokenize()) : undefined)} data-testid="square-google-pay" />
      </div>
      {wallets ? (
        <p className="flex items-center gap-3 type-hint text-ink-soft before:h-px before:flex-1 before:bg-rule after:h-px after:flex-1 after:bg-rule">{t("orPayByCard")}</p>
      ) : null}
      <div ref={cardMount} inert={paying || undefined} data-testid="square-card" />
      {!ready && !broken ? <Hint>{t("paymentLoading")}</Hint> : null}
      {unsure ? (
        <p ref={unsureNote} className="notice-strong" role="status" data-testid="payment-unsure">
          {t("paymentUnsure")}
        </p>
      ) : null}
      {broken ? <Notice tone="alert">{t("errCardForm")}</Notice> : failed ? <Notice tone="alert">{t(failed)}</Notice> : null}
      <PaymentUse by="square" />
      {formId || payRef ? null : (
        <Button type="submit" variant="accent" className="bill-button w-full text-lg" disabled={!ready} aria-busy={paying || undefined} data-state={paying ? "busy" : "idle"} data-testid="pay-button">
          <States value={paying ? "busy" : "idle"} states={{ idle: withSum(t("payNowSum"), formatPence(amountPence)), busy: <Spinner size={22} /> }} />
        </Button>
      )}
    </>
  );
  if (payRef) {
    return (
      <div className="space-y-stack" data-testid="square-payment">
        {parts}
      </div>
    );
  }
  return (
    <form
      id={formId}
      className="space-y-stack"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void payByCard();
      }}
      data-testid="square-payment"
    >
      {parts}
    </form>
  );
}
