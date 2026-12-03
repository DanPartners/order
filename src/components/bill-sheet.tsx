"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { loadOrder } from "@/lib/api";
import { count, lines, total } from "@/lib/basket";
import { followOrder } from "@/lib/follow";
import { LANDED } from "@/lib/fly";
import { formatPence, primaryName } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { sitePath } from "@/lib/site";
import { useLocal } from "@/lib/storage";
import type { Menu, PublicOrder, Shop } from "@/lib/types";
import { cameFrom, clearStep, goToStep, isStepName, replaceStep, useStepName } from "@/lib/use-checkout-step";
import { prefersStill } from "@/lib/use-media";
import { Roll } from "@/stageshow/kit/motion/Roll";
import { Checkout } from "./checkout";
import { PayStep } from "./pay";

/**
 * The paper bill (RK, 2 Dec 2026, DAN-101). The basket is a bill: on a phone
 * it peeks from the bottom of the menu with the count and the total, slides
 * up with a drag or opens with a tap, and the checkout happens on it, one
 * section at a time. On a wide screen it sits beside the menu, always up.
 *
 * When the order is placed the bill takes it: a card order is paid on it,
 * then a PAID stamp lands (SENT, for pay at the shop) and the bill slides up
 * and away, which means it has gone to the shop; the order's own page
 * follows. The bill is not a modal dialog, so Stripe's 3-D Secure window can
 * appear above it.
 */

/** Whether the bill is up: the address names a step of the checkout. */
export function useBillOpen(): boolean {
  return isStepName(useStepName());
}

type Placed = { token: string; order: PublicOrder };

