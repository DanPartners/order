"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { isToken } from "@/lib/api";
import { toPayAtCounter } from "@/lib/bill";
import { followOrder } from "@/lib/follow";
import { orderLabel } from "@/lib/format";
import { useI18n, type CopyKey } from "@/lib/i18n";
import { paidBeforeStart } from "@/lib/ordering";
import { forgetLatest, handedOrder, isOver, latestOrder } from "@/lib/placed";
import { useSitePath } from "@/lib/use-site-path";
import type { PublicOrder, Shop } from "@/lib/types";
import { Collapse } from "@/stageshow/kit/motion/Collapse";
import { Roll } from "@/stageshow/kit/motion/Roll";
import { NoAnswer } from "./no-answer";
import { FORWARD } from "./page-transition";
import { ArrowIcon } from "./ui";

const STATUS: Partial<Record<PublicOrder["status"], CopyKey>> = {
  awaiting_payment: "statusAwaiting",
  new: "stepReceived",
  preparing: "stepPreparing",
  ready: "readyTitle",
};

/**
 * Above the menu, while this browser has an order on its way at this shop
 * (DAN-89): its number and where it has got to, live, and the way back to it.
 * Gone once the order is collected, cancelled, rejected or expired. Waiting
 * to be paid for at the counter, it says so (DAN-118). It opens its own space
 * when the order is known and closes it when the order is over, so the menu
 * under it is not jolted; ready, it takes the shop's colour, as the order's
 * page does (DAN-114). While the bill is being filled in or paid it keeps out
 * of the way: an order left unpaid shows here once the bill is put down. When
 * the shop cannot be asked how the order stands, it says that instead, or
 * under what it last knew (DAN-259).
 */
/** Another tab's order shows on this tab's next visit to the menu; nothing to follow meanwhile. */
const noChanges = () => () => undefined;

export function YourOrder({ shop, hold = false }: { shop: Shop; hold?: boolean }) {
  const { t } = useI18n();
  const path = useSitePath();
  // Read in the browser only: storage is the browser's, not the server's.
  const saved = useSyncExternalStore(noChanges, latestOrder, () => null);
  // An order found to be over is dropped at once; storage forgets it too.
  const [over, setOver] = useState<string | null>(null);
  const token = saved && isToken(saved) && saved !== over ? saved : null;
  const [order, setOrder] = useState<PublicOrder | null>(null);
  const [noAnswer, setNoAnswer] = useState(false);

  useEffect(() => {
    if (!token) return;
    return followOrder(token, {
      onData: ({ order: next }) => {
        if (isOver(next.status)) {
          forgetLatest(token);
          setOver(token);
          return;
        }
        setOrder(next);
      },
      onNoAnswer: setNoAnswer,
      onRefused: () => {
        forgetLatest(token);
        setOver(token);
      },
    });
  }, [token]);

  // Not while the checkout is under way (`hold`), nor as the bill leaves for the order's own page: the menu keeps still under both.
  const out = token !== null && !hold && handedOrder(token) === null;
  const show = out && order !== null;
  const ready = order?.status === "ready";
  const waitsForPay = order !== null && order.status === "new" && toPayAtCounter(order) && paidBeforeStart(shop.ordering, order.fulfilment);
  // Ready reads by where it is going: a table's order comes to the table, and a delivery is on its way (DAN-211, text 26).
  const readyAs: CopyKey | null = !ready ? null : order.fulfilment === "eat_in" ? "readyTableTitle" : order.fulfilment === "delivery" ? "stepOnItsWay" : null;
  const say = !order ? "stepReceived" : (readyAs ?? (waitsForPay ? "payAtCounter" : (STATUS[order.status] ?? "stepReceived")));
  return (
    <>
      <Collapse open={show} className="grid-cols-1">
        {show && order ? (
          <div>
            <Link
              href={path(`/order/${token}`)}
              prefetch={false}
              transitionTypes={FORWARD}
              className={`press flex items-center justify-between gap-3 rounded-panel px-5 py-4 transition-colors duration-200 ${ready ? "bg-accent text-on-accent hover:bg-accent-deep" : "bg-card shadow-card hover:bg-card-tint"}`}
              data-testid="your-order"
              data-status={order.status}
            >
              <span className="flex min-w-0 items-center gap-3">
                <span className={`live-dot shrink-0 ${ready ? "text-on-accent" : "text-ok"}`} aria-hidden />
                <span className="min-w-0">
                  <span className="block truncate type-sub tabular-nums">
                    <Roll variant="fade">{`${order.number != null ? `${orderLabel(order.number)} · ` : ""}${t(say)}`}</Roll>
                  </span>
                  <span className={`block type-hint transition-colors duration-150 ${ready ? "" : "text-ink-soft"}`}>{t("yourOrder")}</span>
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5 font-display">
                {t("yourOrderOpen")}
                <ArrowIcon />
              </span>
            </Link>
          </div>
        ) : null}
      </Collapse>
      <Collapse open={out && noAnswer} className="grid-cols-1">
        {out && noAnswer ? (
          <div className={order ? "pt-2" : ""}>
            <NoAnswer shop={shop} />
          </div>
        ) : null}
      </Collapse>
    </>
  );
}
