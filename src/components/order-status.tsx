"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isDemo, isToken, loadOrder } from "@/lib/api";
import { followOrder, orderClock } from "@/lib/follow";
import { formatPence, formatTime } from "@/lib/format";
import { errorKey, useI18n, type CopyKey } from "@/lib/i18n";
import type { LiveStatus } from "@/lib/live";
import { useSitePath } from "@/lib/use-site-path";
import type { OrderWait, PublicOrder, Shop } from "@/lib/types";
import { forgetLatest, isOver, noteLatest, PLACED_KEY } from "@/lib/placed";
import { Bill } from "./bill";
import { DemoCard, DemoControls } from "./demo";
import { BACK } from "./page-transition";
import { ShopFrame } from "./shop-frame";
import { Swap } from "./swap";
import { ArrowIcon, Hint, Kicker, Notice } from "./ui";

/**
 * Stripe's card form, loaded only when a card is to be paid: importing it
 * loads Stripe.js, which an order paid in person, and the demo shop, never
 * need (DAN-100).
 */
const CardPayment = lazy(() => import("./card-payment").then((module) => ({ default: module.CardPayment })));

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
  payAtCollection: "payBeforeLeaving",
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

/**
 * A shop working alongside its own till (the second column preset, DAN-90)
 * keys the order into its till rather than preparing it in Dan: the second
 * step says the shop has it.
 */
const OWN_TILL_LABELS: Partial<Record<CopyKey, CopyKey>> = {
  stepPreparing: "stepWithShop",
  statusPreparing: "statusWithShop",
};

/** A delivery is brought to the door, so its last steps read differently too. */
const DELIVERY_LABELS: Partial<Record<CopyKey, CopyKey>> = {
  stepReady: "stepOnItsWay",
  stepCollected: "stepDelivered",
  statusReady: "statusReadyDelivery",
  statusCompleted: "statusDelivered",
  payAtCollection: "payOnDelivery",
};

export function OrderStatusScreen() {
  return <ShopFrame>{(shop) => <OrderStatus shop={shop} />}</ShopFrame>;
}

/**
 * Follows one order live: over the shop's WebSocket channel, or for the demo
 * shop from this browser (DAN-100). The first message is the order as it is
 * now; each later one is a change.
 */
