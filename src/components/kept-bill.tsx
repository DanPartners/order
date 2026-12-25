"use client";

import { photoUrl } from "@/lib/api";
import type { BasketLine } from "@/lib/basket";
import { amountLabel, formatPence, primaryName, secondaryName, signedPence } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { keptPrices } from "@/lib/kept-bill";
import type { Addon } from "@/lib/types";

/**
 * The dishes a customer chose, on the bill of a shop that takes no orders
 * (DAN-211, text 70): each drawn as the first step draws it, to read, with
 * nothing to press, and a word that they are kept on this phone.
 */
export function KeptBill({ lines, addons, differs }: { lines: BasketLine[]; addons: Addon[]; differs: boolean }) {
  const { t, locale } = useI18n();
  const { each, total } = keptPrices(lines, addons, differs);
  return (
    <div className="pt-3">
      <p className="type-hint text-ink-soft">{t("dishesKept")}</p>
      {/* The role: without it Safari stops reading a list with no bullets as one. */}
      <ul role="list" className="mt-2">
        {lines.map((line, at) => {
          const { item, qty } = line;
          const thumb = photoUrl(item.photo, "thumb");
          const other = secondaryName(item.nameEn, item.nameZh, locale);
          const { pence, extras } = each[at];
          return (
            <li key={line.key} className="flex gap-3 py-2.5">
              {thumb ? (
                // eslint-disable-next-line @next/next/no-img-element -- sized by the cloud already
                <img src={thumb} alt="" className="h-[3.25rem] w-11 shrink-0 rounded-small object-cover" />
              ) : (
                <span aria-hidden className="grid h-[3.25rem] w-11 shrink-0 place-items-center rounded-small bg-accent-tint font-display text-lg text-accent-tint-ink tabular-nums">
                  {item.number}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-3">
                  <span className="min-w-0 leading-snug font-semibold">{primaryName(item.nameEn, item.nameZh, locale)}</span>
                  {pence === null ? null : (
                    <span className="shrink-0 font-display tabular-nums" data-testid="kept-price">
                      {formatPence(pence)}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 flex items-end gap-x-3">
                  <span className="min-w-0 flex-1">
                    {other ? <span className="block font-zh type-hint text-ink-soft">{other}</span> : null}
                    {line.choices.length > 0 ? <span className="block type-hint text-ink-soft">{line.choices.map((choice) => primaryName(choice.nameEn, choice.nameZh, locale)).join(" · ")}</span> : null}
                    {extras.map(({ addon, amountPence }) => (
                      <span key={addon.id} className="block type-hint text-ink-soft">
                        + {primaryName(addon.nameEn, addon.nameZh, locale)} {amountPence === null ? amountLabel(addon) : signedPence(amountPence)}
                      </span>
                    ))}
                  </span>
                  {/* How many, where the first step has its count between the buttons. */}
                  <span className="shrink-0 font-display tabular-nums" data-testid="kept-qty">
                    × {qty}
                  </span>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {total === null ? null : (
        <p className="mt-2.5 flex items-baseline justify-between gap-4 bill-rule pt-3" data-testid="kept-total">
          <span className="text-ink-soft">{t("total")}</span>
          <span className="type-figure">{formatPence(total)}</span>
        </p>
      )}
    </div>
  );
}
