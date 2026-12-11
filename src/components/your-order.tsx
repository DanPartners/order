"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { isToken } from "@/lib/api";
import { toPayAtCounter } from "@/lib/bill";
import { followOrder } from "@/lib/follow";
import { orderLabel } from "@/lib/format";
import { useI18n, type CopyKey } from "@/lib/i18n";
import { forgetLatest, handedOrder, isOver, latestOrder } from "@/lib/placed";
import { useSitePath } from "@/lib/use-site-path";
import type { PublicOrder } from "@/lib/types";
import { Collapse } from "@/stageshow/kit/motion/Collapse";
import { Roll } from "@/stageshow/kit/motion/Roll";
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
 * Gone once the order is collected, cancelled, rejected or expired. Still to
 * pay at the counter, it says so (DAN-118). It opens its own space when the
 * order is known and closes it when the order is over, so the menu under it
 * is not jolted; ready, it takes the shop's colour, as the order's page does
 * (DAN-114). While the bill is being filled in or paid it keeps out of the
 * way: an order left unpaid shows here once the bill is put down.
 */
/** Another tab's order shows on this tab's next visit to the menu; nothing to follow meanwhile. */
const noChanges = () => () => undefined;

export function YourOrder({ hold = false }: { hold?: boolean }) {
  const { t } = useI18n();
  const path = useSitePath();
  // Read in the browser only: storage is the browser's, not the server's.
  const saved = useSyncExternalStore(noChanges, latestOrder, () => null);
  // An order found to be over is dropped at once; storage forgets it too.
  const [over, setOver] = useState<string | null>(null);
  const token = saved && isToken(saved) && saved !== over ? saved : null;
  const [order, setOrder] = useState<PublicOrder | null>(null);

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
      onRefused: () => {
        forgetLatest(token);
        setOver(token);
      },
    });
  }, [token]);

  // Not while the checkout is under way (`hold`), nor as the bill leaves for the order's own page: the menu keeps still under both.
  const show = token !== null && order !== null && !hold && handedOrder(token) === null;
  const ready = order?.status === "ready";
  const say = !order ? "stepReceived" : ready && order.fulfilment === "eat_in" ? "readyTableTitle" : toPayAtCounter(order) && order.status === "new" ? "payAtCounter" : (STATUS[order.status] ?? "stepReceived");
  return (
    <Collapse open={show} className="grid-cols-1">
      {show && order ? (
        <div>
          <Link
            href={path(`/order/${token}`)}
            prefetch={false}
            transitionTypes={FORWARD}
            className={`press flex min-h-control items-center justify-between gap-3 rounded-card border px-4 py-3 ${ready ? "border-transparent bg-accent text-on-accent hover:bg-accent-deep" : "border-rule bg-card hover:bg-card-tint"}`}
            data-testid="your-order"
            data-status={order.status}
          >
            <span className="flex min-w-0 items-center gap-3">
              <span className={`live-dot shrink-0 ${ready ? "text-on-accent" : "text-ok"}`} aria-hidden />
              <span className="min-w-0">
                <span className={`block type-label transition-colors duration-150 ${ready ? "text-on-accent/85" : "text-ink-soft"}`}>{t("yourOrder")}</span>
                <span className="block truncate font-display text-lg tabular-nums">
                  <Roll variant="fade">{`${order.number != null ? `${orderLabel(order.number)} · ` : ""}${t(say)}`}</Roll>
                </span>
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
  );
}