export function BillSheet({ shop, menu, wide, startOpen = false }: { shop: Shop; menu: Menu; wide: boolean; startOpen?: boolean }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const { basket } = useLocal();
  const rows = lines(basket, menu.items, menu.addons);
  const items = count(rows);
  // Where the shop has add-ons the bill is the shop's to work out, at the checkout: no figure here that could be wrong.
  const sum = menu.addons.length === 0 ? total(rows) : null;
  const named = useStepName();
  const [placed, setPlaced] = useState<Placed | null>(null);
  const [stamp, setStamp] = useState<"paid" | "sent" | null>(null);
  const [gone, setGone] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLDivElement>(null);
  const has = rows.length > 0 || placed !== null;
  const state = gone ? "sent" : !has ? "away" : wide || isStepName(named) ? "open" : "peek";
  const opened = useRef(false);

  // `/checkout` opens the bill, at its first step unless the address names another.
  useEffect(() => {
    if (!startOpen || opened.current) return;
    opened.current = true;
    if (!isStepName(named)) replaceStep("order");
  }, [startOpen, named]);

  // Nothing left on a phone's bill and nothing placed: it goes down.
  useEffect(() => {
    if (!wide && !has && isStepName(named)) clearStep();
  }, [wide, has, named]);

  const openBill = () => goToStep("order");
  const closeBill = useCallback(() => {
    // A card payment left for later is paid from the order's own page; the menu leads back to it.
    setPlaced(null);
    if (cameFrom() === "") window.history.back();
    else clearStep();
  }, []);

  // Up on a phone: the menu under it stays where it is, and Escape closes it (the wallet's sheet takes its own Escape).
  useEffect(() => {
    if (wide || state !== "open") return;
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.querySelector('[data-testid="wallet-sheet"]')) closeBill();
    };
    window.addEventListener("keydown", key);
    const root = document.documentElement;
    const was = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", key);
      root.style.overflow = was;
    };
  }, [wide, state, closeBill]);

  const onPlaced = useCallback((next: Placed) => {
    setPlaced(next);
    // Paid in person, it is with the shop already: stamped SENT. So is a bank transfer: its bank details are on the
    // order's own page, and the shop marks it paid when the money arrives. A card order waits for its payment, on the bill;
    // a demo shop's was paid before it was sent (DAN-110), and is stamped PAID at once.
    if (next.order.payment.status === "paid") setStamp("paid");
    else if (next.order.status !== "awaiting_payment" || next.order.payment.method === "bank_transfer") setStamp("sent");
  }, []);

  // A card order on the bill: the order's live channel says when it is paid.
  useEffect(() => {
    if (!placed || placed.order.status !== "awaiting_payment") return;
    return followOrder(placed.token, {
      onData: ({ order }) => {
        if (order.status === "new" || order.status === "preparing" || order.status === "ready") setStamp("paid");
      },
    });
  }, [placed]);

  // Stamped: a moment to see it, then up and away, then the order's own page.
  useEffect(() => {
    if (!stamp || !placed) return;
    const still = prefersStill();
    const up = window.setTimeout(() => setGone(true), still ? 0 : 1000);
    const go = window.setTimeout(
      () => {
        clearStep();
        router.push(sitePath(`/order/${placed.token}`));
      },
      still ? 300 : 1750,
    );
    return () => {
      window.clearTimeout(up);
      window.clearTimeout(go);
    };
  }, [stamp, placed, router]);

  // What was just added, printed on the peeking bill for a moment.
  const [seen, setSeen] = useState(basket);
  const [ticker, setTicker] = useState<{ text: string; id: number } | null>(null);
  if (seen !== basket) {
    const before = new Map(lines(seen, menu.items, menu.addons).map((line) => [line.key, line.qty]));
    const grew = rows.find((line) => line.qty > (before.get(line.key) ?? 0));
    setSeen(basket);
    if (grew) setTicker({ text: `+ ${grew.qty - (before.get(grew.key) ?? 0)} × ${primaryName(grew.item.nameEn, grew.item.nameZh, locale)}`, id: (ticker?.id ?? 0) + 1 });
  }
  useEffect(() => {
    if (!ticker) return;
    const timer = window.setTimeout(() => setTicker(null), 1900);
    return () => window.clearTimeout(timer);
  }, [ticker]);

  // The bill gives a little when something lands on it.
  useEffect(() => {
    const element = handle.current;
    if (!element) return;
    const landed = () => {
      if (prefersStill()) return;
      element.animate([{ transform: "translateY(0)" }, { transform: "translateY(-6px)", offset: 0.35 }, { transform: "translateY(0)" }], { duration: 420, easing: "cubic-bezier(0.34, 1.56, 0.64, 1)" });
    };
    element.addEventListener(LANDED, landed);
    return () => element.removeEventListener(LANDED, landed);
  });

  // Drag the bill up to open it, down to close it; a tap opens it.
  const drag = useRef<{ startY: number; startT: number; from: number; moved: boolean } | null>(null);
  const dragged = useRef(false);
  const peekHeight = () => (handle.current?.offsetHeight ?? 88) + 6;
  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (wide || (state !== "open" && state !== "peek") || stamp) return;
    const height = sheet.current?.offsetHeight ?? 0;
    drag.current = { startY: event.clientY, startT: performance.now(), from: state === "open" ? 0 : height - peekHeight(), moved: false };
    dragged.current = false;
  };
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const now = drag.current;
    const element = sheet.current;
    if (!now || !element) return;
    const dy = event.clientY - now.startY;
    if (!now.moved && Math.abs(dy) < 6) return;
    // Held only once it is a drag: a tap must reach the button under the finger as a click.
    if (!now.moved) event.currentTarget.setPointerCapture(event.pointerId);
    now.moved = true;
    const y = Math.min(Math.max(now.from + dy, 0), element.offsetHeight - peekHeight());
    element.style.transition = "none";
    element.style.transform = `translateY(${y}px)`;
  };
  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const now = drag.current;
    const element = sheet.current;
    drag.current = null;
    if (!now || !element || !now.moved) return;
    dragged.current = true;
    const dy = event.clientY - now.startY;
    const speed = dy / Math.max(1, performance.now() - now.startT);
    const travel = element.offsetHeight - peekHeight();
    const wantOpen = speed < -0.35 ? true : speed > 0.35 ? false : now.from + dy < travel / 2;
    if (wantOpen && state !== "open") openBill();
    if (!wantOpen && state === "open") closeBill();
    // Let go once the bill knows where it is going, so it carries on from under the finger.
    window.requestAnimationFrame(() => {
      element.style.transition = "";
      element.style.transform = "";
    });
  };

  // Once placed, the basket is empty: the bill says what was placed.
  const billItems = placed ? placed.order.lines.reduce((sum, line) => sum + line.qty, 0) : items;
  const billSum = placed ? placed.order.totalPence : sum;
  const label = `${t("yourBill")} · ${billItems} ${t(billItems === 1 ? "item" : "items")}`;
  const summary = (
    <span className="flex w-full items-center justify-between gap-3">
      <span className="min-w-0">
        <span className="block font-display text-lg leading-tight">{label}</span>
        <span className="block h-5 overflow-hidden type-hint text-ink-soft">
          {ticker ? (
            <span key={ticker.id} className="ticker block truncate font-medium text-accent-ink">
              {ticker.text}
            </span>
          ) : wide ? null : (
            t("billPeekHint")
          )}
        </span>
      </span>
      {billSum !== null ? (
        <span className="shrink-0 font-display text-2xl tabular-nums" data-testid="basket-total">
          <Roll>{formatPence(billSum)}</Roll>
        </span>
      ) : null}
    </span>
  );
  const body = placed ? (
    <PayingView shop={shop} placed={placed} stamped={stamp !== null} />
  ) : (
    <Checkout shop={shop} menu={menu} bill={{ open: state === "open", scroller, onPlaced }} />
  );
  const stamped = stamp ? (
    <div className="bill-stamp" data-kind={stamp} data-testid="bill-stamp" role="status">
      {t(stamp === "paid" ? "stampPaid" : "stampSent")}
    </div>
  ) : null;

  if (wide) {
    return (
      <aside className="sticky top-20" aria-label={t("yourBill")}>
        <div className="bill-panel" data-state={gone ? "sent" : "open"} style={{ filter: "drop-shadow(0 12px 22px rgb(31 26 22 / 14%))" }} data-testid="bill" data-bill-state={gone ? "sent" : placed ? "paying" : "open"}>
          <div className="torn-both relative flex max-h-[calc(100dvh-6.5rem)] flex-col bg-slip text-slip-ink">
            <div ref={handle} className="px-5 pb-2" data-basket-target data-testid={items > 0 && !placed ? "basket-bar" : undefined}>
              {summary}
            </div>
            {body}
            {stamped}
          </div>
        </div>
      </aside>
    );
  }

  return (
    <>
      <div className="bill-dim fixed inset-0 z-30 bg-black/40" data-on={state === "open" || undefined} onClick={stamp ? undefined : closeBill} aria-hidden />
      <div
        ref={sheet}
        className="bill-sheet"
        data-state={state}
        data-bottom-bar={state === "peek" || undefined}
        inert={state === "away" || undefined}
        role={state === "open" ? "dialog" : undefined}
        aria-modal={state === "open" || undefined}
        aria-label={t("yourBill")}
        data-testid="bill"
        data-bill-state={gone ? "sent" : placed ? "paying" : state}
      >
        <div className="torn-top relative flex h-full flex-col bg-slip text-slip-ink">
          <div
            ref={handle}
            className="touch-none px-5 pb-2 select-none"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            data-basket-target
          >
            <span aria-hidden className="mx-auto mb-2 block h-1.5 w-11 rounded-full bg-slip-ink/20" />
            {state === "open" ? (
              <div className="flex items-center justify-between gap-3">
                <p className="font-display text-lg">{t("yourBill")}</p>
                {stamp ? null : (
                  <button type="button" aria-label={t("closeBill")} className="press grid size-10 cursor-pointer place-items-center rounded-full bg-paper-deep/60" onClick={closeBill} data-testid="bill-close">
                    <svg viewBox="0 0 16 16" className="size-4" aria-hidden fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round">
                      <path d="M4 6l4 4 4-4" />
                    </svg>
                  </button>
                )}
              </div>
            ) : (
              <button
                type="button"
                className="block w-full cursor-pointer text-left"
                aria-expanded={false}
                aria-label={billSum === null ? label : `${label}, ${formatPence(billSum)}`}
                onClick={() => {
                  // A drag that ended here is not a tap.
                  if (dragged.current) {
                    dragged.current = false;
                    return;
                  }
                  openBill();
                }}
                data-testid={has && !placed ? "basket-bar" : undefined}
              >
                {summary}
              </button>
            )}
          </div>
          {body}
          {stamped}
        </div>
      </div>
    </>
  );
}

