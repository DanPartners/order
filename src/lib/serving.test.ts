import { describe, expect, it } from "vitest";
import { lines } from "./basket";
import { COPY, errorKey, type CopyKey } from "./i18n";
import { goneFromOrder, leftOut, mergeTakenOff, namedItems, nothingServedNow, readAgainIn, readServing, refusedNumbers, servingLine, startsAgain, stoppedServing, takenOffText, toTell, withServed, without } from "./serving";
import type { Category, Menu, MenuItem } from "./types";

const en = (key: CopyKey) => COPY.en[key];
const zh = (key: CopyKey) => COPY["zh-Hant"][key];

const category = (id: string, sort = 0): Category => ({ id, nameEn: id, nameZh: id, sort }) as unknown as Category;
const item = (number: number, categoryId: string): MenuItem =>
  ({ id: `item-${number}`, number, categoryId, nameEn: `Dish ${number}`, nameZh: `菜 ${number}`, pricePence: 500, allergens: [], includes: [], soldOut: false, photo: null }) as unknown as MenuItem;

/** The dishes of an order kept from before ids, by their numbers. */
const of = (...numbers: number[]) => numbers.map((number) => ({ number }));

describe("menus by time of day on the ordering site (DAN-166)", () => {
  it("reads what the shop says it is serving, and nothing for a shop without menus", () => {
    const serving = readServing({
      nothing: false,
      changesAt: "2026-12-17T11:30:00Z",
      menus: [{ id: "m1", nameEn: "Breakfast", nameZh: "早餐", until: "11:30" }, { id: "m2", nameEn: "All day brunch", nameZh: "", until: null }, { nameEn: "No id" }, { id: "m4", nameEn: "", until: "12:00" }],
      next: { at: "2026-12-17T12:00:00Z", time: "12:00", daysAhead: 0, nameEn: "Lunch", nameZh: "午餐" },
    });
    expect(serving?.menus).toEqual([
      { id: "m1", nameEn: "Breakfast", nameZh: "早餐", until: "11:30" },
      { id: "m2", nameEn: "All day brunch", nameZh: "All day brunch", until: null },
    ]);
    expect(serving?.changesAt).toBe("2026-12-17T11:30:00Z");
    // What comes next is only said while nothing is served.
    expect(serving?.next).toBeNull();

    expect(readServing(null)).toBeNull();
    expect(readServing(undefined)).toBeNull();
    expect(readServing({ nothing: false, changesAt: null, menus: [], next: null })).toBeNull();
    // A time that is not a time of day is left out.
    expect(readServing({ menus: [{ id: "m1", nameEn: "Lunch", until: "soon" }] })?.menus[0].until).toBeNull();
  });

  it("reads when ordering starts again while nothing is served", () => {
    const serving = readServing({ nothing: true, changesAt: "2026-12-17T12:00:00Z", menus: [], next: { at: "2026-12-17T12:00:00Z", time: "12:00", daysAhead: 0, nameEn: "Lunch", nameZh: "午餐" } });
    expect(serving).toEqual({ menus: [], changesAt: "2026-12-17T12:00:00Z", nothing: true, next: { at: "2026-12-17T12:00:00Z", time: "12:00", daysAhead: 0, nameEn: "Lunch", nameZh: "午餐" } });
    // Nothing served and no menu to come: still said, with no time.
    expect(readServing({ nothing: true, changesAt: null, menus: [], next: null })).toEqual({ menus: [], changesAt: null, nothing: true, next: null });
    expect(readServing({ nothing: true, menus: [], next: { at: "never", time: "12:00" } })?.next).toBeNull();
  });

  it("says a menu and when it ends, in both languages", () => {
    const breakfast = { id: "m1", nameEn: "Breakfast", nameZh: "早餐", until: "11:30" };
    expect(servingLine(breakfast, "Breakfast", en)).toBe("Breakfast until 11:30");
    expect(servingLine(breakfast, "早餐", zh)).toBe("早餐供應至 11:30");
    expect(servingLine({ ...breakfast, until: null }, "Breakfast", en)).toBe("Breakfast");
    // The end of the day is said as midnight, not as a time no clock shows.
    expect(servingLine({ ...breakfast, until: "24:00" }, "Dinner", en)).toBe("Dinner until midnight");
    expect(servingLine({ ...breakfast, until: "24:00" }, "晚餐", zh)).toBe("晚餐供應至午夜");
  });

  it("knows when the hours leave nothing to order, and not for a menu that is empty for another reason", () => {
    const nothing = readServing({ nothing: true, menus: [], next: null });
    expect(nothingServedNow({ items: [], serving: nothing })).toBe(true);
    expect(nothingServedNow({ items: [item(1, "a")], serving: nothing })).toBe(false);
    expect(nothingServedNow({ items: [], serving: null })).toBe(false);
    expect(nothingServedNow({ items: [] })).toBe(false);
  });

  it("says when ordering starts again: today, tomorrow, or on its weekday", () => {
    const next = { at: "2026-12-17T12:00:00Z", time: "12:00", daysAhead: 0, nameEn: "Lunch", nameZh: "午餐" };
    expect(startsAgain(next, en, "en")).toBe("Ordering starts again at 12:00.");
    expect(startsAgain(next, zh, "zh-Hant")).toBe("12:00 重新接受點餐。");
    expect(startsAgain({ ...next, at: "2026-12-18T07:00:00Z", time: "07:00", daysAhead: 1 }, en, "en")).toBe("Ordering starts again tomorrow at 07:00.");
    expect(startsAgain({ ...next, at: "2026-12-18T07:00:00Z", time: "07:00", daysAhead: 1 }, zh, "zh-Hant")).toBe("明天 07:00 重新接受點餐。");
    // Saturday 19 December 2026, in the shop's time.
    expect(startsAgain({ ...next, at: "2026-12-19T07:00:00Z", time: "07:00", daysAhead: 2 }, en, "en")).toBe("Ordering starts again on Saturday at 07:00.");
    expect(startsAgain({ ...next, at: "2026-12-19T07:00:00Z", time: "07:00", daysAhead: 2 }, zh, "zh-Hant")).toBe("星期六 07:00 重新接受點餐。");
    expect(startsAgain(null, en, "en")).toBe("");
  });

  it("names the weekday in the shop's time, not the phone's", () => {
    // 23:30 UTC on a Friday in June is 00:30 on Saturday in the UK.
    const next = { at: "2026-06-19T23:30:00Z", time: "00:30", daysAhead: 2, nameEn: "Late", nameZh: "宵夜" };
    expect(startsAgain(next, en, "en")).toBe("Ordering starts again on Saturday at 00:30.");
  });

  it("marks a served set meal's dish that cannot be ordered alone, and keeps it off an order", () => {
    const catalog = { categories: [category("sets")], items: [item(1, "sets"), item(2, "breakfast")] };
    const marked = withServed(catalog);
    expect(marked.items.map((entry) => [entry.number, entry.notServed ?? false])).toEqual([
      [1, false],
      [2, true],
    ]);
    // A menu with every item's category on it is given back as it came.
    const whole = { categories: [category("sets")], items: [item(1, "sets")] };
    expect(withServed(whole)).toBe(whole);
    // The basket leaves the line out, as it does one that sold out.
    const basket = [
      { number: 1, qty: 1, options: [], addons: [] },
      { number: 2, qty: 2, options: [], addons: [] },
    ];
    expect(lines(basket, marked.items).map((line) => line.item.number)).toEqual([1]);
  });

  it("reads the menu again a second after what is served changes", () => {
    const now = Date.parse("2026-12-17T11:00:00Z");
    const serving = { menus: [], changesAt: "2026-12-17T11:30:00Z", nothing: false, next: null };
    expect(readAgainIn(serving, now)).toBe(30 * 60_000 + 1_000);
    // Never sooner than five seconds.
    expect(readAgainIn(serving, Date.parse("2026-12-17T11:29:59Z"))).toBe(5_000);
    expect(readAgainIn(serving, Date.parse("2026-12-17T11:40:00Z"))).toBe(5_000);
    // Read for that moment already and the shop still names it: this phone's clock runs ahead, so once a minute.
    expect(readAgainIn(serving, Date.parse("2026-12-17T11:40:00Z"), "2026-12-17T11:30:00Z")).toBe(60_000);
    expect(readAgainIn(serving, now, "2026-12-17T11:30:00Z")).toBe(30 * 60_000 + 1_000);
    // Nothing is due to change: nothing is read again.
    expect(readAgainIn({ ...serving, changesAt: null }, now)).toBeNull();
    expect(readAgainIn(null, now)).toBeNull();
    expect(readAgainIn(undefined, now)).toBeNull();
  });

  it("finds what on an order stopped being served between two reads of the menu", () => {
    const before = { categories: [category("breakfast"), category("drinks")], items: [item(12, "breakfast"), item(14, "breakfast"), item(30, "drinks"), item(31, "drinks")] };
    // Breakfast ended; drink 31 was taken off the menu by the owner.
    const now = { categories: [category("drinks")], items: [item(30, "drinks")] };
    expect(stoppedServing(of(14, 12, 30, 31, 12, 99), before, now)).toEqual([
      { number: 12, nameEn: "Dish 12", nameZh: "菜 12" },
      { number: 14, nameEn: "Dish 14", nameZh: "菜 14" },
    ]);
    // Nothing changed: nothing comes off.
    expect(stoppedServing(of(12, 30), before, before)).toEqual([]);
    // A dish that could not be ordered before did not stop being served now.
    const marked = { ...before, items: before.items.map((entry) => (entry.number === 12 ? { ...entry, notServed: true } : entry)) };
    expect(stoppedServing(of(12), marked, now)).toEqual([]);
  });

  it("takes the items the shop refused off an order, by the numbers it named", () => {
    expect(refusedNumbers({ numbers: "12,14" })).toEqual([12, 14]);
    expect(refusedNumbers({ numbers: " 12 , x, 0, 14.5, 1000, 7" })).toEqual([12, 7]);
    expect(refusedNumbers({})).toEqual([]);
    expect(refusedNumbers({ numbers: 12 })).toEqual([]);

    const items = [item(12, "breakfast"), item(14, "breakfast")];
    const gone = namedItems([14, 12, 14, 50], items);
    expect(gone).toEqual([
      { number: 12, itemId: "item-12", nameEn: "Dish 12", nameZh: "菜 12" },
      { number: 14, itemId: "item-14", nameEn: "Dish 14", nameZh: "菜 14" },
      { number: 50, nameEn: "", nameZh: "" },
    ]);
    const basket = [
      { number: 12, qty: 1, options: [], addons: [] },
      { number: 12, qty: 1, options: ["large"], addons: [] },
      { number: 30, qty: 2, options: [], addons: [] },
    ];
    expect(without(basket, gone)).toEqual([{ number: 30, qty: 2, options: [], addons: [] }]);
  });

  it("says which items came off, and why, in both languages", () => {
    const gone = [
      { number: 12, nameEn: "Full English", nameZh: "全英式早餐" },
      { number: 14, nameEn: "Porridge", nameZh: "" },
    ];
    expect(takenOffText(gone, en, "en")).toBe("No longer served at this time, so taken off your order: 12 Full English, 14 Porridge.");
    expect(takenOffText(gone, zh, "zh-Hant")).toBe("現時不供應，已從你的訂單移除：12 全英式早餐、14 Porridge。");
    // Items the menu could not name are said without a list.
    expect(takenOffText([{ number: 50, nameEn: "", nameZh: "" }], en, "en")).toBe("Something in your order is no longer served at this time, so it was taken off.");
    expect(errorKey("not_served")).toBe("errNotServed");
    for (const key of ["servedUntil", "servedUntilMidnight", "nothingServed", "nothingServedShort", "orderingStartsAt", "orderingStartsTomorrow", "orderingStartsDay", "takenOff", "takenOffSome", "errNotServed"] as const) {
      expect(en(key)).not.toContain("\u2014");
      expect(zh(key)).not.toBe(en(key));
    }
  });

  it("tells a guest once what came off, and again only when more has gone", () => {
    const a = { number: 12, nameEn: "Full English", nameZh: "全英式早餐" };
    const b = { number: 14, nameEn: "Porridge", nameZh: "粥" };
    expect(mergeTakenOff([b], [a, b])).toEqual([a, b]);
    // This phone's own order.
    expect(toTell([a], [], [])).toEqual([a]);
    // The table's cart: said until the guest closes the note on it.
    expect(toTell([], [a], [])).toEqual([a]);
    expect(toTell([], [a], ["12"])).toEqual([]);
    // More has gone since: the whole list is said again.
    expect(toTell([], [a, b], ["12"])).toEqual([a, b]);
  });
});

