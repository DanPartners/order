import type { Basket } from "./basket";
import type { CopyKey } from "./i18n";
import type { Category, Menu, MenuItem, Serving, ServingMenu, ServingNext } from "./types";

/**
 * Menus by time of day (RK, 17 Dec 2026, DAN-166), a Dan Pro feature. A shop
 * serves parts of its menu at set times (breakfast, lunch, dinner), and the
 * cloud keeps the time:
 *
 * - The menu the cloud sends has only what is served now. A category outside
 *   its menus' hours is not there, with its items.
 * - The cloud says which menus are on and when each ends, and when what is
 *   served next changes: the site reads the menu again then.
 * - The time is checked again as an order is sent. An item no longer served
 *   is refused (`not_served`): it comes off the order, and the guest is told
 *   which and why, and can send the rest.
 * - When the hours leave nothing to order, the site says so and when
 *   ordering starts again.
 *
 * The shop's Open switch is another thing: it opens and closes the shop.
 */

const text = (value: unknown, max: number): string => (typeof value === "string" ? value.slice(0, max) : "");
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/;

/** The cloud's answer about what is served, keeping only what this site knows. Null for a shop without menus by time of day. */
export function readServing(raw: unknown): Serving | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const menus = (Array.isArray(value.menus) ? value.menus : []).flatMap((entry: unknown): ServingMenu[] => {
    const menu = (entry ?? {}) as Record<string, unknown>;
    const nameEn = text(menu.nameEn, 80);
    if (typeof menu.id !== "string" || !nameEn) return [];
    return [{ id: menu.id, nameEn, nameZh: text(menu.nameZh, 80) || nameEn, until: typeof menu.until === "string" && CLOCK.test(menu.until) ? menu.until : null }];
  });
  const changesAt = typeof value.changesAt === "string" && !Number.isNaN(Date.parse(value.changesAt)) ? value.changesAt : null;
  const nothing = value.nothing === true;
  // No menus and nothing to wait for: the shop has no menus by time of day.
  if (menus.length === 0 && !changesAt && !nothing) return null;
  return { menus, changesAt, nothing, next: nothing ? readNext(value.next) : null };
}

function readNext(raw: unknown): ServingNext | null {
  if (!raw || typeof raw !== "object") return null;
  const next = raw as Record<string, unknown>;
  if (typeof next.at !== "string" || Number.isNaN(Date.parse(next.at)) || typeof next.time !== "string" || !CLOCK.test(next.time)) return null;
  const nameEn = text(next.nameEn, 80);
  return { at: next.at, time: next.time, daysAhead: Number.isInteger(next.daysAhead) ? Math.max(0, next.daysAhead as number) : 0, nameEn, nameZh: text(next.nameZh, 80) || nameEn };
}

/**
 * The menu with what cannot be ordered now marked. The cloud leaves out a
 * category that is not served; an item still sent without its category is a
 * dish of a set meal that is served, kept so the set can show what is in it.
 */
export function withServed<T extends { categories: Category[]; items: MenuItem[] }>(catalog: T): T {
  const listed = new Set(catalog.categories.map((category) => category.id));
  if (catalog.items.every((item) => listed.has(item.categoryId))) return catalog;
  return { ...catalog, items: catalog.items.map((item) => (listed.has(item.categoryId) ? item : { ...item, notServed: true })) };
}

/** The hours of the shop's menus leave nothing to order now. */
export function nothingServedNow(menu: { items: MenuItem[]; serving?: Serving | null }): boolean {
  return menu.items.length === 0 && Boolean(menu.serving?.nothing);
}

/** "Breakfast until 11:30", or "Dinner until midnight": a menu being served, and when it ends. A menu with no end is its name alone. */
export function servingLine(menu: ServingMenu, name: string, t: (key: CopyKey) => string): string {
  if (!menu.until) return name;
  if (menu.until === "24:00") return t("servedUntilMidnight").replace("{name}", name);
  return t("servedUntil").replace("{name}", name).replace("{time}", menu.until);
}

/** The weekday of a moment in the shop's time (UK time), in the page's language. */
function weekdayOf(at: string, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale === "zh-Hant" ? "zh-Hant-HK" : "en-GB", { weekday: "long", timeZone: "Europe/London" }).format(new Date(at));
  } catch {
    return "";
  }
}

/** "Ordering starts again at 12:00.", with tomorrow or the weekday when it is not today. Nothing when the cloud names no time. */
export function startsAgain(next: ServingNext | null, t: (key: CopyKey) => string, locale: string): string {
  if (!next) return "";
  const day = next.daysAhead > 1 ? weekdayOf(next.at, locale) : "";
  const key: CopyKey = next.daysAhead <= 0 ? "orderingStartsAt" : next.daysAhead === 1 || !day ? "orderingStartsTomorrow" : "orderingStartsDay";
  // More than a day away with no weekday to name: the time alone would mislead, so nothing is said.
  if (next.daysAhead > 1 && !day) return "";
  return t(key).replace("{day}", day).replace("{time}", next.time);
}

