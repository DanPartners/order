"use client";

import { ScanFace, Wallet } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { sitePath } from "@/lib/site";
import { formatPence, primaryName } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { PublicOrder, Shop } from "@/lib/types";
import { prefersStill } from "@/lib/use-media";
import { useOver } from "@/lib/use-over";
import { States } from "@/stageshow/kit/motion/States";
import type { CardState } from "./card-payment";
import { Hint, Notice, TickIcon } from "./ui";

/**
 * Stripe's card form, loaded only when a card is to be paid: importing it
 * loads Stripe.js, which an order paid in person, and a demo shop, never
 * need (DAN-110).
 */
const CardPayment = lazy(() => import("./card-payment").then((module) => ({ default: module.CardPayment })));
const SquarePayment = lazy(() => import("./square-payment").then((module) => ({ default: module.SquarePayment })));

/**
 * Paying for a placed card order (DAN-101), on the bill or on the order's
 * own page: Stripe's form, or Square's for a shop that takes cards there
 * (DAN-98). Whether it went through is the shop's to say: `onPaid` lets the
 * page ask it until it does (`askUntilPaid`, DAN-259), and the order's live
 * channel may say so first. A demo shop's card order is paid before it is
 * sent, with the wallet's stand-in (`WalletSheet`), so it never comes here;
 * if one did, Stripe is still not loaded for it. On the bill the Pay button
 * is the bill's own (`formId`, `onState`: see `CardPayment`).
 */
export function PayStep({
  shop,
  order,
  token,
  onPaid,
  onPaying,
  onUnsure,
  formId,
  onState,
  formWait,
}: {
  shop: Shop;
  order: PublicOrder;
  token: string;
  onPaid?: () => void;
  /** A try to pay with Stripe's form has started, or is over (DAN-262). */
  onPaying?: (paying: boolean) => void;
  /** Stripe's form met a fault that is not the card's: how the payment stands is not known (DAN-262). */
  onUnsure?: () => void;
  formId?: string;
  onState?: (state: CardState) => void;
  /** The page's own clock for Stripe's form (DAN-262): see `CardPayment`. */
  formWait?: { late: boolean; again: () => void };
}) {
  const { t } = useI18n();
  if (!shop.demo && order.squarePayment && shop.squareApplicationId && shop.squareLocationId) {
    return (
      <Suspense fallback={<Hint className="text-center">{t("paymentLoading")}</Hint>}>
        <SquarePayment
          applicationId={shop.squareApplicationId}
          locationId={shop.squareLocationId}
          environment={shop.squareEnvironment}
          theme={shop.theme}
          label={shop.name}
          amountPence={order.totalPence}
          customer={order}
          place={() => Promise.resolve(token)}
          onPaid={() => onPaid?.()}
          formId={formId}
          onState={onState}
        />
      </Suspense>
    );
  }
  if (!shop.demo && shop.stripePublishableKey && order.clientSecret) {
    return (
      <Suspense fallback={<Hint className="text-center">{t("paymentLoading")}</Hint>}>
        <CardPayment
          publishableKey={shop.stripePublishableKey}
          stripeAccount={shop.stripeAccount}
          clientSecret={order.clientSecret}
          amountPence={order.totalPence}
          theme={shop.theme}
          // A payment that has to leave the page comes back to the order's own page, not to the bill.
          returnUrl={new URL(sitePath(`/order/${token}`), window.location.origin).href}
          onPaid={() => onPaid?.()}
          onPaying={onPaying}
          onUnsure={onUnsure}
          formId={formId}
          onState={onState}
          formWait={formWait}
        />
      </Suspense>
    );
  }
  return <Notice tone="alert">{t("errCardUnavailable")}</Notice>;
}

/**
 * A demo shop's stand-in for the phone's own wallet sheet (DAN-101, DAN-110),
 * as Apple Pay or Google Pay would show on a real shop: it carries no Apple
 * or Google name or mark, asks for no card details and charges nothing. It
 * opens when a demo's card order is about to be sent, and `onPaid` sends it.
 * It rises over everything, says who is paid, how much and with which card,
 * and is confirmed with a look (a face, a finger). In plain greys, as a
 * phone's own sheet is, so the shop's colours do not pretend to be the phone.
 *
 * Its three moments (the button, the look, done) hand over to each other in
 * one place, and it leaves the way it came, with its dim, before the bill
 * is told (DAN-114).
 */
