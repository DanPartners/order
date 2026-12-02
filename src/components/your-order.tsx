"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { isToken } from "@/lib/api";
import { followOrder } from "@/lib/follow";
import { useI18n, type CopyKey } from "@/lib/i18n";
import { forgetLatest, isOver, latestOrder } from "@/lib/placed";
import { useSitePath } from "@/lib/use-site-path";
import type { PublicOrder } from "@/lib/types";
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
 * Gone once the order is collected, cancelled, rejected or expired. A shop on
 * the second column preset has the order rather than preparing it (DAN-90).
 */
/** Another tab's order shows on this tab's next visit to the menu; nothing to follow meanwhile. */
const noChanges = () => () => undefined;

export function YourOrder({ ownTill = false }: { ownTill?: boolean }) {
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

  if (!token || !order) return null;
  const ready = order.status === "ready";
  const say = ready && order.fulfilment === "eat_in" ? "readyTableTitle" : ownTill && order.status === "preparing" ? "stepWithShop" : (STATUS[order.status] ?? "stepReceived");
  return (
    <Link
      href={path(`/order/${token}`)}
      prefetch={false}
      transitionTypes={FORWARD}
      className={`press arrive flex min-h-control items-center justify-between gap-3 rounded-card px-4 py-3 shadow-card ${ready ? "ready-glow bg-ok text-white" : "bg-card"}`}
      data-testid="your-order"
      data-status={order.status}
    >
      <span className="flex min-w-0 items-center gap-3">
        <span className={`live-dot shrink-0 ${ready ? "text-white" : "text-ok"}`} aria-hidden />
        <span className="min-w-0">
          <span className={`block type-label ${ready ? "text-white/85" : "text-ink-soft"}`}>{t("yourOrder")}</span>
          <span className="block truncate font-display text-lg tabular-nums">
            {order.number != null ? `#${order.number} · ` : ""}
            {t(say)}
          </span>
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1.5 font-display">
        {t("yourOrderOpen")}
        <ArrowIcon />
      </span>
    </Link>
  );
}