function OrderStatus({ shop }: { shop: Shop }) {
  const { t, locale } = useI18n();
  const path = useSitePath();
  const params = useParams<{ token: string }>();
  const token = String(params.token ?? "");
  const [order, setOrder] = useState<PublicOrder | null>(null);
  const [problem, setProblem] = useState<string | null>(isToken(token) ? null : "not_found");
  const [connection, setConnection] = useState<LiveStatus>("connecting");
  // The moment the order goes through (DAN-66): shown once, to the person who
  // just placed it, when it reaches the shop (at once, or when its card payment
  // or bank transfer is confirmed while the page is open).
  const [placed, setPlaced] = useState<"sent" | "paid" | null>(null);
  // Turned ready while the page is open: a burst of confetti, once.
  const [justReady, setJustReady] = useState(false);
  const lastStatus = useRef<PublicOrder["status"] | null>(null);
  const demo = useMemo(() => isDemo(), []);
  const placedDone = useCallback(() => setPlaced(null), []);

  useEffect(() => {
    if (!isToken(token)) return;
    return followOrder(token, {
      onData: ({ order: next }) => {
        const was = lastStatus.current;
        lastStatus.current = next.status;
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
          setJustReady(true);
        }
        if (reached && ((was === null && mine) || was === "awaiting_payment")) {
          try {
            window.sessionStorage.removeItem(PLACED_KEY);
          } catch {
            // Nothing to clear.
          }
          setPlaced(next.payment.method === "card" ? "paid" : "sent");
          // A short buzz where the phone has one; nothing where it does not.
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
  const readyTitle = order?.status === "ready" ? `${t(order.fulfilment === "eat_in" ? "readyTableTitle" : "readyTitle")}${order.number != null ? ` · #${order.number}` : ""}` : null;
  useEffect(() => {
    if (!readyTitle) return;
    const was = document.title;
    document.title = readyTitle;
    return () => {
      document.title = was;
    };
  }, [readyTitle]);

  // The confetti falls once, then is gone.
  useEffect(() => {
    if (!justReady) return;
    const timer = window.setTimeout(() => setJustReady(false), 3600);
    return () => window.clearTimeout(timer);
  }, [justReady]);

  if (problem) {
    return (
      <div className="mx-auto max-w-read space-y-stack rounded-sheet bg-card p-6 text-center shadow-card" data-testid="order-problem">
        <p className="type-sub">{t(errorKey(problem))}</p>
        <Link href={path("/")} prefetch={false} transitionTypes={BACK} className="press inline-flex min-h-12 items-center gap-2 rounded-full bg-accent px-6 font-display text-on-accent shadow-glow">
          {t("orderAgain")}
          <ArrowIcon />
        </Link>
      </div>
    );
  }
  if (!order) {
    return (
      <div className="mx-auto max-w-read space-y-4" aria-busy="true">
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
  const ownTill = shop.boardPreset === "own_till";
  const say = (key: CopyKey) => t((atTable && TABLE_LABELS[key]) || (delivering && DELIVERY_LABELS[key]) || (ownTill && OWN_TILL_LABELS[key]) || key);
  const paying = order.status === "awaiting_payment" && Boolean(order.clientSecret) && (demo || Boolean(shop.stripePublishableKey));
  const ready = order.status === "ready";
  const over = order.status === "expired" || order.status === "completed" || order.status === "rejected" || order.status === "cancelled";
  return (
    <div className="mx-auto max-w-read space-y-4 pb-10" data-testid="order-status" data-status={order.status}>
      {placed ? <Placed kind={placed} amount={order.paidPence ?? order.totalPence} onDone={placedDone} /> : null}
      {justReady ? <Confetti /> : null}

      {ready && !delivering ? <Ready number={order.number} atTable={atTable} /> : null}

      {paying ? (
        <section className="arrive space-y-4 rounded-sheet bg-card p-5 shadow-card" aria-labelledby="pay-title">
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
          {demo ? (
            <DemoCard token={token} amountPence={order.totalPence} />
          ) : shop.stripePublishableKey && order.clientSecret ? (
            <Suspense fallback={<Hint className="text-center">{t("paymentLoading")}</Hint>}>
              <CardPayment
                publishableKey={shop.stripePublishableKey}
                stripeAccount={shop.stripeAccount}
                clientSecret={order.clientSecret}
                theme={shop.theme}
                // Ask the shop server to check with Stripe now; the live channel then brings the result.
                onPaid={() => void loadOrder(token).then(setOrder).catch(() => undefined)}
              />
            </Suspense>
          ) : null}
        </section>
      ) : null}

      <section className={`rounded-sheet bg-card p-5 shadow-card ${ready ? "" : "arrive"}`} aria-label={t("orderTitle")}>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <Kicker>{t("orderNumber")}</Kicker>
            {/* The number is the one big figure here. It arrives once, when the shop gives it. */}
            <p className={`mt-1 font-display font-extrabold tracking-tight tabular-nums ${order.number != null ? "text-6xl leading-none" : "text-2xl leading-tight"}`} data-testid="order-number">
              {order.number != null ? (
                <span key="number" className="arrive inline-block">{`#${order.number}`}</span>
              ) : (
                <span key="waiting" className="text-ink-soft">
                  {/* Unpaid, the number waits for the payment; otherwise the shop is about to give it. */}
                  {t(order.status === "awaiting_payment" ? "awaitingNumber" : "numberComing")}
                </span>
              )}
            </p>
          </div>
          {!over ? (
            <span className={`mt-1 inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${connection === "live" ? "bg-ok/10 text-ok" : "bg-paper-deep text-ink-soft"}`}>
              <span className={connection === "live" ? "live-dot" : "inline-block size-2 rounded-full bg-current opacity-60"} aria-hidden />
              {connection === "live" ? t("liveNow") : t("checking")}
            </span>
          ) : null}
        </div>
        <p className="mt-3 text-lg leading-snug" role="status" aria-live="polite" data-testid="order-message">
          <Swap>{say(STATUS_COPY[order.status])}</Swap>
        </p>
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

        {/* About how long, where the shop says (only the demo does today, DAN-58); otherwise a picture of what is happening. */}
        {(order.status === "new" || order.status === "preparing") && order.wait ? (
          <WaitRing key={order.wait.readyBy} wait={order.wait} token={token} locale={locale} />
        ) : order.status === "new" || order.status === "preparing" ? (
          <StageArt status={order.status} />
        ) : null}

        {step >= 0 ? (
          <ol className="mt-5 grid grid-cols-4 gap-1.5" aria-label={t("orderTitle")}>
            {STEPS.map((entry, index) => (
              <li key={entry.status} aria-current={index === step ? "step" : undefined} className="flex flex-col items-center gap-1.5 text-center">
                <span className="relative h-1.5 w-full overflow-hidden rounded-full bg-paper-deep">
                  {/* The line fills from the left as the order reaches the step; steps reached together fill one after another. */}
                  <span
                    aria-hidden
                    className="step-fill absolute inset-0 rounded-full bg-accent"
                    data-on={index <= step || undefined}
                    style={{ transitionDelay: index <= step ? `${index * 90}ms` : undefined }}
                  />
                </span>
                <span className={`text-[0.8rem] leading-tight transition-colors duration-300 ${index === step ? "font-semibold text-ink" : index < step ? "text-ink" : "text-ink-soft"}`}>{say(entry.label)}</span>
              </li>
            ))}
          </ol>
        ) : null}
      </section>

      {demo && !over ? <DemoControls token={token} canSkip={order.status === "new" || order.status === "preparing"} /> : null}

      {order.status === "awaiting_payment" && order.bankTransfer ? <BankTransfer details={order.bankTransfer} payBy={order.payBy} /> : null}

      {order.status === "cancelled" && order.payment.method === "card" && order.payment.status === "paid" ? (
        <Notice>
          <span data-testid="order-refund">{t(order.refund === "refunded" ? "refundRefunded" : order.refund === "failed" ? "refundFailed" : "refundPending")}</span>
        </Notice>
      ) : null}

      {delivering && order.status !== "cancelled" ? <Courier courier={order.courier ?? null} /> : null}

      <Bill shop={shop} order={order} token={token} />

      {/* How an order not paid online is paid: said plainly, beside the bill, never as a payment made. */}
      {order.payment.method === "card" && order.payment.status === "paid" ? null : (
        <p className="type-hint text-ink-soft" data-testid="order-payment">
          {order.payment.method === "at_shop" ? say("payAtCollection") : order.payment.status === "paid" ? t("paidByBank") : t("statusAwaiting")}
        </p>
      )}

      {over ? (
        <Link href={path("/")} prefetch={false} transitionTypes={BACK} className="press flex min-h-14 items-center justify-center gap-2 rounded-full bg-accent font-display text-lg text-on-accent shadow-glow hover:bg-accent-deep">
          {t("orderAgain")}
          <ArrowIcon />
        </Link>
      ) : (
        <Notice>{t("keepLink")}</Notice>
      )}
    </div>
  );
}

/**
 * The order has gone through (DAN-66): the shop's colour fills the screen, a
 * tick draws itself, rings and confetti leave it, and the words arrive. It
 * goes by itself (or at a tap) and the order's page is there under it. It
 * says the order was sent; whether it is paid is the payment details' to say,
 * except for a card payment just confirmed, which is what this moment is.
 */
function Placed({ kind, amount, onDone }: { kind: "sent" | "paid"; amount: number; onDone: () => void }) {
  const { t } = useI18n();
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    const fade = window.setTimeout(() => setLeaving(true), 2600);
    const gone = window.setTimeout(onDone, 3100);
    return () => {
      window.clearTimeout(fade);
      window.clearTimeout(gone);
    };
  }, [onDone]);
  return (
    <div
      className="placed-moment fixed inset-0 z-50 m-0 grid place-items-center overflow-hidden bg-accent px-6 text-on-accent"
      style={{ backgroundImage: "radial-gradient(circle at 50% 40%, color-mix(in oklab, white 22%, transparent), transparent 60%)" }}
      data-leaving={leaving || undefined}
      role="status"
      onClick={() => setLeaving(true)}
      data-testid="order-placed"
      data-kind={kind}
    >
      <Confetti contained />
      <div className="flex flex-col items-center text-center">
        <span className="placed-mark" aria-hidden>
          <svg viewBox="0 0 48 48" width="64" height="64" fill="none">
            <path className="placed-tick" d="M13 25l7.5 7.5L35 17" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" pathLength="1" />
          </svg>
        </span>
        <p className="placed-words mt-7 font-display text-4xl leading-none font-extrabold tracking-tight">{t(kind === "paid" ? "placedPaid" : "placedTitle")}</p>
        <p className="placed-words mt-3 max-w-xs text-lg opacity-90" style={{ animationDelay: "0.45s" }}>
          {kind === "paid" ? t("placedPaidNote").replace("{amount}", formatPence(amount)) : t("placedSentNote")}
        </p>
      </div>
    </div>
  );
}

/**
 * Ready (DAN-89): the one thing the customer needs, big, at the top. A
 * collection order is shown at the counter by its number; an eat-in one is
 * on its way to the table. It breathes, to be seen from the corner of an eye.
 */
function Ready({ number, atTable }: { number: number | null; atTable: boolean }) {
  const { t } = useI18n();
  return (
    <section className="ready-glow arrive relative overflow-hidden rounded-sheet bg-accent p-6 text-on-accent shadow-glow" role="status" data-testid="order-ready">
      <span aria-hidden className="drift absolute -top-12 -right-10 size-44 rounded-full bg-white/15" />
      <span aria-hidden className="drift absolute -bottom-16 -left-10 size-48 rounded-full bg-black/10" style={{ animationDelay: "-4s" }} />
      <div className="relative flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="font-display text-5xl leading-none font-extrabold tracking-tight">{t(atTable ? "readyTableTitle" : "readyTitle")}</p>
          <p className="mt-2 text-lg opacity-95">{atTable ? t("readyTable") : t("readyCollect").replace("{number}", number != null ? `#${number}` : "")}</p>
        </div>
        {!atTable && number != null ? (
          <span className="grid min-w-24 shrink-0 place-items-center rounded-3xl bg-on-accent px-4 py-3 font-display text-4xl font-extrabold text-accent tabular-nums shadow-card">#{number}</span>
        ) : null}
      </div>
    </section>
  );
}

/**
 * About how long until the order is ready (DAN-100): a ring that empties as
 * the time passes, the minutes left inside it, the time it should be ready by,
 * and the orders before it. Counted on the order's own clock: real time, or
 * the demo's faster one.
 */
function WaitRing({ wait, token, locale }: { wait: OrderWait; token: string; locale: string }) {
  const { t } = useI18n();
  const clock = useMemo(() => orderClock(token), [token]);
  const [now, setNow] = useState(() => clock());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(clock()), 1000);
    return () => window.clearInterval(timer);
  }, [clock]);
  const left = Math.max(0, Date.parse(wait.readyBy) - now);
  // The longest wait seen is the full ring: it empties from there.
  const [longest, setLongest] = useState(left);
  if (left > longest) setLongest(left);
  const gone = longest > 0 ? 1 - left / longest : 1;
  const minutes = Math.ceil(left / 60_000);
  const round = 2 * Math.PI * 52;
  return (
    <div className="mt-5 flex items-center gap-5 rounded-card bg-accent-wash p-4" data-testid="order-wait">
      <div className="relative size-28 shrink-0">
        <svg viewBox="0 0 120 120" className="size-full -rotate-90" aria-hidden>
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
            <span className="block font-display text-4xl leading-none font-extrabold tabular-nums">{minutes > 0 ? minutes : "0"}</span>
            <span className="block text-xs font-semibold tracking-wide text-ink-soft uppercase">{t("waitMinutesUnit")}</span>
          </span>
        </span>
      </div>
      <div className="min-w-0">
        <p className="type-label text-ink-soft">{t("waitLabel")}</p>
        <p className="font-display text-2xl leading-tight">{minutes > 0 ? `${minutes} ${t("waitMinutesUnit")}` : t("almostReady")}</p>
        <p className="mt-1 text-ink-soft">{t("readyAround").replace("{time}", formatTime(wait.readyBy, locale))}</p>
        {wait.ahead ? <p className="mt-1 type-hint font-medium text-accent-ink">{wait.ahead === 1 ? t("aheadOne") : t("aheadMany").replace("{n}", String(wait.ahead))}</p> : null}
      </div>
    </div>
  );
}

/** What is happening, drawn: received (a slip with a tick), or being prepared (a bowl with steam rising). Decoration only. */
function StageArt({ status }: { status: "new" | "preparing" }) {
  return (
    <div className="mt-5 grid place-items-center rounded-card bg-accent-wash py-5" aria-hidden>
      {status === "preparing" ? (
        <svg viewBox="0 0 120 90" className="h-24 w-32 text-accent">
          <path className="steam" d="M44 30c-5-6 5-10 0-17" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" opacity="0.7" />
          <path className="steam" style={{ "--d": "0.5s" } as React.CSSProperties} d="M60 26c-5-6 5-10 0-17" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" opacity="0.7" />
          <path className="steam" style={{ "--d": "1s" } as React.CSSProperties} d="M76 30c-5-6 5-10 0-17" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" opacity="0.7" />
          <path d="M18 44h84c0 22-18 38-42 38S18 66 18 44Z" fill="currentColor" />
          <path d="M18 44h84" stroke="currentColor" strokeWidth="6" strokeLinecap="round" />
          <ellipse cx="60" cy="44" rx="38" ry="5" fill="white" opacity="0.35" />
        </svg>
      ) : (
        <svg viewBox="0 0 120 90" className="arrive h-24 w-32 text-accent">
          <path d="M34 10h52v68l-6.5-5-6.5 5-6.5-5-6.5 5-6.5-5-6.5 5-6.5-5L34 78Z" fill="currentColor" opacity="0.18" />
          <path d="M34 10h52v68l-6.5-5-6.5 5-6.5-5-6.5 5-6.5-5-6.5 5-6.5-5L34 78Z" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinejoin="round" />
          <path className="placed-tick" d="M47 44l9 9 18-20" fill="none" stroke="currentColor" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" pathLength="1" />
        </svg>
      )}
    </div>
  );
}

/** Confetti in the shop's colour, white and a few bright ones. Each piece's place and timing comes from its number, so it draws the same each time. */
function Confetti({ contained = false }: { contained?: boolean }) {
  const colours = ["var(--dan-accent)", "#ffd43b", "#86efac", "#ffffff", "#ff8a65", "var(--dan-ink)"];
  const pieces = Array.from({ length: 36 }, (_, index) => {
    const spread = (index * 37) % 100;
    return {
      "--x": `${spread}%`,
      "--d": `${((index * 13) % 10) * 0.06}s`,
      "--t": `${2 + ((index * 7) % 10) * 0.12}s`,
      "--r": `${360 + ((index * 53) % 360)}deg`,
      "--drift": `${((index * 29) % 120) - 60}px`,
      "--c": colours[index % colours.length],
    } as React.CSSProperties;
  });
  return (
    <div aria-hidden className={`pointer-events-none ${contained ? "absolute" : "fixed"} inset-0 z-40 m-0 overflow-hidden`}>
      {pieces.map((style, index) => (
        <span key={index} className="confetti" style={style} />
      ))}
    </div>
  );
}

/**
 * How to pay an unpaid bank-transfer order: the shop's details, the amount
 * and the reference. Nothing here says it is paid: staff confirm that.
 */
function BankTransfer({ details, payBy }: { details: NonNullable<PublicOrder["bankTransfer"]>; payBy: string | null }) {
  const { t, locale } = useI18n();
  const rows: [CopyKey, string, string][] = [
    ["bankName", details.accountName, "bank-name"],
    ["bankSortCode", details.sortCode, "bank-sort-code"],
    ["bankAccount", details.accountNumber, "bank-account"],
    ["bankAmount", formatPence(details.amountPence), "bank-amount"],
  ];
  return (
    <section className="arrive rounded-sheet border-l-[6px] border-l-accent bg-card p-5 shadow-card" data-testid="bank-transfer" aria-labelledby="bank-title">
      <h2 id="bank-title" className="type-section">
        {t("bankTitle")}
      </h2>
      <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2">
        {rows.map(([label, value, id]) => (
          <div key={id} className="contents">
            <dt className="text-ink-soft">{t(label)}</dt>
            <dd className="font-display text-lg tabular-nums select-all" data-testid={id}>
              {value}
            </dd>
          </div>
        ))}
        <dt className="text-ink-soft">{t("bankReference")}</dt>
        <dd className="font-display text-2xl tracking-[0.08em] select-all" data-testid="bank-reference">
          {details.reference}
        </dd>
      </dl>
      <p className="mt-3 type-hint">{t("bankUseReference")}</p>
      <p className="mt-1 type-hint font-display">{t("bankNotConfirmed")}</p>
      {payBy ? (
        <Hint className="mt-1">
          {t("payBy")} {formatTime(payBy, locale)}
        </Hint>
      ) : null}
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
    <section className="rounded-sheet bg-card p-5 shadow-card" data-testid="order-courier">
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

