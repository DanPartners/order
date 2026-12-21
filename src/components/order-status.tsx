"use client";

import { Check, Copy, Landmark, Phone } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { isToken, loadOrder } from "@/lib/api";
import { bankCopyText, copyToClipboard, type BankField } from "@/lib/bank";
import { paidAtShop, toPayAtCounter } from "@/lib/bill";
import { followOrder } from "@/lib/follow";
import { formatPence, formatTime, orderLabel } from "@/lib/format";
import { errorKey, useI18n, type CopyKey } from "@/lib/i18n";
import type { LiveStatus } from "@/lib/live";
import { useSitePath } from "@/lib/use-site-path";
import type { OrderWait, PublicOrder, Shop } from "@/lib/types";
import { dropHanded, forgetLatest, handedOrder, isOver, noteLatest, PLACED_KEY } from "@/lib/placed";
import { ORDER_PAGE } from "@/lib/slip";
import { Collapse } from "@/stageshow/kit/motion/Collapse";
import { Roll } from "@/stageshow/kit/motion/Roll";
import { States } from "@/stageshow/kit/motion/States";
import { Bill } from "./bill";
import { DemoNote } from "./demo";
import { MyDetails } from "./my-details";
import { NotifyMe } from "./notify-me";
import { BACK } from "./page-transition";
import { PayStep } from "./pay";
import { ShopFrame } from "./shop-frame";
import { ArrowIcon, Hint, IconButton, Kicker, Notice, TickIcon } from "./ui";
import { Words } from "./words";

const STEPS: { status: PublicOrder["status"]; label: CopyKey }[] = [
  { status: "new", label: "stepReceived" },
  { status: "preparing", label: "stepPreparing" },
  { status: "ready", label: "stepReady" },
  { status: "completed", label: "stepCollected" },
];

/** An eat-in order is brought to the table, so its last two steps read differently. */
const TABLE_LABELS: Partial<Record<CopyKey, CopyKey>> = {
  stepReady: "stepOnItsWay",
  stepCollected: "stepServed",
  statusReady: "statusReadyTable",
  statusCompleted: "statusServed",
};

const STATUS_COPY: Record<PublicOrder["status"], CopyKey> = {
  awaiting_payment: "statusAwaiting",
  new: "statusNew",
  preparing: "statusPreparing",
  ready: "statusReady",
  completed: "statusCompleted",
  expired: "statusExpired",
  rejected: "statusRejected",
  cancelled: "statusCancelled",
};

/** The sentences an order on its way goes through: the status line holds room for the longest, so nothing under it shifts. */
const AHEAD: CopyKey[] = ["statusNew", "statusPreparing", "statusReady", "statusCompleted"];

/** A delivery is brought to the door, so its last steps read differently too. */
const DELIVERY_LABELS: Partial<Record<CopyKey, CopyKey>> = {
  stepReady: "stepOnItsWay",
  stepCollected: "stepDelivered",
  statusReady: "statusReadyDelivery",
  statusCompleted: "statusDelivered",
};

export function OrderStatusScreen() {
  return <ShopFrame>{(shop) => <OrderStatus shop={shop} />}</ShopFrame>;
}

/** The page marks itself, so the bill lifting off it knows it is there (`liftSlip`). */
const HERE = { [ORDER_PAGE]: "" };

/**
 * Follows one order live over the shop's WebSocket channel, a demo shop's
 * too (DAN-110). The first message is the order as it is now; each later one
 * is a change. Come to from the bill, it starts from the order the bill
 * handed over, so it is whole from its first frame (DAN-114).
 *
 * What comes and goes as the order moves on (the Ready banner, how to pay,
 * the wait, the demo's note) opens and closes its own space, so the page
 * never jumps; the words and the figures hand over in place.
 */
