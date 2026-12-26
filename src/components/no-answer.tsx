"use client";

import { Phone } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { Shop } from "@/lib/types";
import { buttonClass } from "./button-style";
import { Notice } from "./ui";

export const callHref = (phone: string) => `tel:${phone.replace(/\s/g, "")}`;

/**
 * Neither the live channel nor the ordinary way has said for ten seconds how
 * the order stands (RK, 24 Dec 2026, DAN-259). It is with the shop, and the
 * shop can be called. The page goes on asking: this goes with the next answer.
 */
export function NoAnswer({ shop }: { shop: Shop }) {
  const { t } = useI18n();
  return (
    <Notice tone="warn" data-testid="order-no-answer">
      {t("orderNoAnswer")}
      {shop.phone ? (
        <a className="mt-1 flex min-h-control w-fit items-center font-medium underline underline-offset-4" href={callHref(shop.phone)}>
          {/* The number stays whole. */}
          <span>
            {t("callShop")} <span className="whitespace-nowrap tabular-nums">{shop.phone}</span>
          </span>
        </a>
      ) : null}
    </Notice>
  );
}

/** The shop's number, as a button that calls it. */
export function CallShop({ phone }: { phone: string }) {
  const { t } = useI18n();
  return (
    <a className={buttonClass("line", "w-full py-2")} href={callHref(phone)} data-testid="call-shop">
      {/* The number stays whole; on a narrow phone it takes the line under the words, which keep the phone beside them. */}
      <span>
        <Phone className="mr-2 inline size-4 align-[-0.125em]" aria-hidden />
        {t("callShop")} <span className="whitespace-nowrap tabular-nums">{phone}</span>
      </span>
    </a>
  );
}
