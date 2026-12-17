"use client";

import { useI18n } from "@/lib/i18n";
import { takenOffText, type TakenOffItem } from "@/lib/serving";
import { closeTakenOff, useTakenOff } from "@/lib/taken-off";
import { useOrderBasket } from "@/lib/use-order-basket";
import { CloseIcon, IconButton, Notice } from "./ui";

/**
 * What this visit has still to be told came off its order because it is no
 * longer served at this time of day (DAN-166). At a table, what the shop says
 * came off the table's shared cart; anywhere else, what came off this phone's
 * own order.
 */
export function useGone(): TakenOffItem[] {
  const { table } = useOrderBasket();
  return useTakenOff(table ? (table.cart?.takenOff ?? null) : null, table !== null);
}

/**
 * The note that says which items came off the order, and why, until the
 * guest closes it. On the bill it is in the bill's own flow. `float`: over
 * the menu on a phone, under the site's bar, so it is seen wherever the guest
 * is on the menu while the bill is down.
 */
export function TakenOffNote({ float = false, className = "" }: { float?: boolean; className?: string }) {
  const { t, locale } = useI18n();
  const gone = useGone();
  if (gone.length === 0) return null;
  const note = (
    <div className={`flex items-start gap-2 ${float ? "rounded-card border border-rule bg-card p-2 shadow-lg" : className}`} data-testid="taken-off-note" data-numbers={gone.map((item) => item.number).join(",")}>
      <Notice tone="alert" className="min-w-0 flex-1" data-testid="taken-off">
        {takenOffText(gone, t, locale)}
      </Notice>
      <IconButton label={t("close")} onClick={() => closeTakenOff(gone)} data-testid="taken-off-close">
        <CloseIcon className="size-4" />
      </IconButton>
    </div>
  );
  if (!float) return note;
  return <div className={`rise fixed inset-x-4 top-[calc(var(--site-bar,4rem)+0.75rem)] z-20 mx-auto max-w-md ${className}`}>{note}</div>;
}
