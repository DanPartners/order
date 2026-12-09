"use client";

import { useEffect, useSyncExternalStore } from "react";
import { call } from "./api";
import { primaryName, secondaryName } from "./format";
import { useLocal, writeLocal, type Locale } from "./storage";
import type { Menu } from "./types";
import { MENU_LANGUAGES, type MenuLanguage } from "./languages";
import { useShop } from "./use-shop";

/**
 * The menu's names in more languages (RK, 9 Dec 2026, DAN-137), on Dan Pro.
 * The shop publishes them in its dashboard; the guest picks one here. Only
 * names are translated: sections, items, options, choices and add-ons. The
 * page's own words stay in English, or in Traditional Chinese for a guest
 * reading Simplified Chinese. A name with no translation is shown as the
 * page shows it anyway. The bill, the order page and everything after keep
 * the shop's English and Chinese names, as the kitchen sees them.
 */
export { MENU_LANGUAGES, readingOf, type MenuLanguage } from "./languages";

/** Each language in its own words, for the picker. */
export const OWN_NAME: Record<MenuLanguage, string> = {
  zh_hans: "简体中文",
  ja: "日本語",
  ko: "한국어",
  es: "Español",
  fr: "Français",
  de: "Deutsch",
  it: "Italiano",
  pt: "Português",
  pl: "Polski",
  ro: "Română",
};

/** The language's tag, for the browser to pick the right font and words. */
export const TAG: Record<MenuLanguage, string> = {
  zh_hans: "zh-Hans",
  ja: "ja",
  ko: "ko",
  es: "es",
  fr: "fr",
  de: "de",
  it: "it",
  pt: "pt-PT",
  pl: "pl",
  ro: "ro",
};

/** The page's own words for a reading language: Traditional Chinese for Simplified, English for the rest. */
export function pageLocale(language: MenuLanguage): Locale {
  return language === "zh_hans" ? "zh-Hant" : "en";
}

/** What the cloud calls each name on the menu. */
export const refs = {
  category: (id: string) => `category/${id}`,
  item: (id: string) => `item/${id}`,
  option: (itemId: string, groupId: string) => `option/${itemId}/${groupId}`,
  choice: (itemId: string, groupId: string, choiceId: string) => `choice/${itemId}/${groupId}/${choiceId}`,
  addon: (id: string) => `addon/${id}`,
};

export type Names = ReadonlyMap<string, string>;
const NONE: Names = new Map();

/**
 * A name as the guest reads it: the translation with the English name under
 * it, or, with none, the shop's names as the page shows them. `lang` is set
 * on a translation only.
 */
export type Shown = { primary: string; secondary: string; lang?: string };

export function shownName(nameEn: string, nameZh: string, locale: Locale, reading: MenuLanguage | null, names: Names, ref: string): Shown {
  const translated = reading ? names.get(ref) : undefined;
  if (reading && translated) {
    const english = nameEn || nameZh;
    return { primary: translated, secondary: english === translated ? "" : english, lang: TAG[reading] };
  }
  return { primary: primaryName(nameEn, nameZh, locale), secondary: secondaryName(nameEn, nameZh, locale) };
}

/** The languages the shop offers guests, in Dan's order. None from a cloud from before them, or on Dan Basic. */
export async function loadMenuLanguages(options?: Parameters<typeof call>[2]): Promise<MenuLanguage[]> {
  try {
    const data = await call<{ menuLanguages: string[] }>("query { menuLanguages }", {}, options);
    return MENU_LANGUAGES.filter((code) => data.menuLanguages.includes(code));
  } catch {
    return [];
  }
}

/** The published names in a language, by what they name. None if the cloud cannot say. */
export async function loadMenuNames(language: MenuLanguage, options?: Parameters<typeof call>[2]): Promise<Names> {
  try {
    const data = await call<{ menuNames: { ref: string; name: string }[] }>(
      "query($l: MenuLanguage!) { menuNames(language: $l) { ref name } }",
      { l: language },
      options,
    );
    return new Map(data.menuNames.map((entry) => [entry.ref, entry.name]));
  } catch {
    return NONE;
  }
}

/* The languages and names, loaded once for each menu the site loads. */
type Loaded = { menu: Menu | null; offered: MenuLanguage[]; language: MenuLanguage | null; names: Names };
let loaded: Loaded = { menu: null, offered: [], language: null, names: NONE };
const listeners = new Set<() => void>();
let asking: { menu: Menu; language: MenuLanguage | null } | null = null;

function set(next: Loaded) {
  loaded = next;
  for (const listener of listeners) listener();
}

async function load(menu: Menu, wanted: MenuLanguage | null) {
  if (asking && asking.menu === menu && asking.language === wanted) return;
  asking = { menu, language: wanted };
  const offered = loaded.menu === menu ? loaded.offered : await loadMenuLanguages();
  const language = wanted && offered.includes(wanted) ? wanted : null;
  const names = language ? (loaded.menu === menu && loaded.language === language ? loaded.names : await loadMenuNames(language)) : NONE;
  // A newer menu or choice may have been asked for meanwhile: that one wins.
  if (asking?.menu !== menu || asking.language !== wanted) return;
  set({ menu, offered, language, names });
}

/**
 * The languages the guest can pick, the one they read in (none if the shop
 * no longer offers it), and its names.
 */
export function useMenuReading(): { offered: MenuLanguage[]; reading: MenuLanguage | null; names: Names } {
  const state = useShop();
  const { reading } = useLocal();
  const menu = state.status === "ready" ? state.menu : null;
  useEffect(() => {
    if (menu) void load(menu, reading);
  }, [menu, reading]);
  const current = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => loaded,
    () => loaded,
  );
  const live = current.menu === menu ? current : { offered: [], language: null, names: NONE };
  return { offered: live.offered, reading: live.language === reading ? live.language : null, names: live.language === reading ? live.names : NONE };
}

/** The guest picks a language: English or Traditional Chinese, or one the shop offers. */
export function chooseLanguage(choice: Locale | MenuLanguage) {
  if (choice === "en" || choice === "zh-Hant") writeLocal({ locale: choice, reading: null });
  else writeLocal({ locale: pageLocale(choice), reading: choice });
}

/**
 * Names a section, item, option, choice or add-on for the guest: `ref` is
 * what the cloud calls it (`refs`). The line under a translation is the
 * English name, so it is not set in the Chinese font (`secondaryZh`).
 */
export function useMenuNames() {
  const { locale } = useLocal();
  const { reading, names } = useMenuReading();
  return (nameEn: string, nameZh: string, ref: string) => shownName(nameEn, nameZh, locale, reading, names, ref);
}

/** The class for the line under a name: the Chinese font, unless it is the English name under a translation. */
export function secondaryZh(shown: Shown): string {
  return shown.lang ? "" : "font-zh";
}
