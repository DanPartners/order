"use client";

import { useI18n } from "@/lib/i18n";
import { takenOffText, type TakenOffItem } from "@/lib/serving";
import { closeTakenOff, useTakenOff } from "@/lib/taken-off";
import { useExit } from "@/lib/use-exit";
import { useOrderBasket } from "@/lib/use-order-basket";
import { Collapse } from "@/stageshow/kit/motion/Collapse";
import { CloseIcon, IconButton, Notice } from "./ui";

/**
 * What this visit has still to be told came off its order because it is no
 * longer served at this time of day (DAN-166). At a table, what the shop says
 * came off the table's shared cart; anywhere else, what came off this phone's
 * own order.
 */
export function useGone(): TakenOffItem[] {
  const { table, basket } = useOrderBasket();
  return useTakenOff(table ? (table.cart?.takenOff ?? null) : null, table !== null, table?.cart ? basket.length : null);
}

/**
 * The note that says which items came off the order, and why, until the
 * guest closes it. On the bill it is in the bill's own flow. `float`: over
 * the menu on a phone, under the site's bar, so it is seen wherever the guest
 * is on the menu while the bill is down. `withDishes`: in a bill that has
 * dishes, which is not the order that was not sent (DAN-261).
 */
export function TakenOffNote({ float = false, withDishes = false, className = "" }: { float?: boolean; withDishes?: boolean; className?: string }) {
  const { t, locale } = useI18n();
  const all = useGone();
  const now = withDishes ? all.filter((item) => !item.unsent) : all;
  // Kept while its note leaves.
  const { shown, leaving } = useExit(now.length > 0 ? now : null, now.map((item) => item.number).join(","), float ? 200 : 600);
  if (!shown) return null;
  const gone = shown;
  const note = (
    <div className={`flex items-start gap-2 ${float ? "rounded-tile bg-card p-1.5 shadow-float" : className}`} inert={leaving || undefined} data-testid="taken-off-note" data-numbers={gone.map((item) => item.number).join(",")}>
      <Notice tone="alert" className="min-w-0 flex-1" data-testid="taken-off">
        {takenOffText(gone, t, locale)}
      </Notice>
      <IconButton label={t("close")} onClick={() => closeTakenOff(gone)} data-testid="taken-off-close">
        <CloseIcon className="size-4" />
      </IconButton>
    </div>
  );
  if (!float) return <Collapse open={!leaving}>{note}</Collapse>;
  // Where it floats is the menu's to say: it shares that place with the table's refused orders (DAN-276).
  return (
    <div data-leaving={leaving || undefined} className={`rise ${className}`}>
      {note}
    </div>
  );
}