/**
 * The bill once the order is placed: what it is for, the total, and for a
 * card order still to be paid the way to pay (Stripe's form). Paid, or sent
 * to be paid another way, the bill is stamped and sent up. A demo shop's card
 * order was paid before it was sent (DAN-110), so it has no way to pay here.
 */
function PayingView({ shop, placed, stamped }: { shop: Shop; placed: Placed; stamped: boolean }) {
  const { t, locale } = useI18n();
  const { order, token } = placed;
  const toPay = order.status === "awaiting_payment" && order.payment.method === "card";
  return (
    <div className="arrive min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-[calc(env(safe-area-inset-bottom)+1.25rem)]" data-testid="bill-paying">
      <div className="pt-2 text-center">
        <p className="font-display text-xl leading-tight">{primaryName(shop.name, shop.nameZh, locale)}</p>
        <p className="mt-0.5 type-label text-ink-soft">
          {t("billTitle")} · {t("awaitingNumber")}
        </p>
      </div>
      <ul className="mt-3 divide-y divide-dashed divide-slip-ink/20 border-y border-dashed border-slip-ink/25">
        {order.lines.map((line, at) => (
          <li key={at} className="flex items-start justify-between gap-3 py-2.5">
            <span className="min-w-0">
              <span className="font-display tabular-nums">{line.qty} ×</span> {primaryName(line.nameEn, line.nameZh, locale)}
              {line.options?.length ? <span className="block type-hint text-ink-soft">{line.options.map((option) => primaryName(option.nameEn, option.nameZh, locale)).join(" · ")}</span> : null}
            </span>
            <span className="shrink-0 font-display tabular-nums">{formatPence(line.totalPence ?? line.unitPricePence * line.qty)}</span>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex items-baseline justify-between">
        <span className="type-label text-ink-soft">{t("total")}</span>
        <span className="font-display text-4xl font-extrabold tracking-tight tabular-nums">{formatPence(order.totalPence)}</span>
      </div>
      {/* A bank transfer is stamped SENT at once and goes on to its own page, which says how to pay. So is an order paid at the shop. */}
      {toPay ? <p className="mt-1 mb-4 type-hint text-ink-soft">{t("payToSend")}</p> : <div className="mb-4" />}
      {/* Paid: the way to pay steps back, and the stamp has the bill. */}
      {/* Only a card order still to be paid has a way to pay here: a bank transfer's details are on the order's own page. */}
      {!toPay ? null : (
        <div className={`transition-opacity duration-300 ${stamped ? "pointer-events-none opacity-15" : ""}`} inert={stamped || undefined}>
          <PayStep shop={shop} order={order} token={token} onPaid={() => void loadOrder(token).catch(() => undefined)} />
        </div>
      )}
    </div>
  );
}
