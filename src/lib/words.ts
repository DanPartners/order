/**
 * The shop's own words (DAN-56): what it calls its catalog and the things in
 * it, what an order is going through before it is ready, and whether
 * customers confirm the allergens before ordering. One system serves every
 * kind of shop, so the copy never hard-codes a restaurant's words.
 */

export type Words = {
  catalogEn: string;
  catalogZh: string;
  itemEn: string;
  itemZh: string;
  itemsEn: string;
  itemsZh: string;
  preparingEn: string;
  preparingZh: string;
  allergenCheck: boolean;
  custom: boolean;
};

/** The fields to ask the shop's public API for. */
export const WORDS_FIELDS = "catalogEn catalogZh itemEn itemZh itemsEn itemsZh preparingEn preparingZh allergenCheck custom";

/** A restaurant's words: what a shop server that does not know `words` yet means. */
export const RESTAURANT_WORDS: Words = {
  catalogEn: "Menu",
  catalogZh: "餐牌",
  itemEn: "Dish",
  itemZh: "菜式",
  itemsEn: "Dishes",
  itemsZh: "菜式",
  preparingEn: "Being cooked",
  preparingZh: "製作中",
  allergenCheck: true,
  custom: false,
};

const TEXT_KEYS = ["catalogEn", "catalogZh", "itemEn", "itemZh", "itemsEn", "itemsZh", "preparingEn", "preparingZh"] as const;

/**
 * What the shop sent, made safe to print: a missing or empty word is the
 * restaurant's, and anything but an explicit `false` leaves the allergen
 * check on (the conservative side). No words at all: the restaurant's.
 */
export function normalizeWords(raw: unknown): Words {
  if (!raw || typeof raw !== "object") return RESTAURANT_WORDS;
  const given = raw as Record<string, unknown>;
  const words = { ...RESTAURANT_WORDS };
  for (const key of TEXT_KEYS) {
    const value = given[key];
    if (typeof value === "string" && value.trim()) words[key] = value.trim().slice(0, 40);
  }
  words.allergenCheck = given.allergenCheck !== false;
  words.custom = given.custom === true;
  return words;
}

/** Whether checkout shows the allergen check and requires it. */
export function needsAllergenCheck(words: Words): boolean {
  return words.allergenCheck;
}

/** The first letter lower-cased in English, unless the word opens with a capitalised abbreviation ("TV sets"). */
function lowerFirst(word: string): string {
  if (/^[A-Z]{2}/.test(word)) return word;
  return word.charAt(0).toLowerCase() + word.slice(1);
}

/** The first letter capitalised in English. */
function upperFirst(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

const PLACEHOLDER = /\{(catalog|item|items|preparing|Catalog|Item|Items|Preparing)\}/g;

/**
 * Fills `{item}`, `{items}`, `{catalog}` and `{preparing}` in a piece of copy
 * with the shop's words in this language. Capitalised placeholders (`{Item}`)
 * give the word as the shop wrote it, with its first letter capitalised; the
 * lower-case ones lower-case its first letter. Chinese has no case: both
 * give the word as it is.
 */
export function fillWords(template: string, words: Words, locale: "en" | "zh-Hant"): string {
  if (!template.includes("{")) return template;
  const zh = locale === "zh-Hant";
  return template.replace(PLACEHOLDER, (_match, name: string) => {
    const base = name.toLowerCase() as "catalog" | "item" | "items" | "preparing";
    const word = words[`${base}${zh ? "Zh" : "En"}` as keyof Words] as string;
    if (zh) return word;
    return name === base ? lowerFirst(word) : upperFirst(word);
  });
}
