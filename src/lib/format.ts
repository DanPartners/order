const gbp = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });

export function formatPence(pence: number): string {
  return gbp.format(pence / 100);
}

/**
 * An order's number as the customer sees it, always at least four digits:
 * #0001, #0023, #9999, then #10000 (DAN-149). The cloud keeps the plain
 * number; only the page pads it.
 */
export function orderLabel(number: number): string {
  return `#${String(number).padStart(4, "0")}`;
}

/** The name in the reader's language, or the only name there is. */
export function primaryName(nameEn: string, nameZh: string, locale: string) {
  return (locale === "zh-Hant" ? nameZh : nameEn) || nameEn || nameZh;
}

/** An allergen's name: the law's, always in English, and on a page in Chinese with the Chinese before it on the same line (DAN-309). */
export const lawName = ({ nameEn, nameZh }: { nameEn: string; nameZh: string }, locale: string) => (locale === "zh-Hant" ? `${nameZh}\u00a0${nameEn}` : nameEn);

/** The name in the other language. Empty when there is only one name. */
export function secondaryName(nameEn: string, nameZh: string, locale: string) {
  if (nameEn === nameZh || !nameEn || !nameZh) return "";
  return locale === "zh-Hant" ? nameEn : nameZh;
}

export function formatTime(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale === "zh-Hant" ? "zh-Hant-HK" : "en-GB", {
    timeZone: "Europe/London",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
}

/** The space between a day and its month, where a line does not end: "30 Nov". */
export const DAY_AND_MONTH = /^(\d{1,2}) /;

/** What something is, and what is said of it, in the language's own colon: "Allergens: Milk", 「致敏原：奶」. */
export const labelled = (what: string, said: string, locale: string) => `${what}${locale === "zh-Hant" ? "：" : ": "}${said}`;

/** Between two sentences, or two parts of one: a space in English, nothing in Chinese. */
export const gap = (locale: string) => (locale === "zh-Hant" ? "" : " ");

const HAN = /[\u3400-\u9fff]/;
const LATIN = /[!-~]/;

/**
 * A sentence with what somebody typed put in it, a name or an address: in
 * Chinese one in Latin letters stands clear of the characters beside it, and
 * one that ends in a full stop of its own does not end the sentence twice.
 */
export function fillIn(words: string, parts: Record<string, string>): string {
  return words.replace(/\{(\w+)\}/g, (mark: string, name: string, at: number) => {
    if (parts[name] === undefined) return mark;
    const before = words[at - 1] ?? "";
    const after = words[at + mark.length] ?? "";
    const typed = /[.。]/.test(after) ? parts[name].replace(/[.。]+$/, "") : parts[name];
    return `${HAN.test(before) && LATIN.test(typed[0] ?? "") ? " " : ""}${typed}${HAN.test(after) && LATIN.test(typed[typed.length - 1] ?? "") ? " " : ""}`;
  });
}

/** A day and time in London, as a bill shows it: "30 Nov 2026, 18:42". */
export function formatDateTime(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale === "zh-Hant" ? "zh-Hant-HK" : "en-GB", {
    timeZone: "Europe/London",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso)).replace(DAY_AND_MONTH, "$1\u00a0");
}

/** A true minus (DAN-301): as wide as a plus, where a hyphen is a third shorter. For what is read, never for what is sent. */
const MINUS = "\u2212";

/** An amount that may take off: "£1.20", "−£2.00". */
export function signedPence(pence: number): string {
  return pence < 0 ? `${MINUS}${formatPence(-pence)}` : formatPence(pence);
}

/** A price change as a menu shows it: "+£1.50", "−£0.50", and nothing for no change. */
export function plusPence(pence: number): string {
  return pence === 0 ? "" : pence < 0 ? `${MINUS}${formatPence(-pence)}` : `+${formatPence(pence)}`;
}

/** An add-on's own amount, before it is applied: "+10%", "−£1.00". `value` is pence, or hundredths of a percent. */
export function amountLabel(addon: { kind: "fixed" | "percent"; value: number }): string {
  const sign = addon.value < 0 ? MINUS : "+";
  return addon.kind === "percent" ? `${sign}${Number((Math.abs(addon.value) / 100).toFixed(2))}%` : `${sign}${formatPence(Math.abs(addon.value))}`;
}
