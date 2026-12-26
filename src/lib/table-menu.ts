import type { Way } from "./ordering";
import { payWaysFor } from "./ordering";
import type { Category, MenuItem, Ordering } from "./types";
import { sameDish } from "./basket";

/** A guest is ordering at a table, not collecting or having food delivered. */
export function orderingAtTable(ways: readonly string[]): boolean {
  return ways.includes("eat_in");
}

/**
 * The one sentence a guest at a table reads in the shop's banner, or null
 * when they are not at a table: anyone else's banner has the shop's name, that
 * it is open and where it is, and nothing more, so the food starts higher
 * (DAN-219). It says they can pay from the phone where they can. It never says
 * when an order paid in person is paid: that is the checkout's to say.
 */
export function tableLine(ordering: Ordering, ways: readonly Way[]): "heroTablePay" | "heroTable" | null {
  if (!orderingAtTable(ways)) return null;
  const pays = payWaysFor(ordering, "eat_in");
  const inPersonOnly = pays.includes("at_shop") && !pays.includes("card") && !pays.includes("bank_transfer");
  return inPersonOnly ? "heroTable" : "heroTablePay";
}

/** Large text changes the page only while ordering at a table, and only when the guest asked. */
export function largeTextApplies(atTable: boolean, asked: boolean): boolean {
  return atTable && asked;
}

/** Letters that are not a plain letter with an accent on it, as a guest without that keyboard types them. */
const PLAIN: Record<string, string> = { ł: "l", ø: "o", đ: "d", ß: "ss", æ: "ae", œ: "oe" };

/**
 * Words as the search compares them (DAN-211, text 30): small letters with no
 * accents, "&" as "and", an apostrophe left out, and one space for a hyphen,
 * any other mark or a longer space. "  Won-Ton " is "won ton".
 */
export function queryText(raw: string): string {
  return raw
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f'’]/g, "")
    .replace(/[łøđßæœ]/g, (letter) => PLAIN[letter])
    .replace(/&/g, " and ")
    .replace(/[\s\p{P}]+/gu, " ")
    .trim();
}

/**
 * Whether a word of a search stands in a text. As it is, anywhere, a part of a
 * word too. Or across the spaces the shop put in: "wonton" finds "won ton",
 * from the start of a word only, so that "tea" does not find "hot eal"
 * (Chinese and the like have no such starts). Or without its last "s", where
 * the word then ends: "prawns" finds "prawn", and "peas" not "peanut".
 */
function wordIn(text: string, word: string): boolean {
  if (text.includes(word)) return true;
  // A dish's number is only ever itself.
  if (/^\p{N}+$/u.test(word)) return false;
  const start = /^\p{Script=Latin}/u.test(word) ? "(?:^| )" : "";
  const spaced = (letters: string) => start + [...letters].map((letter) => letter.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")).join(" ?");
  if (new RegExp(spaced(word), "u").test(text)) return true;
  return /[^s]s$/.test(word) && word.length > 2 && new RegExp(`${spaced(word.slice(0, -1))}(?: |$)`, "u").test(text);
}

/**
 * A dish matches when each word of the search, in any order, is in its number,
 * its English or Chinese name, its description, or `read`, its name in the
 * language the guest reads the menu in (DAN-137).
 */
export function itemMatches(item: Pick<MenuItem, "number" | "nameEn" | "nameZh" | "descriptionEn">, raw: string, read = ""): boolean {
  if (!raw.trim()) return true;
  const texts = [String(item.number), item.nameEn, item.nameZh, item.descriptionEn, read].map(queryText);
  const words = queryText(raw).split(" ").filter(Boolean);
  return words.length > 0 && words.every((word) => texts.some((text) => wordIn(text, word)));
}

export type MenuSlice = { category: Category; items: MenuItem[] };

/** Categories that still have a dish after the search, in the menu's order, dishes by number. `read`: a dish's name in the guest's own language, where it has one. */
export function menuSlices(categories: Category[], items: MenuItem[], raw: string, read?: (item: MenuItem) => string | undefined): MenuSlice[] {
  return [...categories]
    .sort((a, b) => a.sort - b.sort)
    .flatMap((category) => {
      const found = items.filter((item) => item.categoryId === category.id && itemMatches(item, raw, read?.(item))).sort((a, b) => a.number - b.number);
      return found.length ? [{ category, items: found }] : [];
    });
}

/** One dish already sent, taken one way, so the same thing can be added again. */
export type SentDish = { number: number; itemId?: string; options: string[]; addons: string[] };

/** How a dish is taken, in one line. */
const takenAs = (dish: SentDish) => `${[...dish.options].sort().join(",")}\n${[...dish.addons].sort().join(",")}`;

export function dishKey(dish: SentDish): string {
  return `${dish.itemId ?? dish.number}\n${takenAs(dish)}`;
}

type SentLine = {
  number: number;
  itemId?: string;
  qty: number;
  options?: { choiceId?: string | null }[] | null;
  addons?: { id?: string | null }[] | null;
};

/**
 * The lines of an order just sent, each with its dish's id (DAN-211, text 81): an order says no ids, so the dish is the
 * one on this phone's menu that has both the line's number and its name. None where the menu is behind the order.
 */
export function withDishIds<T extends { number: number; nameEn: string }>(lines: T[], items: { id: string; number: number; nameEn: string }[]): (T & { itemId?: string })[] {
  return lines.map((line) => {
    const item = items.find((entry) => entry.number === line.number && entry.nameEn === line.nameEn);
    return item ? { ...line, itemId: item.id } : line;
  });
}

/** The distinct dishes in what was just sent, in the order they first appear. How many does not matter: one tap adds one. */
export function dishesFromLines(lines: SentLine[]): SentDish[] {
  const out: SentDish[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    if (!Number.isInteger(line.number) || line.qty < 1) continue;
    const dish: SentDish = {
      number: line.number,
      ...(line.itemId ? { itemId: line.itemId } : {}),
      options: (line.options ?? []).flatMap((option) => (typeof option.choiceId === "string" && option.choiceId ? [option.choiceId] : [])).sort(),
      addons: (line.addons ?? []).flatMap((addon) => (typeof addon.id === "string" && addon.id ? [addon.id] : [])).sort(),
    };
    const key = dishKey(dish);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(dish);
  }
  return out;
}

/** Newly sent dishes follow those already remembered. The same dish taken the same way is not listed twice. */
export function mergeSitting(had: SentDish[], more: SentDish[]): SentDish[] {
  const next = [...had];
  for (const dish of more) {
    const at = next.findIndex((other) => sameDish(other, dish) && takenAs(other) === takenAs(dish));
    const copy = { ...dish, options: [...dish.options], addons: [...dish.addons] };
    if (at < 0) next.push(copy);
    // Remembered from before ids: it has the id from now on.
    else if (dish.itemId && !next[at].itemId) next[at] = copy;
  }
  return next;
}
