"use client";

import { X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { askAfterCollected } from "@/lib/after-collected";
import { isToken } from "@/lib/api";
import { toPayAtCounter } from "@/lib/bill";
import { followOrder } from "@/lib/follow";
import { orderLabel } from "@/lib/format";
import { useI18n, type CopyKey } from "@/lib/i18n";
import { paidBeforeStart } from "@/lib/ordering";
import { AFTER_COLLECTED_MS, endedWords, finishOrder, forgetLatest, handedOrder, keptOrders, noteLatest, subscribeKept, type KeptOrder } from "@/lib/placed";
import { useSitePath } from "@/lib/use-site-path";
import type { PublicOrder, Shop } from "@/lib/types";
import { Collapse } from "@/stageshow/kit/motion/Collapse";
import { NoAnswer } from "./no-answer";
import { FORWARD } from "./page-transition";
import { ArrowIcon } from "./ui";

const STATUS: Partial<Record<PublicOrder["status"], CopyKey>> = {
  awaiting_payment: "statusAwaiting",
  new: "stepReceived",
  preparing: "stepPreparing",
  ready: "readyTitle",
};

/** As long as a line takes to close, before it is taken off the list. */
const CLOSING_MS = 400;

const keptList = () => JSON.stringify(keptOrders().filter((order) => isToken(order.token)));
const none = () => "[]";

/**
 * Above the menu, while this browser keeps orders of this shop (DAN-89; DAN-211, text 31): a line for each, the newest
 * first, with its number and where it has got to, live, and the way back to it. A line goes when its order is collected,
 * served or delivered. One turned down, cancelled or run out says so and stays until it is opened or closed (DAN-276).
 * Waiting to be paid for at the counter, it says so (DAN-118). A line opens its own space when the order is known and
 * closes it when the order is collected, so the menu under it is not jolted; ready, it takes the shop's colour, as the
 * order's page does (DAN-114). While the bill is being filled in or paid the lines keep out of the way (`hold`): an order
 * left unpaid shows here once the bill is put down. When the shop cannot be asked how an order stands, that is said once,
 * under the lines (DAN-259).
 */
export function YourOrder({ shop, hold = false }: { shop: Shop; hold?: boolean }) {
  // Read in the browser only: storage is the browser's, not the server's.
  const list = useSyncExternalStore(subscribeKept, keptList, none);
  const kept = JSON.parse(list) as KeptOrder[];
  const [unanswered, setUnanswered] = useState<string[]>([]);
  const answer = useCallback((token: string, silent: boolean) => {
    setUnanswered((tokens) => (tokens.includes(token) === silent ? tokens : silent ? [...tokens, token] : tokens.filter((other) => other !== token)));
  }, []);
  const lines = kept.filter((order) => order.doneAt === undefined);
  const silent = lines.filter((order) => unanswered.includes(order.token));
  // Three or more, each takes less room, so that the menu stays in sight under five on a small phone.
  const many = lines.length > 2;
  return (
    <>
      <div>
        {kept.map((order) => (
          <KeptLine key={order.token} shop={shop} token={order.token} doneAt={order.doneAt} hold={hold} many={many} first={order.token === lines[0]?.token} onSilent={answer} />
        ))}
      </div>
      <Collapse open={!hold && silent.length > 0} className="grid-cols-1">
        {!hold && silent.length > 0 ? (
          <div className="pt-2">
            <NoAnswer shop={shop} />
          </div>
        ) : null}
      </Collapse>
    </>
  );
}

type LineProps = { shop: Shop; token: string; doneAt?: number; hold: boolean; many: boolean; first: boolean; onSilent: (token: string, silent: boolean) => void };

/** One kept order: followed while it has a line, and asked about for half an hour once it is collected. */
function KeptLine({ shop, token, doneAt, hold, many, first, onSilent }: LineProps) {
  const path = useSitePath();
  const [order, setOrder] = useState<PublicOrder | null>(null);
  const [closed, setClosed] = useState(false);
  const collected = doneAt !== undefined;

  useEffect(() => {
    if (collected) return;
    const stop = followOrder(token, {
      onData: ({ order: next }) => {
        if (next.status === "completed") {
          // A day old by now, there is nothing to keep it for.
          if (finishOrder(token) === null) forgetLatest(token);
          return;
        }
        noteLatest(token, Date.parse(next.createdAt));
        setOrder(next);
      },
      onNoAnswer: (silent) => onSilent(token, silent),
      onRefused: () => forgetLatest(token),
    });
    return () => {
      stop();
      onSilent(token, false);
    };
  }, [token, collected, onSilent]);

  // Put back by the shop, it has its line again, followed afresh.
  useEffect(() => {
    if (doneAt === undefined) return;
    return askAfterCollected(token, doneAt + AFTER_COLLECTED_MS, {
      atOnce: true,
      onReturn: true,
      found: () => {
        setOrder(null);
        noteLatest(token);
      },
      ended: () => forgetLatest(token),
    });
  }, [token, doneAt]);

  function close() {
    setClosed(true);
    window.setTimeout(() => forgetLatest(token), CLOSING_MS);
  }

  // Not while the checkout is under way (`hold`), nor as the bill leaves for the order's own page: the menu keeps still under both.
  const show = !collected && !closed && !hold && order !== null && handedOrder(token) === null;
  return (
    <Collapse open={show} className="grid-cols-1">
      {show ? (
        <div className={first ? "" : many ? "pt-1" : "pt-2"}>
          <OrderLine href={path(`/order/${token}`)} shop={shop} order={order} many={many} onClose={close} />
        </div>
      ) : null}
    </Collapse>
  );
}

/**
 * One order's line: what it is doing, or what is still to be done, in the top
 * line, and its number in the small line under it (DAN-211, text 26). The
 * state is never cut: on a narrow phone it takes a second line, and with the
 * browser's text much larger "Follow it" goes under it. One that ended without
 * the food says so, offers why, and can be closed. Among three or more (`many`)
 * a line is as low as a button: the number stands beside the state where there
 * is room, and "Follow it" is its arrow.
 */
function OrderLine({ href, shop, order, many, onClose }: { href: string; shop: Shop; order: PublicOrder; many: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const ended = endedWords(order);
  const ready = order.status === "ready";
  const waitsForPay = order.status === "new" && toPayAtCounter(order) && paidBeforeStart(shop.ordering, order.fulfilment);
  // Ready reads by where it is going: a table's order comes to the table, and a delivery is on its way (DAN-211, text 26).
  const readyAs: CopyKey | null = !ready ? null : order.fulfilment === "eat_in" ? "readyTableTitle" : order.fulfilment === "delivery" ? "stepOnItsWay" : null;
  const state = ended ?? readyAs ?? (waitsForPay ? "payAtCounter" : (STATUS[order.status] ?? "stepReceived"));
  const number = order.number != null ? orderLabel(order.number) : null;
  const soft = ready ? "" : "text-ink-soft";
  const dot = ended ? null : <span className={`live-dot shrink-0 ${ready ? "text-on-accent" : "text-ok"}`} aria-hidden />;
  return (
    <div
      className={`flex items-center transition-colors duration-200 ${many ? "rounded-row" : "rounded-panel"} ${ready ? "bg-accent text-on-accent" : "bg-card shadow-card"} ${ended ? "pr-1.5" : ""}`}
      data-testid="kept-order"
    >
      <Link
        href={href}
        prefetch={false}
        transitionTypes={FORWARD}
        className={`press flex min-w-0 flex-1 items-center rounded-[inherit] transition-colors duration-200 ${many ? "min-h-control gap-[10px] px-3.5 py-1.5" : "flex-wrap justify-between gap-x-3 gap-y-1 px-[20px] py-4"} ${ready ? "hover:bg-accent-deep" : "hover:bg-card-tint"}`}
        data-testid="your-order"
        data-status={order.status}
      >
        {many ? (
          <>
            {dot}
            <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 leading-snug">
              <span key={state} className="arrive font-semibold [overflow-wrap:anywhere]" data-testid="your-order-state">
                {t(state)}
              </span>
              <span className={number ? `type-hint tabular-nums ${soft}` : "sr-only"} data-testid="your-order-number">
                {number}
                <span className="sr-only">
                  {number ? " · " : ""}
                  {t("yourOrder")}
                </span>
              </span>
              {ended ? (
                <span className="type-hint underline underline-offset-4" data-testid="your-order-follow">
                  {t("lineSeeWhy")}
                </span>
              ) : null}
            </span>
            {ended ? null : (
              <span className="flex shrink-0 items-center" data-testid="your-order-follow">
                <span className="sr-only">{t("yourOrderOpen")}</span>
                <ArrowIcon />
              </span>
            )}
          </>
        ) : (
          <>
            {/* The least room the words take beside "Follow it": it grows with the browser's text, and then "Follow it" goes under. */}
            <span className="flex min-w-0 flex-1 basis-[7rem] items-center gap-[12px]">
              {dot}
              <span className="min-w-0 flex-1">
                {/* A new state fades in whole: the kit's Roll keeps its words on one line. */}
                <span key={state} className="arrive block type-sub [overflow-wrap:anywhere]" data-testid="your-order-state">
                  {t(state)}
                </span>
                <span className={`block type-hint tabular-nums transition-colors duration-150 ${soft}`} data-testid="your-order-number">
                  {number ? `${number} · ` : ""}
                  {t("yourOrder")}
                </span>
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1.5 font-display" data-testid="your-order-follow">
              {t(ended ? "lineSeeWhy" : "yourOrderOpen")}
              <ArrowIcon />
            </span>
          </>
        )}
      </Link>
      {ended ? (
        // Quiet beside the line's own words: a plain cross, as large as any button.
        <button
          type="button"
          aria-label={number ? `${t("close")} ${number}` : t("close")}
          onClick={onClose}
          className="press grid size-control shrink-0 cursor-pointer place-items-center rounded-full text-ink-soft hover:bg-card-tint"
          data-testid="your-order-close"
        >
          <X aria-hidden className="size-5" strokeWidth={2.25} />
        </button>
      ) : null}
    </div>
  );
}