/**
 * How long until the menu is read again: a second after what is served
 * changes. Null when nothing is due to change. `readFor`: the moment the menu
 * was last read again for. The shop still naming it means this phone's clock
 * runs ahead of the shop's, so it asks once a minute until the moment passes
 * there, and not every few seconds.
 */
export function readAgainIn(serving: Serving | null | undefined, now: number, readFor: string | null = null): number | null {
  if (!serving?.changesAt) return null;
  const at = Date.parse(serving.changesAt);
  if (Number.isNaN(at)) return null;
  // Never sooner than five seconds; a timer cannot wait longer than about 24 days.
  const wait = Math.min(2_000_000_000, Math.max(5_000, at - now + 1_000));
  return serving.changesAt === readFor ? Math.max(wait, 60_000) : wait;
}

/** An item that came off the order because it is no longer served. */
export type TakenOffItem = { number: number; nameEn: string; nameZh: string };

/**
 * The items of an order that stopped being served between two reads of the
 * menu: on the menu and served before, and their category not on the menu
 * now. An item that left the menu another way (removed, hidden by the owner)
 * keeps its category on the menu, and is not one of these.
 */
export function stoppedServing(numbers: number[], before: Pick<Menu, "categories" | "items">, now: Pick<Menu, "categories" | "items">): TakenOffItem[] {
  const listed = new Set(now.categories.map((category) => category.id));
  const gone: TakenOffItem[] = [];
  for (const number of [...new Set(numbers)]) {
    const was = before.items.find((item) => item.number === number);
    if (!was || was.notServed || listed.has(was.categoryId)) continue;
    gone.push({ number: was.number, nameEn: was.nameEn, nameZh: was.nameZh });
  }
  return gone.sort((a, b) => a.number - b.number);
}

/** The numbers the cloud named when it refused an order for items no longer served ("12,14"). */
export function refusedNumbers(details: Record<string, unknown>): number[] {
  const raw = typeof details.numbers === "string" ? details.numbers : "";
  return raw
    .split(",")
    .map((part) => Number(part.trim()))
    .filter((number) => Number.isInteger(number) && number > 0 && number <= 999);
}

/** The items the cloud named, by the menu's names for them. One the menu does not know keeps its number alone. */
export function namedItems(numbers: number[], items: Pick<MenuItem, "number" | "nameEn" | "nameZh">[]): TakenOffItem[] {
  return [...new Set(numbers)]
    .sort((a, b) => a - b)
    .map((number) => {
      const item = items.find((entry) => entry.number === number);
      return { number, nameEn: item?.nameEn ?? "", nameZh: item?.nameZh ?? "" };
    });
}

/** The order without the items that came off, however each was taken. */
export function without(basket: Basket, gone: Pick<TakenOffItem, "number">[]): Basket {
  return basket.filter((entry) => !gone.some((item) => item.number === entry.number));
}

/** "12 Full English, 14 Porridge": what came off, by number and the name in the page's language. */
export function takenOffList(items: TakenOffItem[], name: (item: TakenOffItem) => string, join: string): string {
  return items.map((item) => `${item.number} ${name(item)}`.trim()).join(join);
}

/** One list of what came off, each item once, by number. */
export function mergeTakenOff(a: TakenOffItem[], b: TakenOffItem[]): TakenOffItem[] {
  const all = [...a];
  for (const item of b) if (!all.some((entry) => entry.number === item.number)) all.push(item);
  return all.sort((x, y) => x.number - y.number);
}

/**
 * What the guest has still to be told came off. `own`: off this phone's own
 * order. `table`: what the shop says came off the table's cart, which it
 * keeps saying for a while. `shut`: the numbers of the table's list the guest
 * has already closed the note on: the table's list is said again only once it
 * names something new.
 */
export function toTell(own: TakenOffItem[], table: TakenOffItem[], shut: number[]): TakenOffItem[] {
  const news = table.some((item) => !shut.includes(item.number));
  return mergeTakenOff(own, news ? table : []);
}

/** "No longer served at this time, so taken off your order: 12 Full English, 14 Porridge." */
export function takenOffText(items: TakenOffItem[], t: (key: CopyKey) => string, locale: string): string {
  const named = items.filter((item) => item.nameEn || item.nameZh);
  // Nothing the menu could name (it changed meanwhile): said without the list.
  if (named.length === 0) return t("takenOffSome");
  const zh = locale === "zh-Hant";
  return t("takenOff").replace("{which}", takenOffList(named, (item) => (zh ? item.nameZh || item.nameEn : item.nameEn || item.nameZh), zh ? "、" : ", "));
}