export function WalletSheet({ shop, amountPence, onCancel, onPaid }: { shop: Shop; amountPence: number; onCancel: () => void; onPaid: () => void }) {
  const { t, locale } = useI18n();
  const [phase, setPhase] = useState<"ready" | "looking" | "done">("ready");
  // On its way out, and what to tell the bill once it has gone.
  const [leaving, setLeaving] = useState<"cancel" | "paid" | null>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  // The latest of each: the page around it may draw again while the sheet is looking, and the look is not started over.
  const told = useRef({ onCancel, onPaid });
  useEffect(() => {
    told.current = { onCancel, onPaid };
  }, [onCancel, onPaid]);
  const cancel = () => {
    if (phase === "ready") setLeaving("cancel");
  };

  useOver(sheet, true);
  useEffect(() => {
    confirm.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") setLeaving((now) => now ?? "cancel");
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  useEffect(() => {
    if (phase === "ready") return;
    const still = prefersStill();
    const timer = window.setTimeout(() => (phase === "looking" ? setPhase("done") : setLeaving("paid")), still ? 150 : phase === "looking" ? 1100 : 650);
    return () => window.clearTimeout(timer);
  }, [phase]);

  // Gone: the time its way out takes, then the bill is told.
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => (leaving === "paid" ? told.current.onPaid() : told.current.onCancel()), prefersStill() ? 0 : 280);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  const rows: [string, string, boolean][] = [
    [t("walletCard"), `${t("walletCardName")} •••• 4242`, false],
    [t("walletPayTo"), primaryName(shop.name, shop.nameZh, locale), false],
    [t("total"), formatPence(amountPence), true],
  ];
  const looked = (done: boolean) => (
    <span className="flex flex-col items-center gap-2 text-center">
      <span className={`grid size-16 place-items-center rounded-[1.25rem] border-[3px] ${done ? "border-ok bg-ok text-white" : "border-[#0a63d6] text-[#0a63d6]"}`} aria-hidden>
        {done ? <TickIcon className="size-8" /> : <ScanFace className="size-8" strokeWidth={2} />}
      </span>
      <span className="font-medium">{done ? t("walletDone") : t("walletLook")}</span>
    </span>
  );
  return createPortal(
    <div ref={sheet} className="fixed inset-0 z-[80]" role="dialog" aria-modal="true" aria-label={t("walletTitle")} data-leaving={leaving ? "" : undefined} inert={leaving ? true : undefined} data-testid="wallet-sheet">
      <div className="wallet-dim absolute inset-0 bg-black/45" onClick={cancel} />
      <div className="wallet-sheet absolute inset-x-0 bottom-0 mx-auto max-w-[30rem] rounded-t-[1.75rem] bg-[#f2f2f7] px-4 pt-4 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] text-[#1c1c1e] shadow-float sm:bottom-6 sm:rounded-[1.75rem]">
        <div className="flex items-center justify-between">
          <p className="flex items-center gap-2 text-lg font-semibold">
            <Wallet className="size-6" strokeWidth={2} aria-hidden />
            {t("walletTitle")}
            <span className="rounded-full bg-black px-2 py-0.5 text-xs font-semibold text-white">{t("demoTitle")}</span>
          </p>
          <button type="button" className="press min-h-control cursor-pointer rounded-full px-3 font-medium text-[#0a63d6] disabled:opacity-40" disabled={phase !== "ready"} onClick={cancel}>
            {t("cancelChoice")}
          </button>
        </div>
        <dl className="mt-3 divide-y divide-black/8 overflow-hidden rounded-2xl bg-white">
          {rows.map(([label, value, strong]) => (
            <div key={label} className="flex items-center justify-between gap-4 px-4 py-3">
              <dt className="text-[#6e6e73]">{label}</dt>
              <dd className={strong ? "text-xl font-semibold tabular-nums" : "text-right font-medium"}>{value}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-5 min-h-28" role="status">
          <States
            className="fill"
            value={phase}
            states={{
              ready: (
                <button
                  ref={confirm}
                  type="button"
                  className="press min-h-14 w-full cursor-pointer rounded-full bg-black text-lg font-semibold text-white"
                  disabled={phase !== "ready"}
                  onClick={() => setPhase("looking")}
                  data-testid={phase === "ready" ? "wallet-confirm" : undefined}
                >
                  {t("confirmBill")}
                </button>
              ),
              looking: looked(false),
              done: looked(true),
            }}
          />
        </div>
        <p className="mt-2 text-center text-xs text-[#6e6e73]">{t("walletDemoNote")}</p>
      </div>
    </div>,
    document.body,
  );
}
