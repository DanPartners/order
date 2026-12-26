import { dishOf, sameDish, type Basket, type DishRef, lines, type BasketEntry } from "./basket";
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

/** Why an item came off an order: its hours ended (DAN-166), it sold out, it left the menu (DAN-261), or what can be chosen for it changed (DAN-211, text 81; a table's cart alone). */
export type OffReason = "not_served" | "sold_out" | "off_menu" | "changed";

/**
 * An item that came off the order. Without a reason it is no longer served.
 * `unsent`: it was all the order had, and the order was refused for it.
 */
export type TakenOffItem = { number: number; itemId?: string; nameEn: string; nameZh: string; reason?: OffReason; unsent?: boolean };

/** The dishes of an order, each once, however each is taken. */
const eachOnce = <T extends DishRef>(dishes: T[]) => dishes.filter((dish, at) => dishes.findIndex((other) => sameDish(other, dish)) === at);

/**
 * The items of an order that stopped being served between two reads of the
 * menu: on the menu and served before, and their category not on the menu
 * now. An item that left the menu another way (removed, hidden by the owner)
 * keeps its category on the menu, and is not one of these.
 */
export function stoppedServing(order: DishRef[], before: Pick<Menu, "categories" | "items">, now: Pick<Menu, "categories" | "items">): TakenOffItem[] {
  const listed = new Set(now.categories.map((category) => category.id));
  const gone: TakenOffItem[] = [];
  for (const dish of eachOnce(order)) {
    const was = dishOf(before.items, dish);
    if (!was || was.notServed || listed.has(was.categoryId)) continue;
    gone.push({ number: was.number, ...(dish.itemId ? { itemId: dish.itemId } : {}), nameEn: was.nameEn, nameZh: was.nameZh });
  }
  return gone.sort((a, b) => a.number - b.number);
}

/**
 * The items of an order that the menu as read now says are sold out, out of
 * their hours, or no longer has (DAN-261, DAN-279), on a first read too. One
 * the menu does not have is named by what this visit saw of it, or else by
 * what was kept with the order; where neither has a name it is said without.
 * With menus by time of day, one whose category is not listed either is one
 * whose hours ended. A dish is looked for by its id, so one that left is never
 * named as the dish that has its number now (DAN-211, text 81).
 */
