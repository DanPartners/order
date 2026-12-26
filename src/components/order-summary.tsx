"use client";

import { primaryName } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { BillRow } from "@/lib/bill";
import type { Shop } from "@/lib/types";
import { Figure } from "./rolling";

/** A row of the bill. No amount: the shop is still working it out, or a courier's price has not been asked for. */
export type SummaryRow = Omit<BillRow, "amount"> & { amount: string | null };

/**
 * What the customer is about to agree to (DAN-286), on the step that places
 * the order and above everything that does it, a phone wallet's button too:
 * each item and charge, the total, who sells it, and that placing the order
 * means paying. `total`: null while it is not known. `freshFood`: the shop
 * sells food, which cannot be cancelled once it is accepted.
 */
export function OrderSummary({ shop, rows, total, free, freshFood, children }: { shop: Shop; rows: SummaryRow[]; total: string | null; free: boolean; freshFood: boolean; children?: React.ReactNode }) {
  const { t, locale } = useI18n();
  return (
    <section className="pt-6" aria-labelledby="order-summary-title" data-testid="order-summary">
      <h3 id="order-summary-title" className="type-sub">
        {t("yourOrder")}
      </h3>
      <ul className="mt-2">
        {rows.map((row, at) => (
          <li key={at} className="flex items-start justify-between gap-3 py-1" data-testid="summary-row">
            <span className="min-w-0">
              {row.label}
              {row.notes.length > 0 ? <span className="block type-hint text-ink-soft">{row.notes.join(" · ")}</span> : null}
            </span>
            <span className="shrink-0 font-display">
              <Figure value={row.amount} align="end" />
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-1 flex items-baseline justify-between gap-3 bill-rule pt-2 font-semibold" data-testid="summary-total">
        <span>{t("total")}</span>
        <span className="shrink-0 font-display">
          <Figure value={total} align="end" />
        </span>
      </p>
      <div className="mt-3 space-y-1.5 type-hint text-ink-soft">
        {shop.demo ? (
          <p data-testid="summary-seller">{t("demoNoSale")}</p>
        ) : (
          <>
            <p data-testid="summary-seller">
              {[t("buyingFrom").replace("{shop}", primaryName(shop.name, shop.nameZh, locale)), ...(total !== null && !free ? [t("agreeToPay").replace("{amount}", total)] : [])].join(locale === "en" ? " " : "")}
            </p>
            {freshFood ? <p data-testid="summary-fresh">{t("freshFood")}</p> : null}
          </>
        )}
        {children}
      </div>
    </section>
  );
}
