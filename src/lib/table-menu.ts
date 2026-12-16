import type { Way } from "./ordering";
import { payWaysFor } from "./ordering";
import type { Category, MenuItem, Ordering } from "./types";

/** A guest is ordering at a table, not collecting or having food delivered. */
export function orderingAtTable(ways: readonly string[]): boolean {
  return ways.includes("eat_in");
}

/**
 * Which sentence the shop banner uses. A table that can be paid from the
 * phone (card or bank transfer) keeps the pay-from-the-table line. A table
 * that is only paid in person at the end says so. Collection and delivery
 * keep their own lines.
 */
export type HeroKind = "table" | "tableLater" | "delivery" | "collect";

export function heroKind(ordering: Ordering, ways: readonly Way[]): HeroKind {
  if (ways.includes("eat_in")) {
    const pays = payWaysFor(ordering, "eat_in");
    const fromPhone = pays.includes("card") || pays.includes("bank_transfer");
    if (pays.includes("at_shop") && !fromPhone) return "tableLater";
    return "table";
  }
  if (ways.includes("delivery")) return "delivery";
  return "collect";
}

/** Large text changes the page only while ordering at a table, and only when the guest asked. */
export function largeTextApplies(atTable: boolean, asked: boolean): boolean {
  return atTable && asked;
}

/** The search box, trimmed, so "  Beer " and "beer" are one search. */
export function queryText(raw: string): string {
  return raw.trim().toLowerCase();
}

/** A dish matches a search of its English name, Chinese name, description or item number. */
export function itemMatches(item: Pick<MenuItem, "number" | "nameEn" | "nameZh" | "descriptionEn">, raw: string): boolean {
  const query = queryText(raw);
  if (!query) return true;
  return `${item.number} ${item.nameEn} ${item.nameZh} ${item.descriptionEn}`.toLowerCase().includes(query);
}

export type MenuSlice = { category: Category; items: MenuItem[] };

/** Categories that still have a dish after the search, in the menu's order, dishes by number. */
export function menuSlices(categories: Category[], items: MenuItem[], raw: string): MenuSlice[] {
  return [...categories]
    .sort((a, b) => a.sort - b.sort)
    .flatMap((category) => {
      const found = items.filter((item) => item.categoryId === category.id && itemMatches(item, raw)).sort((a, b) => a.number - b.number);
      return found.length ? [{ category, items: found }] : [];
    });
}

/** One dish already sent, taken one way, so the same thing can be added again. */
export type SentDish = { number: number; options: string[]; addons: string[] };

export function dishKey(dish: SentDish): string {
  return `${dish.number}\n${[...dish.options].sort().join(",")}\n${[...dish.addons].sort().join(",")}`;
}

type SentLine = {
  number: number;
  qty: number;
  options?: { choiceId?: string | null }[] | null;
  addons?: { id?: string | null }[] | null;
};

/** The distinct dishes in what was just sent, in the order they first appear. How many does not matter: one tap adds one. */
export function dishesFromLines(lines: SentLine[]): SentDish[] {
  const out: SentDish[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    if (!Number.isInteger(line.number) || line.qty < 1) continue;
    const dish: SentDish = {
      number: line.number,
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
  const seen = new Set(had.map(dishKey));
  const next = [...had];
  for (const dish of more) {
    const key = dishKey(dish);
    if (seen.has(key)) continue;
    seen.add(key);
    next.push({ number: dish.number, options: [...dish.options], addons: [...dish.addons] });
  }
  return next;
}
