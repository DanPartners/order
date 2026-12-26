import { describe, expect, it } from "vitest";
import { lines } from "./basket";
import { COPY, type CopyKey } from "./i18n";
import { goneItself, readRefusal, refusalStands, refusalText, stillSaid, usesShort } from "./refusal";
import type { MenuItem } from "./types";

const dish = (number: number, nameEn: string, nameZh: string, includes: { number: number; qty: number }[] = []): MenuItem => ({
  id: `item-${number}`, number, categoryId: "c", nameEn, nameZh, descriptionEn: "", pricePence: 100, allergens: [], soldOut: false, kind: includes.length ? "set" : "item", includes,
});
const MENU = [dish(13, "Won ton soup", "雲吞湯"), dish(25, "Sweet & sour pork", "咕嚕肉"), dish(81, "Egg fried rice", "蛋炒飯"), dish(100, "Set meal for one", "一人套餐", [{ number: 25, qty: 1 }, { number: 81, qty: 1 }])];
const en = (key: CopyKey) => COPY.en[key];
const zh = (key: CopyKey) => COPY["zh-Hant"][key];
const order = (...entries: [number, number][]) => lines(entries.map(([number, qty]) => ({ number, qty, options: [], addons: [] })), MENU);
const said = (code: string, item: number, short: number, left: number) => readRefusal(code, { item, short, left }, MENU)!;

describe("a refusal that names what is short (DAN-261)", () => {
  it("is read from the three numbers beside the code, with the menu's names", () => {
    expect(said("sold_out", 100, 25, 0)).toEqual({
      code: "sold_out",
      item: { number: 100, itemId: "item-100", nameEn: "Set meal for one", nameZh: "一人套餐" },
      short: { number: 25, itemId: "item-25", nameEn: "Sweet & sour pork", nameZh: "咕嚕肉" },
      left: 0,
    });
  });

  it("is nothing without the numbers, or for any other code: an older cloud's refusal reads as before", () => {
    expect(readRefusal("sold_out", {}, MENU)).toBeNull();
    expect(readRefusal("bad_item", {}, MENU)).toBeNull();
    expect(readRefusal("sold_out", { item: "13", short: 13, left: 0 }, MENU)).toBeNull();
    expect(readRefusal("not_served", { item: 13, short: 13, left: 0 }, MENU)).toBeNull();
  });

  it("says how many are left of the dish that is short", () => {
    expect(refusalText(said("sold_out", 81, 81, 2), en, "en")).toBe("Only 2 left of 81 Egg fried rice. Take one off to go on.");
    expect(refusalText(said("sold_out", 81, 81, 2), zh, "zh-Hant")).toBe("81 蛋炒飯只剩 2 份，請減少數量再試。");
    // A set short by count: the dish that is short is named, not the set.
    expect(refusalText(said("sold_out", 100, 25, 2), en, "en")).toBe("Only 2 left of 25 Sweet & sour pork. Take one off to go on.");
  });

  it("names the set meal and the dish of it that is sold out", () => {
    expect(refusalText(said("sold_out", 100, 25, 0), en, "en")).toBe("100 Set meal for one cannot be made now: 25 Sweet & sour pork is sold out. Take it off to go on.");
    expect(refusalText(said("sold_out", 100, 25, 0), zh, "zh-Hant")).toBe("100 一人套餐暫時未能供應：25 咕嚕肉已沽清。請移除後再試。");
  });

  it("names the set meal alone where a dish of it is off the menu", () => {
    expect(refusalText(said("bad_item", 100, 25, 0), en, "en")).toBe("100 Set meal for one cannot be made now. Take it off to go on.");
    expect(refusalText(said("bad_item", 100, 25, 0), zh, "zh-Hant")).toBe("100 一人套餐暫時未能供應，請移除後再試。");
  });

  it("has no words of its own for a dish that is gone itself: that one comes off, and the note names it", () => {
    for (const refusal of [said("sold_out", 13, 13, 0), said("unknown_item", 13, 13, 0)]) {
      expect(goneItself(refusal)).toBe(true);
      expect(refusalText(refusal, en, "en")).toBeNull();
    }
    expect(goneItself(said("sold_out", 100, 25, 0))).toBe(false);
    expect(goneItself(said("sold_out", 81, 81, 2))).toBe(false);
    expect(goneItself(said("bad_item", 100, 25, 0))).toBe(false);
  });

  it("stands while the order still has more of the dish than is left, counting what the sets hold", () => {
    const rice = said("sold_out", 81, 81, 2);
    expect(refusalStands(rice, order([81, 1], [100, 3]), false)).toBe(true);
    // The rice on its own is off: three sets still want three.
    expect(refusalStands(rice, order([100, 3]), false)).toBe(true);
    expect(refusalStands(rice, order([100, 2]), false)).toBe(false);
    expect(refusalStands(rice, order([81, 3]), false)).toBe(true);
    expect(refusalStands(rice, order([81, 2]), false)).toBe(false);
  });

  it("stands for a set while the menu marks it short, and for a dish gone itself while it is on the order", () => {
    // The order's lines with the menu as read now, which marks the set as short.
    const marked = lines([{ number: 100, qty: 1, options: [], addons: [] }], MENU.map((entry) => (entry.number === 100 ? { ...entry, short: { number: 25, reason: "sold_out" as const } } : entry)));
    for (const refusal of [said("sold_out", 100, 25, 0), said("bad_item", 100, 25, 0)]) {
      expect(refusalStands(refusal, marked, false)).toBe(true);
      // The dish is back: the menu as read since marks the set no longer, so it is not told to take it off.
      expect(refusalStands(refusal, order([100, 1]), false)).toBe(false);
      // The menu has not been read since the refusal: it cannot say otherwise, and the refusal is not swallowed.
      expect(refusalStands(refusal, order([100, 1]), true)).toBe(true);
      expect(refusalStands(refusal, order([13, 1]), true)).toBe(false);
    }
    expect(refusalStands(said("sold_out", 13, 13, 0), order([13, 1]), false)).toBe(true);
    expect(refusalStands(said("sold_out", 13, 13, 0), order([81, 1]), false)).toBe(false);
  });

  it("is kept, for a send or a delivery's price, only while it is still so", () => {
    const [then, since] = [{}, {}];
    const set = { code: "sold_out", short: said("sold_out", 100, 25, 0), menu: then };
    expect(stillSaid(set, order([100, 1]), then)).toBe(set);
    // Taken off the order.
    expect(stillSaid(set, order([13, 1]), since)).toBeNull();
    // A dish gone itself, once it is off.
    const gone = { code: "sold_out", short: said("sold_out", 13, 13, 0), menu: then };
    expect(stillSaid(gone, order([13, 1]), since)).toBe(gone);
    expect(stillSaid(gone, order([81, 1]), since)).toBeNull();
    // One that named nothing is not the order's to answer: an address too far, say.
    const far = { code: "delivery_area", short: null, menu: then };
    expect(stillSaid(far, order([13, 1]), since)).toBe(far);
    expect(stillSaid(null, order([13, 1]), then)).toBeNull();
  });

  it("marks the lines to take from: each that holds the dish short by count, or the set itself", () => {
    const [rice, soup, set] = order([81, 1], [13, 1], [100, 1]);
    expect([rice, soup, set].map((line) => usesShort(said("sold_out", 81, 81, 1), line))).toEqual([true, false, true]);
    expect([rice, soup, set].map((line) => usesShort(said("sold_out", 100, 81, 0), line))).toEqual([false, false, true]);
    expect([rice, soup, set].map((line) => usesShort(said("sold_out", 13, 13, 0), line))).toEqual([false, false, false]);
  });
});
