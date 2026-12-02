"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { apiBase, isToken, orderFields, shopName } from "@/lib/api";
import { useI18n, type CopyKey } from "@/lib/i18n";
import { live } from "@/lib/live";
import { forgetLatest, isOver, latestOrder } from "@/lib/placed";
import { useSitePath } from "@/lib/use-site-path";
import type { PublicOrder } from "@/lib/types";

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
    const base = apiBase();
    const shop = shopName();
    if (!token || !base || !shop) return;
    return live<{ order: PublicOrder }>({
      base,
      params: { shop },
      query: `subscription Order($token: String!) { order(token: $token) { ${orderFields()} } }`,
      variables: { token },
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
      className={`press mb-4 flex min-h-control items-center justify-between gap-3 border-2 px-4 py-3 ${ready ? "border-accent bg-accent text-paper" : "border-ink bg-paper-raised"}`}
      data-testid="your-order"
      data-status={order.status}
    >
      <span className="min-w-0">
        <span className="block text-xs tracking-wide uppercase">{t("yourOrder")}</span>
        <span className="font-display text-xl tabular-nums">
          {order.number != null ? `#${order.number} · ` : ""}
          {t(say)}
        </span>
      </span>
      <span className="shrink-0 font-display underline">{t("yourOrderOpen")}</span>
    </Link>
  );
}
