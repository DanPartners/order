import { DAY_AND_MONTH, formatPence } from "./format";
import { ordinary } from "./full-width";
import { busyKey, errorKey, type CopyKey } from "./i18n";
import type { AppliedPromo, Fulfilment, QuoteInput } from "./types";

/**
 * Promo codes at checkout (DAN-67). The shop makes them in Dan's dashboard;
 * the customer types one on the bill. The shop checks it and works out what
 * it takes off, on the food only, after the shop's own charges and discounts.
 * This page only words what the shop said.
 */

/** A refusal from the shop, with what it sent to word it: a code's first day, or its minimum. */
export type PromoRefusal = { code: string; details: Record<string, unknown> };

/**
 * The code as the shop keeps it: letters and numbers, in capitals. Spaces
 * typed by mistake are taken out. Null when it cannot be a code (3 to 20
 * letters and numbers), so the shop is not asked: a code that cannot exist is
 * one the shop would not recognise. Full-width letters are read as ordinary ones. Checked before it is put in
 * capitals, which would make "FI" of "ﬁ" and "SS" of "ß".
 */
export function promoCodeOf(typed: string): string | null {
  const code = ordinary(typed).replace(/\s+/g, "");
  return /^[A-Z0-9]{3,20}$/i.test(code) ? code.toUpperCase() : null;
}

/** What a code is remembered by: itself, however it was typed, or what was typed where it cannot be a code. */
export const codeTyped = (typed: string): string => promoCodeOf(typed) ?? typed.trim();

/** The bill a code was tried on: what is on it, and how it is had (DAN-211, text 27). */
export function billOf(lines: QuoteInput["lines"], way: string | null | undefined, addons: string[] = []): string {
  return JSON.stringify([lines, way ?? null, addons]);
}

/** The reason a code is not on the bill where the shop was never heard: no refusal of the shop's. */
export const UNCHECKED = "unchecked";

/** The code the shop, or a lost line, last kept off the bill, why, and on which bill. */
export type PromoOff = { typed: string; reason: string; bill: string };

/**
 * Whether the customer has been told why the code in the box is not on this bill: "Continue" then goes on without it. A
 * code the shop was never heard about is tried again.
 */
export function isSaid(off: PromoOff | null, typed: string, bill: string): boolean {
  return off !== null && off.typed === typed && off.bill === bill && off.reason !== UNCHECKED;
}

/**
 * Whether a code that came off is tried again by itself: it is still the one in the box, and the way or the dishes have
 * changed, so what was said of it may no longer be so. Not one the shop does not know, or one refused for too many tries:
 * only "Apply" or "Continue" tries those.
 */
export function triesAgain(off: PromoOff | null, typed: string, bill: string): off is PromoOff {
  return off !== null && off.typed === typed && off.bill !== bill && off.reason !== "promo_unknown" && off.reason !== "rate_limited";
}

/** A refusal about the code itself, or the tries at codes from here. */
export function isPromoRefusal(code: string): boolean {
  return code.startsWith("promo_");
}

/** Whether nobody can use the code any more: said as such of one that was on the bill (DAN-211, text 28). Any other refusal is about this order, and has its own words. */
export function isPromoOver(code: string): boolean {
  return ["promo_unknown", "promo_paused", "promo_ended", "promo_used_up"].includes(code);
}

/** "12 Dec 2026", or "2026年12月12日": the day a code starts, as the shop keeps it (YYYY-MM-DD). */
export function formatDay(day: string, locale: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(date.getTime())) return day;
  return new Intl.DateTimeFormat(locale === "zh-Hant" ? "zh-Hant-HK" : "en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(date).replace(DAY_AND_MONTH, "$1\u00a0");
}

const WAY_WORDS: Record<Fulfilment, CopyKey> = { collection: "promoWayCollection", delivery: "promoWayDelivery", eat_in: "promoWayEatIn" };

/**
 * Why the shop refused a code, in the customer's language, as the shop owner
 * agreed it (RK, 10 Dec 2026). `way`: how the order is had, for a code that
 * cannot be used for it. Too many tries is said as such here, where only a
 * code was being tried.
 */
export function promoRefusalText(refusal: PromoRefusal, t: (key: CopyKey) => string, locale: string, way: Fulfilment | null): string {
  const { code, details } = refusal;
  if (code === "promo_not_started") {
    const day = typeof details.startsOn === "string" ? details.startsOn : "";
    return t("promoNotStarted").replace("{date}", formatDay(day, locale));
  }
  if (code === "promo_below_minimum" && typeof details.minPence === "number") return t("promoMinimum").replace("{amount}", formatPence(details.minPence));
  if (code === "promo_wrong_way" && way) return t("promoWrongWay").replace("{way}", t(WAY_WORDS[way]));
  if (code === "rate_limited") return t("errPromoTries");
  if (code === UNCHECKED) return t("priceFailed");
  const key = errorKey(code);
  return key === "errGeneric" && isPromoRefusal(code) ? t("errPromoUnknown") : t(key);
}

/**
 * What to say when the shop refused the code as the order was sent: the
 * customer's own limit and a missing phone number have their own words; any
 * other refusal means the code has gone since the bill was worked out, so it
 * is taken off and the new total is to be checked.
 */
export function placeRefusalKey(code: string, details: Record<string, unknown> = {}): CopyKey {
  // No room for the order: worded by what the shop says is busy (DAN-265).
  if (code === "busy") return busyKey(details);
  if (code === "promo_used_by_you") return "errPromoUsedByYou";
  if (code === "promo_needs_phone") return "errPromoNeedsPhone";
  return isPromoRefusal(code) ? "promoGone" : errorKey(code);
}

/** "10%" for a percentage code; nothing for an amount off, whose line says it. `value`: hundredths of a percent. */
export function promoRate(promo: Pick<AppliedPromo, "kind" | "value">): string {
  return promo.kind === "percent" ? `${Number((promo.value / 100).toFixed(2))}%` : "";
}

/**
 * Whether two asks for the bill are for the same order: the same lines and
 * add-ons. Between them only the code changed, or what it is checked against
 * (the way of ordering, the phone number), so the customer stays on the step
 * they are on while the shop works the bill out again.
 */
export function sameOrder(a: QuoteInput, b: QuoteInput): boolean {
  return JSON.stringify([a.lines, a.addons ?? []]) === JSON.stringify([b.lines, b.addons ?? []]);
}

/** Whether only what the code is checked against changed: no figure on the bill changes, so the last one stays up. */
export function sameBill(a: QuoteInput, b: QuoteInput): boolean {
  return sameOrder(a, b) && (a.promoCode ?? null) === (b.promoCode ?? null);
}
