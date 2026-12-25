"use client";

import { useFreshStep } from "@/lib/fresh-step";
import { useI18n } from "@/lib/i18n";
import { alreadyKey } from "@/lib/sent-order";
import type { PublicOrder } from "@/lib/types";
import { Button, Notice } from "./ui";

/**
 * The shop has the order that was sent and never heard back about, and the
 * bill has been changed since (DAN-211, text 76): the customer sees it, or
 * sends the changed one too. Nothing goes by itself.
 *
 * It can come up where "Send order" was, under a finger that has just pressed
 * that, so it takes no press in its first half second, as that button does
 * (DAN-263). "See my order" is the lower one, where a second tap lands: it
 * sends nothing.
 */
export function FirstOrder({ order, busy, onSee, onAlso }: { order: PublicOrder; busy: boolean; onSee: () => void; onAlso: () => void }) {
  const { t } = useI18n();
  const fresh = useFreshStep("pay");
  const press = (act: () => void) => () => {
    if (fresh.takes()) act();
  };
  const closed = fresh.closed ? "pointer-events-none" : "";
  return (
    <div className="space-y-2 px-clear-5 pb-3.5" data-testid="first-order">
      <Notice tone="alert">{t(alreadyKey(order))}</Notice>
      <Button type="button" variant="line" className={`w-full ${closed}`} disabled={busy} onClick={press(onAlso)} data-testid="send-too">
        {t("sendThisToo")}
      </Button>
      <Button type="button" variant="accent" className={`w-full ${closed}`} disabled={busy} onClick={press(onSee)} data-testid="see-first-order">
        {t("seeMyOrder")}
      </Button>
    </div>
  );
}
