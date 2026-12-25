/**
 * Which language a shop's page starts in (DAN-231): the choice made by hand at
 * this shop, then the one made last at any shop in this browser, then the
 * phone's first language, then English. Plain code, used by what the browser
 * keeps (`storage.ts`) and by the script that runs before the page is painted.
 */
import { MENU_LANGUAGES, readingOf, type MenuLanguage } from "./languages";
import type { Locale } from "./storage";
import { shopInScript } from "./theme";

/** `shop`: a shop's own record, followed by `:` and the shop. `last`: the choice made last, one for the whole browser. */
export const LANGUAGE_KEYS = { shop: "dan.customer.v1", last: "dan.customer.language.v1" } as const;

/** What the switch sets: the page's language, and a further language the menu's names are read in (DAN-137). */
export type Choice = { locale: Locale; reading: MenuLanguage | null };

/** A phone set to any kind of Chinese, Cantonese too, is given Traditional Chinese, the only Chinese these pages have. */
const CHINESE = /^(zh|yue)(?![a-z])/i;

export function deviceLocale(tag: string | undefined): Locale {
  return CHINESE.test(tag ?? "") ? "zh-Hant" : "en";
}

type Kept = { locale?: unknown; reading?: unknown; chosen?: unknown };
const asKept = (value: unknown): Kept | null => (value && typeof value === "object" ? (value as Kept) : null);
const choiceIn = (kept: Kept): Choice => ({ locale: kept.locale === "zh-Hant" ? "zh-Hant" : "en", reading: readingOf(kept.reading) });

/**
 * The choice made by hand at a shop, or none. `chosen` marks it. A record from
 * before the mark had `en` written into it with the basket, chosen or not: only
 * Traditional Chinese or a further language there was surely a tap.
 */
export function shopChoice(record: unknown): Choice | null {
  const kept = asKept(record);
  if (!kept || kept.chosen === false) return null;
  const choice = choiceIn(kept);
  return kept.chosen === true || choice.locale === "zh-Hant" || choice.reading ? choice : null;
}

/** The choice made last at any shop, or none. */
function lastChoice(record: unknown): Choice | null {
  const kept = asKept(record);
  return kept && (kept.locale === "en" || kept.locale === "zh-Hant") ? choiceIn(kept) : null;
}

/** The order of the four: this shop's, the last one's, the phone's, English. */
export function startChoice(shop: unknown, last: unknown, device: string | undefined): Choice {
  return shopChoice(shop) ?? lastChoice(last) ?? { locale: deviceLocale(device), reading: null };
}

/**
 * Runs in <head> before first paint, and says on `<html lang>` that the page
 * will be Traditional Chinese, so that the switch never shows the other
 * language chosen. It only sets that: the words come with React, after the
 * shop. The same rule as `startChoice`, written out again because it runs
 * before any of the site's code; a test holds the two together.
 */
export function languageBootScript(configuredShop: string | undefined, shared: string | undefined): string {
  return `(function(){try{${shopInScript(configuredShop, shared)}var g=function(k){try{var v=JSON.parse(localStorage.getItem(k)||"null");return v&&typeof v==="object"?v:null}catch(e){return null}},r=g(${JSON.stringify(
    LANGUAGE_KEYS.shop + ":",
  )}+s),l=g(${JSON.stringify(LANGUAGE_KEYS.last)}),n=navigator,z;if(r&&r.chosen!==false&&(r.chosen===true||r.locale==="zh-Hant"||${JSON.stringify(
    MENU_LANGUAGES,
  )}.indexOf(r.reading)>=0))z=r.locale==="zh-Hant";else if(l&&(l.locale==="en"||l.locale==="zh-Hant"))z=l.locale==="zh-Hant";else z=${CHINESE.toString()}.test((n.languages&&n.languages[0])||n.language||"");if(z)document.documentElement.lang="zh-Hant"}catch(e){}})()`;
}

export const LANGUAGE_BOOT_SCRIPT = languageBootScript(process.env.NEXT_PUBLIC_DAN_SHOP, process.env.NEXT_PUBLIC_DAN_ORDER_HOST);