function OrderStatus({ shop }: { shop: Shop }) {
  const { t, locale } = useI18n();
  const path = useSitePath();
  const params = useParams<{ token: string }>();
  const token = String(params.token ?? "");
  const [order, setOrder] = useState<PublicOrder | null>(() => handedOrder(token));
  const [problem, setProblem] = useState<string | null>(isToken(token) ? null : "not_found");
  const [connection, setConnection] = useState<LiveStatus>("connecting");
  const lastStatus = useRef<PublicOrder["status"] | null>(null);
  // Whether it was still to pay at the counter: the phone buzzes once the shop marks it Paid (DAN-118).
  const wasToPay = useRef<boolean | null>(null);

  // The bill's copy of the order has been taken: a later visit starts from the shop's word alone.
  useEffect(() => dropHanded(), []);

  useEffect(() => {
    if (!isToken(token)) return;
    return followOrder(token, {
      onData: ({ order: next }) => {
        const was = lastStatus.current;
        lastStatus.current = next.status;
        const owed = wasToPay.current;
        wasToPay.current = next.payment.method === "at_shop" && next.payment.status === "due";
        const reached = next.status === "new" || next.status === "preparing";
        let mine = false;
        try {
          mine = window.sessionStorage.getItem(PLACED_KEY) === token;
        } catch {
          // Without tab storage there is no way to know it was placed here: no celebration.
        }
        // The menu leads back to an order still on its way, whoever's link this is (DAN-89).
        if (isOver(next.status)) forgetLatest(token);
        else noteLatest(token);
        // Ready while the page is open: a longer buzz, said in the tab's title too, for a phone in a pocket or another tab.
        if (next.status === "ready" && was !== null && was !== "ready") {
          navigator.vibrate?.([200, 100, 200]);
        }
        if (reached && ((was === null && mine) || was === "awaiting_payment")) {
          try {
            window.sessionStorage.removeItem(PLACED_KEY);
          } catch {
            // Nothing to clear.
          }
          // The moment the order goes through (DAN-66), for the person who just placed it: a short buzz where the phone has one.
          navigator.vibrate?.(30);
        } else if (owed && paidAtShop(next)) {
          // Paid at the counter while the page is open: the same buzz, and the page says it is paid.
          navigator.vibrate?.(30);
        }
        setOrder(next);
        setProblem(null);
      },
      onStatus: setConnection,
      onRefused: (code) => setProblem(code),
    });
  }, [token]);

  // While the order is ready the tab says so, with its number; the page's own title comes back after.
  const readyTitle = order?.status === "ready" ? `${t(order.fulfilment === "eat_in" ? "readyTableTitle" : "readyTitle")}${order.number != null ? ` · ${orderLabel(order.number)}` : ""}` : null;
  useEffect(() => {
    if (!readyTitle) return;
    const was = document.title;
    document.title = readyTitle;
    return () => {
      document.title = was;
    };
  }, [readyTitle]);

  if (problem) {
    return (
      <div className="arrive mx-auto max-w-read space-y-stack rounded-sheet border border-rule bg-card p-6 text-center" data-testid="order-problem" {...HERE}>
        <p className="type-sub">{t(errorKey(problem))}</p>
        <Link href={path("/")} prefetch={false} transitionTypes={BACK} className="press inline-flex min-h-12 items-center gap-2 rounded-full bg-accent px-6 font-display text-on-accent hover:bg-accent-deep">
          {t("orderAgain")}
          <ArrowIcon />
        </Link>
      </div>
    );
  }
  if (!order) {
    return (
      <div className="mx-auto max-w-read space-y-4" aria-busy="true" {...HERE}>
        <p className="sr-only" role="status">
          {t("checking")}
        </p>
        <div aria-hidden className="shimmer h-56 rounded-sheet" />
        <div aria-hidden className="shimmer h-40 rounded-sheet" />
      </div>
    );
  }

  const step = STEPS.findIndex((entry) => entry.status === order.status);
  const atTable = order.fulfilment === "eat_in";
  const delivering = order.fulfilment === "delivery";
  const say = (key: CopyKey) => t((atTable && TABLE_LABELS[key]) || (delivering && DELIVERY_LABELS[key]) || key);
  // Sent to pay at the counter, not yet marked Paid (DAN-118): what to do now, at the top.
  const counter = toPayAtCounter(order);
  // A demo's card order is paid when it is sent (DAN-110): it never waits here, and Stripe is never loaded for it.
  const paying = order.status === "awaiting_payment" && Boolean(order.clientSecret) && !shop.demo && Boolean(shop.stripePublishableKey);
  const ready = order.status === "ready";
  const over = order.status === "expired" || order.status === "completed" || order.status === "rejected" || order.status === "cancelled";
  const waiting = order.status === "new" || order.status === "preparing";
  const bank = order.status === "awaiting_payment" ? order.bankTransfer : null;
  const refund = order.status === "cancelled" && order.payment.method === "card" && order.payment.status === "paid";
  // Turned down, cancelled, or a transfer the shop never saw: the one thing left to do is ask the shop (RK, 21 Dec 2026).
  const callable = (order.status === "cancelled" || order.status === "rejected") && Boolean(shop.phone);
  return (
    <div className="mx-auto max-w-read pb-10" data-testid="order-status" data-status={order.status} data-payment={order.payment.status} {...HERE}>
      {/* Ready: the banner drops in from above and the page moves down under it; collected, its space closes again. */}
      <Collapse open={ready && !delivering} reveal="drop" className="grid-cols-1">
        {ready && !delivering ? (
          <div className="pb-4">
            <Ready number={order.number} atTable={atTable} />
          </div>
        ) : null}
      </Collapse>

      <Collapse open={paying} className="grid-cols-1">
        {paying ? (
          <div className="pb-4">
            <section className="space-y-4 rounded-sheet border border-rule bg-card p-5" aria-labelledby="pay-title">
              <div className="text-center">
                <p id="pay-title" className="type-label text-ink-soft">
                  {t("payNow")}
                </p>
                <p className="mt-1 font-display text-5xl font-extrabold tracking-tight tabular-nums">{formatPence(order.totalPence)}</p>
                <p className="mt-1 type-hint text-ink-soft">{t("payToSend")}</p>
                {order.payBy ? (
                  <Hint className="mt-0.5">
                    {t("payBy")} {formatTime(order.payBy, locale)}
                  </Hint>
                ) : null}
              </div>
              {/* Paying later, from the order's own page: the same as on the bill (DAN-101). */}
              {/* Ask the cloud to check with Stripe now; the live channel then brings the result. */}
              <PayStep shop={shop} order={order} token={token} onPaid={() => void loadOrder(token).then(setOrder).catch(() => undefined)} />
            </section>
          </div>
        ) : null}
      </Collapse>

      {/* Still to pay at the counter: what to do now. Marked paid by the shop, its space closes and the bill below says how it was paid. */}
      <Collapse open={counter} className="grid-cols-1">
        {counter ? (
          <div className="pb-4">
            <section className="rounded-sheet border border-rule bg-card p-5 text-center" aria-labelledby="counter-title" data-testid="pay-at-counter">
              <p id="counter-title" className="type-label text-ink-soft">
                {t("payAtCounter")}
              </p>
              <p className="mt-1 font-display text-5xl font-extrabold tracking-tight tabular-nums">{formatPence(order.totalPence)}</p>
              <p className="mt-2 type-sub" data-testid="counter-next">
                {t("counterNext")}
              </p>
              <Hint className="mt-1">{t("counterNextHint")}</Hint>
            </section>
          </div>
        ) : null}
      </Collapse>

      <section className="arrive rounded-sheet border border-rule bg-card p-5" aria-label={t("orderTitle")}>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <Kicker>{t("orderNumber")}</Kicker>
            {/* The number is the one big figure here. It is given when the order reaches the shop: at once, or once it is
                paid. Until then its place says so, and the number takes that place when it comes. */}
            <p className="mt-1 font-display font-extrabold tracking-tight tabular-nums">
              <States
                align="start"
                value={order.number != null ? "number" : "waiting"}
                states={{
                  waiting: (
                    <span className="text-2xl leading-tight text-ink-soft" data-testid={order.number == null ? "order-number" : undefined}>
                      {/* Unpaid, the number waits for the payment. An order never paid (expired, or a transfer not received) has none. */}
                      {t(order.status === "awaiting_payment" ? "awaitingNumber" : "noNumber")}
                    </span>
                  ),
                  // Its room is kept while it is awaited, so nothing under it moves when it comes.
                  number: (
                    <span className="text-6xl leading-none" data-testid={order.number != null ? "order-number" : undefined}>
                      {order.number != null ? orderLabel(order.number) : "#"}
                    </span>
                  ),
                }}
              />
            </p>
          </div>
          {/* Followed live while there is something to wait for; once the order is over the mark fades. */}
          <span
            className={`mt-1 inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold transition-[opacity,background-color,color] duration-300 ${connection === "live" ? "bg-ok/10 text-ok" : "bg-paper-deep text-ink-soft"} ${over ? "opacity-0" : ""}`}
            aria-hidden={over || undefined}
          >
            <span className={connection === "live" ? "live-dot" : "inline-block size-2 rounded-full bg-current opacity-60"} aria-hidden />
            <Roll variant="fade">{connection === "live" ? t("liveNow") : t("checking")}</Roll>
          </span>
        </div>
        <p className="mt-3 text-lg leading-snug">
          <Words value={counter && order.status === "new" ? "statusToPay" : order.status === "cancelled" && order.rejected ? "statusTurnedDown" : STATUS_COPY[order.status]} ahead={AHEAD} say={say} testId="order-message" />
        </p>
        <Collapse open={callable} className="grid-cols-1">
          {callable ? (
            <div className="pt-3">
              <a
                className="press flex min-h-12 w-full items-center justify-center gap-2 rounded-full border border-rule bg-card px-5 py-2 text-center font-display leading-tight text-ink hover:bg-card-tint"
                href={`tel:${shop.phone.replace(/\s/g, "")}`}
                data-testid="call-shop"
              >
                <Phone className="size-4 shrink-0" aria-hidden />
                {/* The number stays whole; on a narrow phone it takes the line under the words. */}
                <span>
                  {t("callShop")} <span className="whitespace-nowrap tabular-nums">{shop.phone}</span>
                </span>
              </a>
            </div>
          ) : null}
        </Collapse>
        {atTable && order.table ? (
          <p className="mt-1 type-tag text-accent-ink" data-testid="order-table">
            {t("eatInAt")} {order.table}
          </p>
        ) : null}
        {delivering ? (
          <div className="mt-1" data-testid="order-delivery">
            <p>
              {t("deliveringTo")} <span className="font-display">{order.address}</span>
            </p>
            {order.deliveryBy ? <Hint>{t(order.deliveryBy === "uber_direct" ? "deliveredByUber" : "deliveredByShop")}</Hint> : null}
          </div>
        ) : null}

        {/* About how long, where the shop's owner shows it (DAN-58): the minutes, or the queue alone
            while the shop has too few finished orders to tell; otherwise a picture of what is happening.
            Ready, there is nothing left to wait for and its space closes. */}
        <Collapse open={waiting} className="grid-cols-1">
          {waiting ? (
            <div className="pt-5">
              {order.wait?.readyBy ? (
                <WaitRing wait={{ ...order.wait, readyBy: order.wait.readyBy }} locale={locale} />
              ) : order.wait ? (
                <QueuePanel ahead={order.wait.ahead} />
              ) : (
                <StageArt status={order.status === "preparing" ? "preparing" : "new"} />
              )}
            </div>
          ) : null}
        </Collapse>

        {step >= 0 ? <Stations step={step} labels={STEPS.map((entry) => say(entry.label))} /> : null}
      </section>

      {/* Sent, and still on its way: the page asks whether to tell the phone when it is ready (DAN-187). */}
      <NotifyMe token={token} waiting={waiting} over={over} />

      <Collapse open={Boolean(shop.demo) && !over} className="grid-cols-1">
        {shop.demo && !over ? (
          <div className="pt-4">
            <DemoNote />
          </div>
        ) : null}
      </Collapse>

      <Collapse open={Boolean(bank)} className="grid-cols-1">
        {bank ? (
          <div className="pt-4">
            <BankTransfer details={bank} payBy={order.payBy} />
          </div>
        ) : null}
      </Collapse>

      <Collapse open={refund} className="grid-cols-1">
        {refund ? (
          <div className="pt-4">
            <Notice>
              <span data-testid="order-refund" data-refund={order.refund ?? "asked"}>
                {t(order.refund === "refunded" ? "refundRefunded" : order.refund === "failed" ? "refundFailed" : order.refund === "pending" ? "refundHeld" : "refundPending")}
              </span>
            </Notice>
          </div>
        ) : null}
      </Collapse>

      {delivering && order.status !== "cancelled" ? (
        <div className="mt-4 empty:hidden">
          <Courier courier={order.courier ?? null} />
        </div>
      ) : null}

      {/* Sent without a name or phone (DAN-165): added here, or changed, until the order is finished. */}
      {order.detailsOpen ? (
        <div className="mt-4">
          <MyDetails order={order} token={token} onSaved={setOrder} />
        </div>
      ) : null}

      <div className="mt-4">
        <Bill shop={shop} order={order} token={token} />
      </div>

      {/* A bank transfer, or a cash delivery from before DAN-118: how it is paid, said plainly beside the bill. Paid by card or at the shop, the bill says so; still to pay at the counter, the top does. */}
      {order.payment.method === "bank_transfer" || (order.payment.method === "at_shop" && order.payment.status === "due" && delivering) ? (
        <p className="mt-4 type-hint text-ink-soft" data-testid="order-payment">
          {order.payment.method === "at_shop" ? t("payOnDelivery") : order.payment.status === "paid" ? t("paidByBank") : t("statusAwaiting")}
        </p>
      ) : null}

      {/* On its way, a word on keeping the page; over, the way to order again takes its place. */}
      <Collapse open={!over} className="grid-cols-1">
        {!over ? (
          <div className="pt-4">
            <Notice>{t("keepLink")}</Notice>
          </div>
        ) : null}
      </Collapse>
      <Collapse open={over} className="grid-cols-1">
        {over ? (
          <div className="pt-4">
            <Link href={path("/")} prefetch={false} transitionTypes={BACK} className="press flex min-h-14 items-center justify-center gap-2 rounded-full bg-accent font-display text-lg text-on-accent hover:bg-accent-deep">
              {t("orderAgain")}
              <ArrowIcon />
            </Link>
          </div>
        ) : null}
      </Collapse>
    </div>
  );
}