describe("a dish that sold out or left the menu (DAN-261)", () => {
  const menu = (items: MenuItem[], categories = ["mains"]) => ({ categories: categories.map((id) => category(id)), items });
  /** A shop with menus by time of day: what is absent may only be out of its hours. */
  const timed = (items: MenuItem[], categories = ["mains"]) => ({ ...menu(items, categories), serving: { open: true } as unknown as Menu["serving"] });
  const sold = (number: number) => ({ ...item(number, "mains"), soldOut: true });
  const soup = { number: 13, nameEn: "Won ton soup", nameZh: "雲吞湯" };
  const beef = { number: 42, nameEn: "Crispy chilli beef", nameZh: "乾炒脆牛" };

  it("says why each went, in both languages: sold out first, then no longer available, then no longer served", () => {
    expect(takenOffText([{ ...soup, reason: "sold_out" }], en, "en")).toBe("Just sold out, so taken off your order: 13 Won ton soup.");
    expect(takenOffText([{ ...soup, reason: "sold_out" }], zh, "zh-Hant")).toBe("剛剛沽清，已從你的訂單移除：13 雲吞湯。");
    expect(takenOffText([{ ...beef, reason: "off_menu" }], en, "en")).toBe("No longer available, so taken off your order: 42 Crispy chilli beef.");
    expect(takenOffText([{ ...beef, reason: "off_menu" }], zh, "zh-Hant")).toBe("已沽清或已下架，已從你的訂單移除：42 乾炒脆牛。");
    const three = [{ number: 1, nameEn: "Porridge", nameZh: "粥" }, { ...beef, reason: "off_menu" as const }, { ...soup, reason: "sold_out" as const }];
    expect(takenOffText(three, en, "en")).toBe(
      "Just sold out, so taken off your order: 13 Won ton soup. No longer available, so taken off your order: 42 Crispy chilli beef. No longer served at this time, so taken off your order: 1 Porridge.",
    );
    expect(takenOffText(three, zh, "zh-Hant")).toBe("剛剛沽清，已從你的訂單移除：13 雲吞湯。已沽清或已下架，已從你的訂單移除：42 乾炒脆牛。現時不供應，已從你的訂單移除：1 粥。");
    expect(takenOffText([{ ...soup, reason: "sold_out" }, { ...beef, reason: "sold_out" }], en, "en")).toBe("Just sold out, so taken off your order: 13 Won ton soup, 42 Crispy chilli beef.");
  });

  it("says that nothing was sent where the only dish of an order had just sold out", () => {
    const only = [{ ...beef, reason: "sold_out" as const, unsent: true }];
    expect(takenOffText(only, en, "en")).toBe("42 Crispy chilli beef has just sold out, so your order was not sent. Choose something else.");
    expect(takenOffText(only, zh, "zh-Hant")).toBe("42 乾炒脆牛剛剛沽清，訂單未有送出。請選擇其他項目。");
    // With another gone before it, both are said: that nothing was sent, then the other.
    expect(takenOffText([{ ...soup, reason: "sold_out" }, ...only], en, "en")).toBe(
      "42 Crispy chilli beef has just sold out, so your order was not sent. Choose something else. Just sold out, so taken off your order: 13 Won ton soup.",
    );
    expect(takenOffText([{ ...soup, reason: "sold_out" }, ...only], zh, "zh-Hant")).toBe("42 乾炒脆牛剛剛沽清，訂單未有送出。請選擇其他項目。剛剛沽清，已從你的訂單移除：13 雲吞湯。");
  });

  it("says so without a name where there is none to read", () => {
    const deleted = { number: 50, nameEn: "", nameZh: "", reason: "off_menu" as const };
    expect(takenOffText([deleted], en, "en")).toBe("Something in your order is no longer available, so it was taken off.");
    expect(takenOffText([deleted], zh, "zh-Hant")).toBe("你訂單裡有項目已沽清或已下架，已經移除。");
    expect(takenOffText([{ ...beef, reason: "off_menu" }, deleted], en, "en")).toBe(
      "No longer available, so taken off your order: 42 Crispy chilli beef. Something in your order is no longer available, so it was taken off.",
    );
  });

  it("says of a dish that changed that it is to be chosen again, by its name", () => {
    const changed = { ...beef, reason: "changed" as const };
    expect(takenOffText([changed], en, "en")).toBe("Crispy chilli beef has changed, so it was taken off your order. Choose it again.");
    expect(takenOffText([changed], zh, "zh-Hant")).toBe("乾炒脆牛的選項已更改，已從你的訂單移除。請重新選擇。");
    const all = [{ number: 1, nameEn: "Porridge", nameZh: "粥" }, changed, { ...soup, reason: "sold_out" as const }];
    expect(takenOffText(all, en, "en")).toBe(
      "Just sold out, so taken off your order: 13 Won ton soup. Crispy chilli beef has changed, so it was taken off your order. Choose it again. No longer served at this time, so taken off your order: 1 Porridge.",
    );
  });

  it("finds on an order what the menu now says is sold out, or no longer has, by two reads of it", () => {
    const before = timed([item(13, "mains"), item(42, "mains"), item(81, "mains")]);
    const now = timed([sold(13), item(81, "mains")]);
    expect(goneFromOrder(of(13, 42, 81), before, now)).toEqual([
      { number: 13, nameEn: "Dish 13", nameZh: "菜 13", reason: "sold_out" },
      { number: 42, nameEn: "Dish 42", nameZh: "菜 42", reason: "off_menu" },
    ]);
  });

  it("finds a sold-out dish on the first read too, and with timed menus one the menu does not have (DAN-279)", () => {
    expect(goneFromOrder(of(13, 42), null, timed([sold(13)])).map((gone) => [gone.number, gone.reason])).toEqual([[13, "sold_out"], [42, "off_menu"]]);
  });

  it("names a dish this visit never saw by what was kept with the order, and tells a menu that ended from a dish that left (DAN-279)", () => {
    const kept = (number: number, categoryId: string) => ({ number, itemId: `item-${number}`, nameEn: `Dish ${number}`, nameZh: `菜 ${number}`, categoryId });
    expect(goneFromOrder([kept(1, "breakfast"), kept(42, "mains")], null, timed([item(13, "mains")]))).toEqual([
      { number: 1, itemId: "item-1", nameEn: "Dish 1", nameZh: "菜 1" },
      { number: 42, itemId: "item-42", nameEn: "Dish 42", nameZh: "菜 42", reason: "off_menu" },
    ]);
  });

  it("where no menu is by time of day, takes off on the first read what the menu does not have, without a name", () => {
    expect(goneFromOrder(of(13, 42), null, menu([item(13, "mains")]))).toEqual([{ number: 42, nameEn: "", nameZh: "", reason: "off_menu" }]);
    // The same with the whole category gone, which no hours can have ended.
    expect(goneFromOrder(of(1), menu([item(1, "breakfast")], ["breakfast"]), menu([item(13, "mains")]))).toEqual([{ number: 1, nameEn: "Dish 1", nameZh: "菜 1", reason: "off_menu" }]);
  });

  it("says of a dish whose hours ended that it is no longer served (DAN-166)", () => {
    const before = timed([item(1, "breakfast"), item(13, "mains")], ["breakfast", "mains"]);
    expect(goneFromOrder(of(1), before, timed([item(13, "mains")]))).toEqual([{ number: 1, nameEn: "Dish 1", nameZh: "菜 1" }]);
  });
});

