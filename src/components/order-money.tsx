"use client";

import { useState } from "react";
import { formatPence } from "@/lib/format";
import { useI18n, type CopyKey } from "@/lib/i18n";
import { changedWhen, changeWords, fill, moneyBack, shopChanges, type ShopChanges, type ToldChange } from "@/lib/money";
import type { PublicOrder } from "@/lib/types";
import { Collapse } from "@/stageshow/kit/motion/Collapse";
import { Notice } from "./ui";

/*
 * What the order's page says of money once it is paid (DAN-273). The rules of
 * which sentence is said are in `lib/money.ts`.
 */

const LINE_ID = { refund: "order-refund", transfer: "order-give-back", counter: "order-give-back-counter" } as const;

/** What goes back for a cancelled or turned-down order: one block, a line for each way it goes. */
export function GiveBack({ order }: { order: PublicOrder }) {
  const { t } = useI18n();
  const lines = moneyBack(order);
  return (
    <Collapse open={lines.length > 0} className="grid-cols-1">
      {lines.length > 0 ? (
        <div className="pt-4">
          <Notice>
            {lines.map((line) => (
              <span key={line.kind} className="block not-first:mt-2" data-testid={LINE_ID[line.kind]} data-refund={line.kind === "refund" ? (order.refund ?? "asked") : undefined}>
                {line.pence === null ? t(line.key) : fill(t(line.key), { sum: formatPence(line.pence) })}
              </span>
            ))}
          </Notice>
        </div>
      ) : null}
    </Collapse>
  );
}

/** The two sentences about the sum still between the shop and the customer. Chinese takes no space between them. */
function dueWords(due: NonNullable<ShopChanges["due"]>, locale: string, t: (key: CopyKey) => string): string {
  return [fill(t(due.key), { sum: formatPence(due.pence) }), t("changeSettled")].join(locale === "zh-Hant" ? "" : " ");
}

/**
 * What the shop changed since the order was paid, under how it was paid. A
 * change that arrives on the open page is also read out, once: what was
 * already there when the page came is left for the reader to find.
 */
export function OrderChanges({ order, phone }: { order: PublicOrder; phone: string }) {
  const { t, locale } = useI18n();
  const [now] = useState(() => Date.now());
  const told = shopChanges(order);
  // Undefined until the cloud has said: an order just sent is handed over without them.
  const count = order.changes?.length;
  const [heard, setHeard] = useState({ count, said: "" });

  const lead = (change: ToldChange) => fill(t("changedAt"), { time: changedWhen(change.at, locale, now) });
  const sums = (shown: ShopChanges) => fill(t("changePaidTotal"), { paid: formatPence(shown.paidPence), total: formatPence(shown.totalPence) });

  if (count !== heard.count) {
    const latest = heard.count !== undefined && count !== undefined && count > heard.count ? told?.changes.at(-1) : undefined;
    const said = told && latest ? [lead(latest), ...changeWords(latest, locale, t), sums(told), ...(told.due ? [dueWords(told.due, locale, t)] : [])].join(" ") : "";
    setHeard({ count, said });
  }

  // With no number the sentence names none, and there is nothing to split.
  const [before, after] = t("changeDisagree").split("{phone}");

  return (
    <>
      {/* There before it has anything to say, so that what arrives is announced. */}
      <p className="sr-only" role="status" aria-live="polite" data-testid="order-changes-said">
        {heard.said}
      </p>
      <Collapse open={told !== null} className="grid-cols-1">
        {told ? (
          <div className="pt-4">
            <section className="card space-y-3 p-5 break-words" data-testid="order-changes">
              {told.changes.map((change, index) => (
                <div key={index} data-testid="order-change">
                  <p className="font-semibold">{lead(change)}</p>
                  <ul className="mt-1">
                    {changeWords(change, locale, t).map((words, line) => (
                      <li key={line}>{words}</li>
                    ))}
                  </ul>
                </div>
              ))}
              <div className="border-t border-dashed border-tint-3 pt-3">
                <p data-testid="order-changes-total">{sums(told)}</p>
                <p className="mt-1">
                  {before}
                  {after === undefined ? null : (
                    <>
                      {/* The number is a short word in a line of text: its touch reaches further than its letters. */}
                      <a href={`tel:${phone.replace(/\s/g, "")}`} className="relative whitespace-nowrap font-semibold underline after:absolute after:inset-x-0 after:-inset-y-3">
                        {phone}
                      </a>
                      {after}
                    </>
                  )}
                </p>
              </div>
              <Collapse open={told.due !== null}>
                {told.due ? (
                  <p className="notice-strong rounded-tile px-3.5 py-3" data-testid="order-changes-due">
                    {dueWords(told.due, locale, t)}
                  </p>
                ) : null}
              </Collapse>
            </section>
          </div>
        ) : null}
      </Collapse>
    </>
  );
}