/**
 * The order's stations (RK, 2 Dec 2026, DAN-101): its stages as stops on a
 * line that fills as the order moves along, as on the website's demo
 * (DAN-114). The stop it has reached is marked; the ones behind it are
 * ticked.
 */
function Stations({ step, labels }: { step: number; labels: string[] }) {
  const { t } = useI18n();
  const at = Math.max(0, step);
  return (
    <div className="mt-6" data-testid="order-stations" data-station={at}>
      <div className="relative mx-[12.5%] h-1.5 rounded-full bg-paper-deep" aria-hidden>
        <div className="rail-fill absolute inset-y-0 left-0 rounded-full bg-accent" style={{ width: `${(at / (labels.length - 1)) * 100}%` }} />
      </div>
      <ol className="-mt-[0.85rem] grid grid-cols-4" aria-label={t("stationsLabel")}>
        {labels.map((label, index) => (
          <li key={index} aria-current={index === at ? "step" : undefined} className="flex flex-col items-center gap-1.5 text-center">
            <span className={`relative grid size-6 place-items-center rounded-full border-2 transition-colors duration-500 ${index <= at ? "border-accent bg-accent text-on-accent" : "border-rule bg-card"}`}>
              <States value={index < at ? "done" : index === at ? "now" : "ahead"} states={{ ahead: null, now: <span className="live-dot size-2 text-on-accent" />, done: <TickIcon className="size-3.5" /> }} />
            </span>
            <span className={`text-[0.78rem] leading-tight transition-colors duration-300 ${index === at ? "font-semibold text-ink" : index < at ? "text-ink" : "text-ink-soft"}`}>{label}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/**
 * Ready (DAN-89): the one thing the customer needs, at the top, in the
 * shop's colour, as on the website's demo (DAN-114). A collection order is
 * shown at the counter by its number; an eat-in one is on its way to the
 * table. It holds still: the tab's title and the phone's buzz are what call
 * from a pocket.
 */
function Ready({ number, atTable }: { number: number | null; atTable: boolean }) {
  const { t } = useI18n();
  return (
    <section className="relative overflow-hidden rounded-sheet bg-accent px-5 py-5 text-on-accent" role="status" data-testid="order-ready">
      <span aria-hidden className="absolute -top-14 -right-10 size-44 rounded-full bg-white/15" />
      <span aria-hidden className="absolute -bottom-20 -left-10 size-48 rounded-full bg-black/10" />
      <div className="relative flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="font-display text-[1.875rem] leading-none font-extrabold tracking-tight">{t(atTable ? "readyTableTitle" : "readyTitle")}</p>
          <p className="mt-1.5 text-[0.9375rem] leading-snug opacity-95">{atTable ? t("readyTable") : t("readyCollect").replace("{number}", number != null ? orderLabel(number) : "")}</p>
        </div>
        {!atTable && number != null ? (
          <span className="grid shrink-0 place-items-center rounded-[1.25rem] bg-on-accent px-3.5 py-2.5 font-display text-[1.625rem] leading-none font-extrabold text-accent tabular-nums">{orderLabel(number)}</span>
        ) : null}
      </div>
    </section>
  );
}

/**
 * About how long until the order is ready (DAN-100): a ring that empties as
 * the time passes, with the minutes left inside it, said once and rolling as
 * they go down (DAN-114); beside it the time it should be ready by, and the
 * orders before it.
 */
function WaitRing({ wait, locale }: { wait: OrderWait & { readyBy: string }; locale: string }) {
  const { t } = useI18n();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const left = Math.max(0, Date.parse(wait.readyBy) - now);
  // The longest wait seen is the full ring: it empties from there.
  const [longest, setLongest] = useState(left);
  if (left > longest) setLongest(left);
  const gone = longest > 0 ? 1 - left / longest : 1;
  const minutes = Math.ceil(left / 60_000);
  const round = 2 * Math.PI * 52;
  const ahead = wait.ahead ?? 0;
  return (
    <div className="flex items-center gap-5 rounded-card bg-accent-wash p-4" data-testid="order-wait">
      <p className="sr-only">
        {t("waitLabel")} {minutes} {t("waitMinutesUnit")}
      </p>
      <div className="relative size-28 shrink-0" aria-hidden>
        <svg viewBox="0 0 120 120" className="size-full -rotate-90">
          <circle cx="60" cy="60" r="52" fill="none" stroke="currentColor" strokeWidth="10" className="text-paper-deep" />
          <circle
            cx="60"
            cy="60"
            r="52"
            fill="none"
            stroke="currentColor"
            strokeWidth="10"
            strokeLinecap="round"
            className="wait-ring text-accent"
            strokeDasharray={round}
            strokeDashoffset={round * gone}
          />
        </svg>
        <span className="absolute inset-0 grid place-items-center text-center">
          <span>
            <span className="block font-display text-4xl leading-none font-extrabold tabular-nums" data-testid="wait-minutes">
              <Roll>{String(minutes)}</Roll>
            </span>
            <span className="block text-xs font-semibold tracking-wide text-ink-soft uppercase">{t("waitMinutesUnit")}</span>
          </span>
        </span>
      </div>
      <div className="min-w-0">
        <p className="font-display text-xl leading-tight">
          <States
            className="words"
            align="start"
            value={minutes > 0 ? "around" : "almost"}
            states={{ around: <Figured words={t("readyAround")} mark="{time}" figure={formatTime(wait.readyBy, locale)} />, almost: t("almostReady") }}
          />
        </p>
        <Collapse open={ahead > 0} className="grid-cols-1">
          {ahead > 0 ? (
            <p className="pt-1 type-hint font-medium text-accent-ink">
              <Ahead count={ahead} />
            </p>
          ) : null}
        </Collapse>
      </div>
    </div>
  );
}

/**
 * A sentence with one figure in it: a count, a time. The words wrap as any
 * sentence does, so on a narrow phone they take a second line and never run
 * out of their card (RK, 21 Dec 2026). Only the figure, a few characters that
 * never need to wrap, changes on itself.
 */
function Figured({ words, mark, figure }: { words: string; mark: string; figure: string }) {
  const at = words.indexOf(mark);
  if (at < 0) return <>{words}</>;
  return (
    <>
      {words.slice(0, at)}
      <Roll variant="fade">{figure}</Roll>
      {words.slice(at + mark.length)}
    </>
  );
}

/**
 * How many orders are before this one, as a sentence. Its forms (several, one
 * and, in the queue, none) are stacked in one place and hand over to each
 * other; the box holds the tallest, so nothing under it moves.
 */
function Ahead({ count, next = false }: { count: number; next?: boolean }) {
  const { t } = useI18n();
  const many = <Figured words={t("aheadMany")} mark="{n}" figure={String(Math.max(count, 2))} />;
  return next ? (
    <States className="words" align="start" value={count === 0 ? "next" : count === 1 ? "one" : "many"} states={{ many, one: t("aheadOne"), next: t("queueNext") }} />
  ) : (
    <States className="words" align="start" value={count === 1 ? "one" : "many"} states={{ many, one: t("aheadOne") }} />
  );
}

/**
 * The queue alone (DAN-58): how many orders are before this one, while the
 * shop has too few finished orders to tell the minutes.
 */
function QueuePanel({ ahead }: { ahead: number | null }) {
  const { t } = useI18n();
  const count = ahead ?? 0;
  return (
    <div className="flex items-center gap-5 rounded-card bg-accent-wash p-4" data-testid="order-queue">
      <span className="grid size-20 shrink-0 place-items-center rounded-full bg-card font-display text-4xl font-extrabold text-accent-ink tabular-nums" aria-hidden>
        <Roll>{String(count)}</Roll>
      </span>
      <div className="min-w-0">
        <p className="type-label text-ink-soft">{t("queueLabel")}</p>
        <p className="font-display text-2xl leading-tight">
          <Ahead count={count} next />
        </p>
      </div>
    </div>
  );
}

/** What is happening, drawn: received (a slip with a tick), then being prepared (a bowl, its steam still). The two hand over in place. Decoration only. */
function StageArt({ status }: { status: "new" | "preparing" }) {
  return (
    <div className="grid place-items-center rounded-card bg-accent-wash py-5" aria-hidden>
      <States
        value={status}
        states={{
          new: (
            <svg viewBox="0 0 120 90" className="h-24 w-32 text-accent">
              <path d="M34 10h52v68l-6.5-5-6.5 5-6.5-5-6.5 5-6.5-5-6.5 5-6.5-5L34 78Z" fill="currentColor" opacity="0.18" />
              <path d="M34 10h52v68l-6.5-5-6.5 5-6.5-5-6.5 5-6.5-5-6.5 5-6.5-5L34 78Z" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinejoin="round" />
              <path className="placed-tick" d="M47 44l9 9 18-20" fill="none" stroke="currentColor" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" pathLength="1" />
            </svg>
          ),
          preparing: (
            <svg viewBox="0 0 120 90" className="h-24 w-32 text-accent">
              <path d="M44 30c-5-6 5-10 0-17" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" opacity="0.7" />
              <path d="M60 26c-5-6 5-10 0-17" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" opacity="0.7" />
              <path d="M76 30c-5-6 5-10 0-17" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" opacity="0.7" />
              <path d="M18 44h84c0 22-18 38-42 38S18 66 18 44Z" fill="currentColor" />
              <path d="M18 44h84" stroke="currentColor" strokeWidth="6" strokeLinecap="round" />
              <ellipse cx="60" cy="44" rx="38" ry="5" fill="white" opacity="0.35" />
            </svg>
          ),
        }}
      />
    </div>
  );
}

/** The bank card's rows, in the order a bank app asks for them (DAN-163). */
const BANK_ROWS: { field: BankField; label: CopyKey; copy: CopyKey; id: string }[] = [
  { field: "name", label: "bankName", copy: "bankCopyName", id: "bank-name" },
  { field: "sortCode", label: "bankSortCode", copy: "bankCopySortCode", id: "bank-sort-code" },
  { field: "account", label: "bankAccount", copy: "bankCopyAccount", id: "bank-account" },
  { field: "amount", label: "bankAmount", copy: "bankCopyAmount", id: "bank-amount" },
  { field: "reference", label: "bankReference", copy: "bankCopyReference", id: "bank-reference" },
];

/**
 * How to pay an unpaid bank-transfer order: the shop's details, the amount
 * and the reference. Each row has its label over its value and a button that
 * copies it as a bank app wants it: the sort code as six digits, the amount
 * without the pound sign (DAN-163). Where the browser will not copy, the value
 * is selected instead. Nothing here says it is paid: the shop confirms that.
 */
function BankTransfer({ details, payBy }: { details: NonNullable<PublicOrder["bankTransfer"]>; payBy: string | null }) {
  const { t, locale } = useI18n();
  const [copied, setCopied] = useState<BankField | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const shown: Record<BankField, string> = {
    name: details.accountName,
    sortCode: details.sortCode,
    account: details.accountNumber,
    amount: formatPence(details.amountPence),
    reference: details.reference,
  };

  async function copy(field: BankField, id: string) {
    if (await copyToClipboard(bankCopyText(field, details), navigator.clipboard)) {
      if (timer.current) clearTimeout(timer.current);
      setCopied(field);
      timer.current = setTimeout(() => setCopied(null), 2000);
      return;
    }
    // No clipboard: select the value, ready to copy by hand.
    const value = document.querySelector(`[data-testid="${id}"]`);
    const selection = window.getSelection();
    if (!value || !selection) return;
    const range = document.createRange();
    range.selectNodeContents(value);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  return (
    <section className="rounded-sheet border border-rule bg-card p-5" data-testid="bank-transfer" aria-labelledby="bank-title">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="bank-title" className="flex items-center gap-2 type-section">
          <Landmark aria-hidden className="size-5 shrink-0 text-accent-ink" strokeWidth={2.25} />
          {t("bankTitle")}
        </h2>
        {payBy ? (
          <p className="type-hint text-ink-soft" data-testid="bank-pay-by">
            {t("payBy")} {formatTime(payBy, locale)}
          </p>
        ) : null}
      </div>
      <dl className="-mx-5 mt-4 divide-y divide-rule border-y border-rule">
        {BANK_ROWS.map(({ field, label, copy: copyLabel, id }) => {
          const reference = field === "reference";
          const done = copied === field;
          return (
            <div key={id} className={`grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 px-5 py-3 ${reference ? "bg-accent-wash" : ""}`}>
              <dt className="col-start-1 type-hint text-ink-soft">{t(label)}</dt>
              <dd className={`col-start-1 min-w-0 font-display tabular-nums break-words select-all ${reference ? "text-2xl tracking-[0.08em]" : "text-lg"}`} data-testid={id}>
                {shown[field]}
              </dd>
              {reference ? (
                <dd className="col-start-1 mt-1 type-hint text-ink-soft" data-testid="bank-use-reference">
                  {t("bankUseReference")}
                </dd>
              ) : null}
              <dd className={`col-start-2 row-start-1 self-center ${reference ? "row-span-3" : "row-span-2"}`}>
                <IconButton label={t(copyLabel)} onClick={() => void copy(field, id)} data-testid={`${id}-copy`} data-copied={done ? "true" : undefined}>
                  {done ? <Check aria-hidden className="size-5 text-ok" strokeWidth={2.25} /> : <Copy aria-hidden className="size-5" strokeWidth={2.25} />}
                </IconButton>
              </dd>
            </div>
          );
        })}
      </dl>
      <p role="status" className="sr-only" data-testid="bank-copied">
        {copied ? t("bankCopied") : ""}
      </p>
      <Notice className="mt-4" data-testid="bank-not-confirmed">
        {t("bankNotConfirmed")}
      </Notice>
    </section>
  );
}

const COURIER_COPY: Partial<Record<string, CopyKey>> = {
  pending: "courierBooked",
  pickup: "courierToShop",
  pickup_complete: "courierWithFood",
  dropoff: "courierWithFood",
  delivered: "courierDelivered",
};

/** The Uber courier bringing the order: where it has got to, and Uber's live map. */
function Courier({ courier }: { courier: PublicOrder["courier"] }) {
  const { t, locale } = useI18n();
  const say = courier ? COURIER_COPY[courier.status] : undefined;
  if (!courier || !say) return null;
  const moving = courier.status !== "delivered";
  return (
    <section className="rounded-sheet border border-rule bg-card p-5" data-testid="order-courier">
      <h2 className="type-section">{t("courierTitle")}</h2>
      <p className="mt-1" data-testid="courier-status">
        {t(say)}
        {moving && courier.dropoffEta ? ` ${t("courierArrives")} ${formatTime(courier.dropoffEta, locale)}.` : null}
      </p>
      {moving && courier.trackingUrl.startsWith("https://") ? (
        <a href={courier.trackingUrl} target="_blank" rel="noreferrer noopener" className="mt-2 inline-flex min-h-control items-center font-display text-accent-ink underline" data-testid="courier-track">
          {t("courierTrack")}
        </a>
      ) : null}
    </section>
  );
}