export function goneFromOrder(order: (DishRef & Pick<BasketEntry, "nameEn" | "nameZh" | "categoryId">)[], before: Pick<Menu, "items"> | null, now: Pick<Menu, "categories" | "items" | "serving">): TakenOffItem[] {
  const listed = new Set(now.categories.map((category) => category.id));
  const gone: TakenOffItem[] = [];
  for (const dish of eachOnce(order)) {
    const is = dishOf(now.items, dish);
    const was = before ? dishOf(before.items, dish) : undefined;
    const id = dish.itemId ? { itemId: dish.itemId } : {};
    if (is) {
      if (is.notServed) gone.push({ number: is.number, ...id, nameEn: is.nameEn, nameZh: is.nameZh });
      else if (is.soldOut) gone.push({ number: is.number, ...id, nameEn: is.nameEn, nameZh: is.nameZh, reason: "sold_out" });
      continue;
    }
    const category = was?.categoryId ?? dish.categoryId;
    const ended = Boolean(now.serving) && category !== undefined && !listed.has(category);
    gone.push({ number: was?.number ?? dish.number, ...id, nameEn: was?.nameEn ?? dish.nameEn ?? "", nameZh: was?.nameZh ?? dish.nameZh ?? "", ...(ended ? {} : { reason: "off_menu" as const }) });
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

/**
 * What of this phone's own order the bill would leave out on this menu (DAN-279), which comes off it for good, and what
 * stays: a dish back on sale is not put back by itself. A line whose dish is sold but can no longer be taken as it was
 * chosen, with a choice or an extra gone, has changed.
 */
export function leftOut(basket: Basket, before: Menu | null, now: Menu): { stays: Basket; gone: TakenOffItem[] } {
  const gone = mergeTakenOff(goneFromOrder(basket, before, now), before ? stoppedServing(basket, before, now) : []);
  const rest = gone.length > 0 ? without(basket, gone) : basket;
  const drawn = new Set(lines(rest, now.items, now.addons, true).map((line) => line.entry));
  const changed = rest.flatMap((entry) => {
    const item = drawn.has(entry) ? undefined : dishOf(now.items, entry);
    return item ? [{ entry, gone: { number: item.number, itemId: item.id, nameEn: item.nameEn, nameZh: item.nameZh ?? "", reason: "changed" as const } }] : [];
  });
  if (changed.length === 0) return { stays: rest, gone };
  return { stays: rest.filter((entry) => !changed.some((each) => each.entry === entry)), gone: mergeTakenOff(gone, changed.map((each) => each.gone)) };
}

/** The items the cloud named, by the menu's names for them. One the menu does not know keeps its number alone. */
export function namedItems(numbers: number[], items: (Pick<MenuItem, "number" | "nameEn" | "nameZh"> & { id?: string })[]): TakenOffItem[] {
  return [...new Set(numbers)]
    .sort((a, b) => a - b)
    .map((number) => {
      const item = items.find((entry) => entry.number === number);
      return { number, ...(item?.id ? { itemId: item.id } : {}), nameEn: item?.nameEn ?? "", nameZh: item?.nameZh ?? "" };
    });
}

/** The order without the items that came off, however each was taken. */
export function without(basket: Basket, gone: DishRef[]): Basket {
  return basket.filter((entry) => !gone.some((item) => sameDish(item, entry)));
}

/** "12 Full English, 14 Porridge": what came off, by number and the name in the page's language. */
export function takenOffList(items: TakenOffItem[], name: (item: TakenOffItem) => string, join: string): string {
  return items.map((item) => `${item.number} ${name(item)}`.trim()).join(join);
}

/** One list of what came off, each item once, by number. */
export function mergeTakenOff(a: TakenOffItem[], b: TakenOffItem[]): TakenOffItem[] {
  const all = [...a];
  for (const item of b) if (!all.some((entry) => sameDish(entry, item))) all.push(item);
  return all.sort((x, y) => x.number - y.number);
}

/** What a dish that came off is remembered by: its id, as its number may be another's by now. */
export const toldAs = (item: DishRef) => item.itemId ?? String(item.number);

/**
 * What the guest has still to be told came off. `own`: off this phone's own
 * order. `table`: what the shop says came off the table's cart, which it
 * keeps saying for a while. `shut`: the dishes of the table's list the guest
 * has already closed the note on (`toldAs`): the table's list is said again
 * only once it names something new.
 */
export function toTell(own: TakenOffItem[], table: TakenOffItem[], shut: string[]): TakenOffItem[] {
  const news = table.some((item) => !shut.includes(toldAs(item)));
  return mergeTakenOff(own, news ? table : []);
}

/**
 * What the note says: one sentence for each reason that has a dish (DAN-261),
 * such as "No longer served at this time, so taken off your order: 12 Full
 * English, 14 Porridge." A dish with no name to read has a sentence without one.
 */
export function takenOffText(items: TakenOffItem[], t: (key: CopyKey) => string, locale: string): string {
  const zh = locale === "zh-Hant";
  // The names are the shop's words: put in as they are, whatever they hold.
  const listed = (key: CopyKey, named: TakenOffItem[]) =>
    t(key).replace("{which}", () => takenOffList(named, (item) => (zh ? item.nameZh || item.nameEn : item.nameEn || item.nameZh), zh ? "、" : ", "));
  const nameless = (item: TakenOffItem) => !item.nameEn && !item.nameZh;
  const of = (reason: OffReason) => items.filter((item) => (item.reason ?? "not_served") === reason);
  const sentences: string[] = [];

  const sold = of("sold_out").filter((item) => !nameless(item));
  // First that nothing was sent, where one was all an order had (DAN-261), and then what else went.
  const unsent = sold.filter((item) => item.unsent);
  if (unsent.length > 0) sentences.push(listed("takenOffUnsent", unsent));
  const rest = sold.filter((item) => !item.unsent);
  if (rest.length > 0) sentences.push(listed("takenOffSoldOut", rest));

  const left = of("off_menu").filter((item) => !nameless(item));
  if (left.length > 0) sentences.push(listed("takenOffGone", left));
  if ([...of("sold_out"), ...of("off_menu"), ...of("changed")].some(nameless)) sentences.push(t("takenOffGoneSome"));

  // Each by its name alone: it is to be chosen again, not found by its number.
  for (const item of of("changed").filter((entry) => !nameless(entry))) {
    sentences.push(t("takenOffChanged").replace("{which}", () => (zh ? item.nameZh || item.nameEn : item.nameEn || item.nameZh)));
  }

  const hours = of("not_served");
  const named = hours.filter((item) => !nameless(item));
  // Nothing the menu could name (it changed meanwhile): said without the list.
  if (hours.length > 0) sentences.push(named.length > 0 ? listed("takenOff", named) : t("takenOffSome"));
  return sentences.join(zh ? "" : " ");
}
