import { describe, expect, it } from "vitest";
import { lines } from "./basket";
import { COPY, errorKey, type CopyKey } from "./i18n";
import { mergeTakenOff, namedItems, nothingServedNow, readAgainIn, readServing, refusedNumbers, servingLine, startsAgain, stoppedServing, takenOffText, toTell, withServed, without } from "./serving";
import type { Category, MenuItem } from "./types";

const en = (key: CopyKey) => COPY.en[key];
const zh = (key: CopyKey) => COPY["zh-Hant"][key];

const category = (id: string, sort = 0): Category => ({ id, nameEn: id, nameZh: id, sort }) as unknown as Category;
const item = (number: number, categoryId: string): MenuItem =>
  ({ id: `item-${number}`, number, categoryId, nameEn: `Dish ${number}`, nameZh: `菜 ${number}`, pricePence: 500, allergens: [], includes: [], soldOut: false, photo: null }) as unknown as MenuItem;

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
    expect(stoppedServing([14, 12, 30, 31, 12, 99], before, now)).toEqual([
      { number: 12, nameEn: "Dish 12", nameZh: "菜 12" },
      { number: 14, nameEn: "Dish 14", nameZh: "菜 14" },
    ]);
    // Nothing changed: nothing comes off.
    expect(stoppedServing([12, 30], before, before)).toEqual([]);
    // A dish that could not be ordered before did not stop being served now.
    const marked = { ...before, items: before.items.map((entry) => (entry.number === 12 ? { ...entry, notServed: true } : entry)) };
    expect(stoppedServing([12], marked, now)).toEqual([]);
  });

  it("takes the items the shop refused off an order, by the numbers it named", () => {
    expect(refusedNumbers({ numbers: "12,14" })).toEqual([12, 14]);
    expect(refusedNumbers({ numbers: " 12 , x, 0, 14.5, 1000, 7" })).toEqual([12, 7]);
    expect(refusedNumbers({})).toEqual([]);
    expect(refusedNumbers({ numbers: 12 })).toEqual([]);

    const items = [item(12, "breakfast"), item(14, "breakfast")];
    const gone = namedItems([14, 12, 14, 50], items);
    expect(gone).toEqual([
      { number: 12, nameEn: "Dish 12", nameZh: "菜 12" },
      { number: 14, nameEn: "Dish 14", nameZh: "菜 14" },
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
    expect(toTell([], [a], [12])).toEqual([]);
    // More has gone since: the whole list is said again.
    expect(toTell([], [a, b], [12])).toEqual([a, b]);
  });
});
