"use client";

import { primaryName } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { useShop } from "@/lib/use-shop";
import { Filled, NoticeLink, TextLink } from "./text-link";

/**
 * Who uses what the customer types, and where to read how (DAN-286): beside
 * every field that asks for a name, a number or a note. A demo has no shop
 * behind it, so it asks that nothing real is typed.
 */
export function DetailsUse({ booking = false, className = "" }: { booking?: boolean; className?: string }) {
  const { t, locale } = useI18n();
  const state = useShop();
  if (state.status !== "ready") return null;
  const { shop } = state;
  return (
    <p className={`type-hint text-ink-soft ${className}`} data-testid={booking ? "book-privacy" : "details-use"}>
      {shop.demo ? t("demoDetails") : t(booking ? "bookPrivacy" : "detailsUseOrder").replace("{shop}", primaryName(shop.name, shop.nameZh, locale))} <NoticeLink demo={shop.demo} />
    </p>
  );
}

/** The notices of the companies that take a payment: Stripe's, and Square's for someone with no Square account. */
const TAKEN_BY = {
  stripe: { words: "stripeTakes", notice: "https://stripe.com/gb/privacy" },
  square: { words: "squareTakes", notice: "https://squareup.com/gb/en/legal/general/privacy-no-account" },
} as const;

/** Beside a payment form (DAN-286): the company behind it takes the payment, under a notice of its own. */
export function PaymentUse({ by, className = "" }: { by: keyof typeof TAKEN_BY; className?: string }) {
  const { t } = useI18n();
  const { words, notice } = TAKEN_BY[by];
  return (
    <p className={`type-hint text-ink-soft ${className}`} data-testid="payment-use">
      <Filled
        words={t(words)}
        parts={{
          notice: (
            <TextLink href={notice} away>
              {t("privacyNotice")}
            </TextLink>
          ),
        }}
      />
    </p>
  );
}
