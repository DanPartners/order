"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { seatClosed, useSeat, useTableClosed } from "@/lib/table";
import { forgetLatest } from "@/lib/placed";
import { giveUpTablePayment, useTableCart } from "@/lib/table-cart";
import type { PublicOrder } from "@/lib/types";
import { ArrowIcon, LinkButton, Notice } from "./ui";

/**
 * How a press that gives a table's payment up stands. What it said of a bank
 * still at work goes with the shop's word that the bank has answered
 * (DAN-211, text 05).
 */
export function useStopping<State extends string>(atBank: boolean) {
  const [state, setState] = useState<State | null>(null);
  const [was, setWas] = useState(atBank);
  if (was !== atBank) {
    setWas(atBank);
    if (!atBank && state === "bank") setState(null);
  }
  return [state, setState] as const;
}

/**
 * At a table (DAN-145), the table's cart waits for the payment, and the guest
 * paying can go back to the bill instead: the shop cancels the payment and the
 * cart is as it was on every phone. If it went through after all, the bill is
 * told (`onPaidAfterAll`). `timeUp`: a payment not made in time (5 minutes)
 * lapsed, and says so. `taken`: Stripe has the payment, so there is no going back. While the shop says the
 * bank is still working on the table's payment, that is said here too.
 */
export function TablePaymentBack({ token, table, timeUp, taken, onBack, onPaidAfterAll }: { token: string; table: string; timeUp: boolean; taken: boolean; onBack: () => void; onPaidAfterAll: (order: PublicOrder | null) => void }) {
  const { t } = useI18n();
  const atBank = Boolean(useTableCart(table)?.paymentAtBank);
  // Going back to the bill from a table's payment: on its way, or why it did not.
  const [back, setBack] = useStopping<"busy" | "bank" | "failed" | "paid">(atBank);
  const seat = useSeat();
  const closed = useTableClosed();
  // Its time ran out at a table that has closed: there is no bill of the table's to go back to (DAN-274).
  useEffect(() => {
    if (timeUp && closed) onBack();
  }, [timeUp, closed, onBack]);
  const goBack = async () => {
    if (back === "busy") return;
    setBack("busy");
    const found = await giveUpTablePayment(table, token);
    // Given up, or lapsed: either way the cart is back on the bill.
    if (found.kind === "back" || found.kind === "lapsed") {
      // Given up by the guest, who knows it: the menu keeps no line for it (DAN-276).
      forgetLatest(token);
      return onBack();
    }
    if (found.kind === "paid") {
      // Stamped here too.
      setBack("paid");
      return onPaidAfterAll(found.order);
    }
    // The table is closed: as when the phone hears of it, the bill is put away and the menu says so (DAN-274).
    if (found.kind === "closed") {
      if (!seat || seat.token === table) seatClosed();
      return onBack();
    }
    setBack(found.why);
  };
  return (
    <div className="mt-4" data-testid="pay-table-back">
      {timeUp ? (
        <Notice tone="warn" className="mb-2" data-testid="pay-lapsed">
          {t("payLapsed")}
        </Notice>
      ) : null}
      {back !== "paid" && (atBank || back === "bank") ? (
        <Notice tone="warn" className="mb-2" data-testid="pay-at-bank">
          {t("payAtBank")}
        </Notice>
      ) : null}
      {back === "failed" ? (
        <Notice tone="alert" className="mb-2" data-testid="pay-back-failed">
          {t("payNotStopped")}
        </Notice>
      ) : null}
      {back === "paid" ? (
        <Notice tone="ok" className="mb-2">
          {t("errAlreadyPaid")}
        </Notice>
      ) : (
        <LinkButton busy={back === "busy"} working={t("backToBillWorking")} disabled={taken} onClick={() => void goBack()} data-testid="pay-back-to-bill">
          <ArrowIcon back />
          {t("backToBill")}
        </LinkButton>
      )}
    </div>
  );
}