describe("what came off, where numbers move (DAN-211, text 81)", () => {
  const dishOf = (number: number, id: string, more: Record<string, unknown> = {}) => ({ id, number, categoryId: "mains", nameEn: `Dish ${id}`, nameZh: `菜 ${id}`, soldOut: false, ...more }) as unknown as MenuItem;
  const menuOf = (...items: MenuItem[]) => ({ categories: [{ id: "mains", nameEn: "Mains", nameZh: "", sort: 0 }], items, serving: null });
  const before = menuOf(dishOf(5, "a"), dishOf(6, "b"));

  it("finds a kept dish by its id: one deleted is named as it was read, never by who has its number now", () => {
    const after = menuOf(dishOf(5, "c"), dishOf(6, "b", { soldOut: true }));
    expect(goneFromOrder([{ number: 5, itemId: "a" }, { number: 6, itemId: "b" }], before, after)).toEqual([
      { number: 5, itemId: "a", nameEn: "Dish a", nameZh: "菜 a", reason: "off_menu" },
      { number: 6, itemId: "b", nameEn: "Dish b", nameZh: "菜 b", reason: "sold_out" },
    ]);
    // A visit that never saw it has no name for it.
    expect(goneFromOrder([{ number: 5, itemId: "a" }], null, after)).toEqual([{ number: 5, itemId: "a", nameEn: "", nameZh: "", reason: "off_menu" }]);
  });

  it("takes nothing off where a dish only moved to another number", () => {
    const after = menuOf(dishOf(6, "a"), dishOf(5, "b"));
    expect(goneFromOrder([{ number: 5, itemId: "a" }, { number: 6, itemId: "b" }], before, after)).toEqual([]);
  });

  it("takes off the dish that went, not the one that has its number", () => {
    const basket = [
      { number: 5, itemId: "a", qty: 1, options: [], addons: [] },
      { number: 5, itemId: "c", qty: 1, options: [], addons: [] },
    ];
    expect(without(basket, [{ number: 5, itemId: "a" }])).toEqual([basket[1]]);
    const gone = (id: string) => ({ number: 5, itemId: id, nameEn: id, nameZh: id });
    expect(mergeTakenOff([gone("a")], [gone("c"), gone("a")])).toEqual([gone("a"), gone("c")]);
    // A note closed about one dish is not one about another with the same number.
    expect(toTell([], [gone("c")], ["a"])).toEqual([gone("c")]);
    expect(toTell([], [gone("a")], ["a"])).toEqual([]);
  });

  it("names what the shop refused from the dishes that were sent", () => {
    const sent = [dishOf(5, "a")];
    expect(namedItems([5], [...sent, dishOf(5, "c")])).toEqual([{ number: 5, itemId: "a", nameEn: "Dish a", nameZh: "菜 a" }]);
  });
});

