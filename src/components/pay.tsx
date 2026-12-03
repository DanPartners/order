"use client";

import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { sitePath } from "@/lib/site";
import { formatPence, primaryName } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { PublicOrder, Shop } from "@/lib/types";
import { prefersStill } from "@/lib/use-media";
import { Hint, Notice, TickIcon } from "./ui";

/**
 * Stripe's card form, loaded only when a card is to be paid: importing it
 * loads Stripe.js, which an order paid in person, and a demo shop, never
 * need (DAN-110).
 */
const CardPayment = lazy(() => import("./card-payment").then((module) => ({ default: module.CardPayment })));

/**
 * Paying for a placed card order (DAN-101), on the bill or on the order's
 * own page: Stripe's form. Whether it went through comes back on the order's
 * live channel; `onPaid` lets the page ask the shop to check with Stripe at
 * once. A demo shop's card order is paid before it is sent, with the
 * wallet's stand-in (`WalletSheet`), so it never comes here; if one did,
 * Stripe is still not loaded for it.
 */
export function PayStep({ shop, order, token, onPaid }: { shop: Shop; order: PublicOrder; token: string; onPaid?: () => void }) {
  const { t } = useI18n();
  if (!shop.demo && shop.stripePublishableKey && order.clientSecret) {
    return (
      <Suspense fallback={<Hint className="text-center">{t("paymentLoading")}</Hint>}>
        <CardPayment
          publishableKey={shop.stripePublishableKey}
          stripeAccount={shop.stripeAccount}
          clientSecret={order.clientSecret}
          theme={shop.theme}
          // A payment that has to leave the page comes back to the order's own page, not to the bill.
          returnUrl={new URL(sitePath(`/order/${token}`), window.location.origin).href}
          onPaid={() => onPaid?.()}
        />
      </Suspense>
    );
  }
  return <Notice tone="alert">{t("errCardUnavailable")}</Notice>;
}

/** A wallet: two cards, one in front of the other. Not any company's mark. */
function WalletGlyph({ className = "size-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
      <rect x="3" y="7" width="18" height="12" rx="2.5" />
      <path d="M6 7V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1" />
      <path d="M15 13h3" strokeLinecap="round" />
    </svg>
  );
}

/**
 * A demo shop's stand-in for the phone's own wallet sheet (DAN-101, DAN-110),
 * as Apple Pay or Google Pay would show on a real shop: it carries no Apple
 * or Google name or mark, asks for no card details and charges nothing. It
 * opens when a demo's card order is about to be sent, and `onPaid` sends it.
 * It rises over everything, says who is paid, how much and with which card,
 * and is confirmed with a look (a face, a finger). In plain greys, as a
 * phone's own sheet is, so the shop's colours do not pretend to be the phone.
 */
export function WalletSheet({ shop, amountPence, onCancel, onPaid }: { shop: Shop; amountPence: number; onCancel: () => void; onPaid: () => void }) {
  const { t, locale } = useI18n();
  const [phase, setPhase] = useState<"ready" | "looking" | "done">("ready");
  const confirm = useRef<HTMLButtonElement>(null);
  // The latest `onPaid`: the page around it may draw again while the sheet is looking, and the look is not started over.
  const paid = useRef(onPaid);
  useEffect(() => {
    paid.current = onPaid;
  }, [onPaid]);

  useEffect(() => {
    confirm.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onCancel]);

  useEffect(() => {
    if (phase === "ready") return;
    const still = prefersStill();
    const timer = window.setTimeout(() => (phase === "looking" ? setPhase("done") : paid.current()), still ? 150 : phase === "looking" ? 1100 : 650);
    return () => window.clearTimeout(timer);
  }, [phase]);

  const rows: [string, string, boolean][] = [
    [t("walletCard"), `${t("walletCardName")} •••• 4242`, false],
    [t("walletPayTo"), primaryName(shop.name, shop.nameZh, locale), false],
    [t("total"), formatPence(amountPence), true],
  ];
  return createPortal(
    <div className="fixed inset-0 z-[80]" role="dialog" aria-modal="true" aria-label={t("walletTitle")} data-testid="wallet-sheet">
      <div className="wallet-dim absolute inset-0 bg-black/45" onClick={phase === "ready" ? onCancel : undefined} />
      <div className="wallet-sheet absolute inset-x-0 bottom-0 mx-auto max-w-[30rem] rounded-t-[1.75rem] bg-[#f2f2f7] px-4 pt-4 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] text-[#1c1c1e] shadow-float sm:bottom-6 sm:rounded-[1.75rem]">
        <div className="flex items-center justify-between">
          <p className="flex items-center gap-2 text-lg font-semibold">
            <WalletGlyph className="size-6" />
            {t("walletTitle")}
            <span className="rounded-full bg-black px-2 py-0.5 text-[0.65rem] font-bold tracking-wide text-white uppercase">{t("demoTitle")}</span>
          </p>
          <button type="button" className="press min-h-control cursor-pointer rounded-full px-3 font-medium text-[#0a63d6] disabled:opacity-40" disabled={phase !== "ready"} onClick={onCancel}>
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
        <div className="mt-5 grid min-h-28 place-items-center">
          {phase === "ready" ? (
            <button
              ref={confirm}
              type="button"
              className="press min-h-14 w-full cursor-pointer rounded-full bg-black text-lg font-semibold text-white"
              onClick={() => setPhase("looking")}
              data-testid="wallet-confirm"
            >
              {t("confirmBill")}
            </button>
          ) : (
            <p className="flex flex-col items-center gap-2 text-center" role="status">
              <span className={`grid size-16 place-items-center rounded-[1.25rem] border-[3px] ${phase === "done" ? "border-ok bg-ok text-white" : "face-scan border-[#0a63d6] text-[#0a63d6]"}`} aria-hidden>
                {phase === "done" ? (
                  <TickIcon className="size-8" />
                ) : (
                  <svg viewBox="0 0 24 24" className="size-8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                    <path d="M9 9.5v1M15 9.5v1M12 9.5v3.5h-1M9.5 16c1.5 1.2 3.5 1.2 5 0" />
                  </svg>
                )}
              </span>
              <span className="font-medium">{phase === "done" ? t("walletDone") : t("walletLook")}</span>
            </p>
          )}
        </div>
        <p className="mt-2 text-center text-xs text-[#6e6e73]">{t("walletDemoNote")}</p>
      </div>
    </div>,
    document.body,
  );
}
