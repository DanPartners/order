"use client";

import { useState } from "react";
import { ApiError, loadOrder } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { forgetLatest } from "@/lib/placed";
import { cancelTablePayment, useTableCart, whyNotStopped } from "@/lib/table-cart";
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
  const goBack = async () => {
    if (back === "busy") return;
    setBack("busy");
    try {
      await cancelTablePayment(table);
      // Given up by the guest, who knows it: the menu keeps no line for it (DAN-276).
      forgetLatest(token);
      onBack();
      return;
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "error";
      if (code === "already_paid" || code === "not_paying") {
        // Ended already: paid (stamped here too) or lapsed (back to the bill).
        const now = await loadOrder(token).catch(() => null);
        if (now?.status === "expired") {
          forgetLatest(token);
          onBack();
          return;
        }
        if (code === "already_paid" || (now && now.status !== "awaiting_payment")) {
          setBack("paid");
          onPaidAfterAll(now);
          return;
        }
      }
      setBack(whyNotStopped(error));
    }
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
        <LinkButton disabled={back === "busy" || taken} onClick={() => void goBack()} data-testid="pay-back-to-bill">
          <ArrowIcon back />
          {t("backToBill")}
        </LinkButton>
      )}
    </div>
  );
}