describe("what of a phone's own order comes off it (DAN-279)", () => {
  const menuNow = (items: unknown[], addons: unknown[] = []) => ({ categories: [{ id: "mains" }], items, addons }) as unknown as Menu;
  const beef = { id: "beef", number: 42, categoryId: "mains", nameEn: "Crispy chilli beef", nameZh: "乾炒脆牛", pricePence: 700, options: [{ kind: "one", choices: [{ id: "regular", pricePence: 0 }] }] };
  const line = (options: string[], addons: string[] = []) => ({ number: 42, itemId: "beef", qty: 1, options, addons });

  it("takes off the line whose choice or extra has gone, and names it, leaving the dish's other line", () => {
    const { stays, gone } = leftOut([line(["large"]), line(["regular"]), line(["regular"], ["sauce"])], null, menuNow([beef]));
    expect(stays).toEqual([line(["regular"])]);
    expect(gone).toEqual([{ number: 42, itemId: "beef", nameEn: "Crispy chilli beef", nameZh: "乾炒脆牛", reason: "changed" }]);
  });

  it("keeps an order the menu can still take, as it is", () => {
    const order = [line(["regular"]), line([])];
    const { stays, gone } = leftOut(order, null, menuNow([beef]));
    expect(stays).toBe(order);
    expect(gone).toEqual([]);
  });

  it("keeps a set meal that is short of a dish, which the guest takes off themselves (DAN-261)", () => {
    const order = [{ number: 42, itemId: "beef", qty: 1, options: [], addons: [] }];
    expect(leftOut(order, null, menuNow([{ ...beef, options: [], short: { number: 13 } }])).stays).toBe(order);
  });
});
