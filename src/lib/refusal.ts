import { refOf, sameDish, type BasketLine } from "./basket";
import type { CopyKey } from "./i18n";
import type { MenuItem } from "./types";

/**
 * A refusal that names what is short (DAN-261). Beside its code the cloud says
 * the item on the order, the dish that is short (the same, or a dish in a set
 * meal) and how many are left: 0 when it is sold out or off the menu.
 *
 * A dish that is gone itself comes off the order, and the note that names what
 * came off says it (`serving.ts`). Any other stays on the order, with its words
 * standing until the order no longer asks for what there is not. The one place
 * a customer is told how many are left (RK, 24 Dec 2026).
 */

/** The codes that can come with the three numbers. The menu has moved on: it is read again. */
export const STOCK_CODES = ["sold_out", "unknown_item", "bad_item"];

type Named = { number: number; itemId?: string; nameEn: string; nameZh: string };

export type StockRefusal = { code: string; item: Named; short: Named; left: number };

const whole = (value: unknown, least: number): value is number => Number.isInteger(value) && (value as number) >= least;

/**
 * The refusal with the menu's names, taken before the menu is read again. Null without the numbers: an older cloud, or
 * another code. `items`: the first that has a number names it, so the dishes that were sent go before the menu's.
 */
export function readRefusal(code: string, details: Record<string, unknown>, items: (Pick<MenuItem, "number" | "nameEn" | "nameZh"> & { id?: string })[]): StockRefusal | null {
  const { item, short, left } = details;
  if (!STOCK_CODES.includes(code) || !whole(item, 1) || !whole(short, 1) || !whole(left, 0)) return null;
  const named = (number: number): Named => {
    const found = items.find((entry) => entry.number === number);
    return { number, ...(found?.id ? { itemId: found.id } : {}), nameEn: found?.nameEn ?? "", nameZh: found?.nameZh ?? "" };
  };
  return { code, item: named(item), short: named(short), left };
}

/** Whether the item on the order is what has gone, itself: sold out, or off the menu. */
export function goneItself({ code, item, short, left }: StockRefusal): boolean {
  return code === "unknown_item" || (code === "sold_out" && left === 0 && item.number === short.number);
}

/** How many of the dish one of this line takes: itself, or what a set meal holds of it. */
function takes(line: BasketLine, number: number): number {
  const inside = line.item.includes.reduce((sum, include) => sum + (include.number === number ? include.qty : 0), 0);
  return (line.item.number === number ? 1 : 0) + inside;
}

/** Whether this line is one to take from: it has the dish there is too little of, or it is the item the shop refused. */
export function usesShort(refusal: StockRefusal, line: BasketLine): boolean {
  if (goneItself(refusal)) return false;
  return refusal.left > 0 ? takes(line, refusal.short.number) > 0 : sameDish(refOf(line.item), refusal.item);
}

/**
 * Whether the order as it is now would still be refused for the same thing, as far as the page can tell. `unread`: the
 * menu has not been read since the refusal. A set meal short of a dish is so only while a menu read since marks it short:
 * the dish may be back.
 */
export function refusalStands(refusal: StockRefusal, order: BasketLine[], unread: boolean): boolean {
  if (refusal.left > 0) return order.reduce((sum, line) => sum + takes(line, refusal.short.number) * line.qty, 0) > refusal.left;
  const set = !goneItself(refusal);
  return order.some((line) => sameDish(refOf(line.item), refusal.item) && (!set || unread || Boolean(line.item.short)));
}

/**
 * A refusal as it was said, with the menu it was said with, while it is still so; null once it is not. One that named
 * nothing is not the order's to answer, and is kept.
 */
export function stillSaid<T extends { short?: StockRefusal | null; menu?: unknown }>(said: T | null, order: BasketLine[], menu: unknown): T | null {
  return said && (!said.short || refusalStands(said.short, order, said.menu === menu)) ? said : null;
}

/** A dish as the note and the refusal write it: its number, and its name in the page's language. */
export function dishLabel(dish: Named, locale: string): string {
  const name = locale === "zh-Hant" ? dish.nameZh || dish.nameEn : dish.nameEn || dish.nameZh;
  return `${dish.number} ${name}`.trim();
}

/** The words for what is short, where the item stays on the order. Null for one gone itself. */
export function refusalText(refusal: StockRefusal, t: (key: CopyKey) => string, locale: string): string | null {
  if (goneItself(refusal)) return null;
  const item = dishLabel(refusal.item, locale);
  const short = dishLabel(refusal.short, locale);
  if (refusal.left > 0) return t("onlyLeft").replace("{n}", String(refusal.left)).replace("{which}", () => short);
  if (refusal.code === "bad_item") return t("setShortOff").replace("{set}", () => item);
  return t("setShortSoldOut")
    .replace("{set}", () => item)
    .replace("{dish}", () => short);
}
