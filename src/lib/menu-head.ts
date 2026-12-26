import { formatPence } from "./format";
import type { CopyKey } from "./i18n";
import { deliveryAreaLine, paidBeforeStart, payWaysFor, type PayWay, type Way } from "./ordering";
import type { Locale } from "./storage";
import type { Ordering } from "./types";

/** A way to pay, as a sentence says it: "Pay online or at the counter." */
function payWords(pay: PayWay, way: Way, ordering: Ordering): CopyKey {
  if (pay === "card") return "headOnline";
  if (pay === "bank_transfer") return "headBank";
  if (way === "delivery") return "headCash";
  return paidBeforeStart(ordering, way) ? "headCounter" : "headLeaving";
}

/**
 * What a customer has to know before anything is on the bill (DAN-286), said
 * at the top of the menu: how the shop can be paid, what a delivery adds, the
 * least a delivery can come to, and that the prices include any VAT. For the
 * ways this visit may order; a menu that takes no order has its prices only.
 * Where collection and delivery are paid differently, each says its own. A
 * courier's price depends on the address, so no figure is given for it.
 */
export function menuHead(ordering: Ordering, ways: Way[], locale: Locale, t: (key: CopyKey) => string): string[] {
  const either = new Intl.ListFormat(locale === "zh-Hant" ? "zh-Hant" : "en-GB", { type: "disjunction" });
  const paid = ways.map((way) => ({ way, words: either.format(payWaysFor(ordering, way).map((pay) => t(payWords(pay, way, ordering)))) })).filter(({ words }) => words !== "");
  const same = paid.every(({ words }) => words === paid[0].words);
  const lines = same ? paid.slice(0, 1).map(({ words }) => t("headPay").replace("{ways}", words)) : paid.map(({ way, words }) => t("headPayFor").replace("{way}", t(way === "delivery" ? "wayDelivery" : "wayCollection")).replace("{ways}", words));
  lines.push(t("headVat"));
  if (!ways.includes("delivery")) return lines;
  const fee = ordering.deliveryFeePence ?? 0;
  if (ordering.deliveryQuoted) {
    lines.push(t("headDeliveryQuoted"));
    if (ordering.deliveryFreeOverPence != null) lines.push(t("headDeliveryFreeFrom").replace("{amount}", formatPence(ordering.deliveryFreeOverPence)));
  } else lines.push(fee > 0 ? t("headDelivery").replace("{amount}", formatPence(fee)) : t("headDeliveryFree"));
  const least = ordering.deliveryMinimumPence ?? 0;
  if (least > 0) lines.push(t("headMinimum").replace("{amount}", formatPence(least)));
  // Last, as it ends in the owner's own words (DAN-211, text 33).
  const area = deliveryAreaLine(ordering, t, locale);
  if (area) lines.push(area);
  return lines;
}
