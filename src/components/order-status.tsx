"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { apiBase, isToken, loadOrder, orderFields, shopName } from "@/lib/api";
import { formatPence, formatTime } from "@/lib/format";
import { errorKey, useI18n, type CopyKey } from "@/lib/i18n";
import { live, type LiveStatus } from "@/lib/live";
import { useSitePath } from "@/lib/use-site-path";
import type { PublicOrder, Shop } from "@/lib/types";
import { forgetLatest, isOver, noteLatest, PLACED_KEY } from "@/lib/placed";
import { Collapse } from "@/stageshow/kit/motion/Collapse";
import { Bill } from "./bill";
import { CardPayment } from "./card-payment";
import { ShopFrame } from "./shop-frame";
import { Swap } from "./swap";
import { Hint, Kicker, Notice } from "./ui";

/** Asked when the page opens: by then the shop has loaded, so the fields are the ones its server knows. */
const orderLive = () => `subscription Order($token: String!) { order(token: $token) { ${orderFields()} } }`;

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
 * Follows one order live over the shop's WebSocket channel. The first message
 * is the order as it is now; each later one is a change. The channel ends by
 * itself once the order is collected.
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
  const lastStatus = useRef<PublicOrder["status"] | null>(null);

  useEffect(() => {
    const base = apiBase();
    const shop = shopName();
    if (!isToken(token) || !base || !shop) return;
    return live<{ order: PublicOrder }>({
      base,
      params: { shop },
      query: orderLive(),
      variables: { token },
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
        if (next.status === "ready" && was !== null && was !== "ready") navigator.vibrate?.([200, 100, 200]);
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

  // The moment passes by itself, and the page is the order's page again.
  useEffect(() => {
    if (!placed) return;
    const timer = window.setTimeout(() => setPlaced(null), 3200);
    return () => window.clearTimeout(timer);
  }, [placed]);

  if (problem) {
    return (
      <div className="space-y-stack" data-testid="order-problem">
        <p className="text-lg">{t(errorKey(problem))}</p>
        <Link href={path("/")} prefetch={false} className="inline-flex min-h-control items-center font-display text-accent-ink underline">
          {t("orderAgain")}
        </Link>
      </div>
    );
  }
  if (!order) return <p className="text-ink-soft">{t("checking")}</p>;

  const step = STEPS.findIndex((entry) => entry.status === order.status);
  const atTable = order.fulfilment === "eat_in";
  const delivering = order.fulfilment === "delivery";
  const ownTill = shop.boardPreset === "own_till";
  const say = (key: CopyKey) => t((atTable && TABLE_LABELS[key]) || (delivering && DELIVERY_LABELS[key]) || (ownTill && OWN_TILL_LABELS[key]) || key);
  return (
    <div className="space-y-6 pb-10" data-testid="order-status" data-status={order.status}>
      <Collapse open={placed !== null} reveal="drop">
        {placed ? <Placed kind={placed} /> : null}
      </Collapse>
      {order.status === "ready" && !delivering ? <Ready number={order.number} atTable={atTable} /> : null}
      <header className="border-b-[3px] border-ink pb-3">
        <Kicker>{t("orderNumber")}</Kicker>
        {/* The number is the one big figure here. It arrives once, when the shop gives it. */}
        <p className="font-display text-5xl leading-none tabular-nums" data-testid="order-number">
          {order.number != null ? (
            <span key="number" className="arrive inline-block">{`#${order.number}`}</span>
          ) : (
            <span key="waiting" className="text-2xl text-ink-soft">
              {/* Unpaid, the number waits for the payment; otherwise the shop is about to give it. */}
              {t(order.status === "awaiting_payment" ? "awaitingNumber" : "numberComing")}
            </span>
          )}
        </p>
        <p className="mt-2 text-lg" role="status" aria-live="polite" data-testid="order-message">
          <Swap>{say(STATUS_COPY[order.status])}</Swap>
        </p>
        {atTable && order.table ? (
          <p className="mt-1 font-display tracking-tag uppercase" data-testid="order-table">
            {t("eatInAt")} {order.table}
          </p>
        ) : null}
        {delivering ? (
          <div className="mt-1" data-testid="order-delivery">
            <p>
              {t("deliveringTo")} <span className="font-display">{order.address}</span>
            </p>
            {order.deliveryBy ? (
              <Hint>{t(order.deliveryBy === "uber_direct" ? "deliveredByUber" : "deliveredByShop")}</Hint>
            ) : null}
          </div>
        ) : null}
        {connection === "offline" ? <Hint className="mt-1">{t("checking")}</Hint> : null}
      </header>

      {order.status === "awaiting_payment" && order.bankTransfer ? <BankTransfer details={order.bankTransfer} payBy={order.payBy} /> : null}

      {order.status === "cancelled" && order.payment.method === "card" && order.payment.status === "paid" ? (
        <Notice>
          <span data-testid="order-refund">{t(order.refund === "refunded" ? "refundRefunded" : order.refund === "failed" ? "refundFailed" : "refundPending")}</span>
        </Notice>
      ) : null}

      {delivering && order.status !== "cancelled" ? <Courier courier={order.courier ?? null} /> : null}

      {step >= 0 ? (
        <ol className="grid grid-cols-4 gap-1" aria-label={t("orderTitle")}>
          {STEPS.map((entry, index) => (
            <li
              key={entry.status}
              aria-current={index === step ? "step" : undefined}
              className={`relative border-t-[3px] border-rule pt-2 text-center text-sm leading-tight transition-colors duration-200 ${index === step ? "font-medium text-ink" : index < step ? "text-ink" : "text-ink-soft"}`}
            >
              {/* The line fills from the left as the order reaches the step; steps reached together fill one after another. */}
              <span
                aria-hidden
                className="step-fill absolute inset-x-0 -top-[3px] h-[3px] bg-accent"
                data-on={index <= step || undefined}
                style={{ transitionDelay: index <= step ? `${index * 70}ms` : undefined }}
              />
              {say(entry.label)}
            </li>
          ))}
        </ol>
      ) : null}

      {order.status === "awaiting_payment" && order.clientSecret && shop.stripePublishableKey ? (
        <div className="space-y-2">
          {order.payBy ? (
            <Hint>
              {t("payBy")} {formatTime(order.payBy, locale)}
            </Hint>
          ) : null}
          <CardPayment
            publishableKey={shop.stripePublishableKey}
            stripeAccount={shop.stripeAccount}
            clientSecret={order.clientSecret}
            theme={shop.theme}
            // Ask the shop server to check with Stripe now; the live channel then brings the result.
            onPaid={() => void loadOrder(token).then(setOrder).catch(() => undefined)}
          />
        </div>
      ) : null}

      <Bill shop={shop} order={order} token={token} />

      {/* How an order not paid online is paid: said plainly, beside the bill, never as a payment made. */}
      {order.payment.method === "card" && order.payment.status === "paid" ? null : (
        <p className="type-hint" data-testid="order-payment">
          {order.payment.method === "at_shop" ? say("payAtCollection") : order.payment.status === "paid" ? t("paidByBank") : t("statusAwaiting")}
        </p>
      )}

      {order.status === "expired" || order.status === "completed" || order.status === "rejected" || order.status === "cancelled" ? (
        <Link href={path("/")} prefetch={false} className="inline-flex min-h-control items-center font-display text-accent-ink underline">
          {t("orderAgain")}
        </Link>
      ) : (
        <Notice>{t("keepLink")}</Notice>
      )}
    </div>
  );
}

/**
 * The order has gone through: a tick that draws itself, and the words. With
 * reduced motion it is simply there. It says the order was sent; whether it
 * is paid is the payment details' to say, except for a card payment just
 * confirmed, which is what this moment is.
 */
function Placed({ kind }: { kind: "sent" | "paid" }) {
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-4 pb-2" role="status" data-testid="order-placed" data-kind={kind}>
      <span className="placed-mark" aria-hidden>
        <svg viewBox="0 0 48 48" width="48" height="48" fill="none">
          <path className="placed-tick" d="M14 25l7 7 13-15" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" pathLength="1" />
        </svg>
      </span>
      <span className="placed-words font-display text-3xl leading-none">{t(kind === "paid" ? "placedPaid" : "placedTitle")}</span>
    </div>
  );
}

/**
 * Ready (DAN-89): the one thing the customer needs, big, at the top. A
 * collection order is shown at the counter by its number; an eat-in one is
 * on its way to the table.
 */
function Ready({ number, atTable }: { number: number | null; atTable: boolean }) {
  const { t } = useI18n();
  return (
    <section className="arrive bg-accent p-5 text-paper" role="status" data-testid="order-ready">
      <p className="font-display text-4xl leading-none">{t(atTable ? "readyTableTitle" : "readyTitle")}</p>
      <p className="mt-2 text-lg">{atTable ? t("readyTable") : t("readyCollect").replace("{number}", number != null ? `#${number}` : "")}</p>
    </section>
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
    <section className="border border-rule border-l-[6px] border-l-accent bg-paper-raised p-4" data-testid="bank-transfer" aria-labelledby="bank-title">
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
    <section className="border border-rule bg-paper-raised p-4" data-testid="order-courier">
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
