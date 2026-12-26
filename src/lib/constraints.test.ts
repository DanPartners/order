import { describe, expect, it } from "vitest";
import { allergensGroup, applying, carried, carriedBy, carriedIn, carriedOf, namesIn, normalizeGroups, onScreen, ownLabels, sentenceOf, stillTicked, toRead, type ConstraintGroup } from "./constraints";
import type { Addon, MenuItem, OptionChoice } from "./types";

const legal: ConstraintGroup = {
  id: "g-legal",
  nameEn: "Legal",
  nameZh: "法律",
  entries: [
    { id: "e-18", nameEn: "18+", nameZh: "十八歲以上" },
    { id: "e-knife", nameEn: "Knife", nameZh: "刀" },
  ],
  confirmEn: "I am 18 or over.",
  confirmZh: "",
  ask: "when_tagged",
  on: true,
};
const terms: ConstraintGroup = { id: "g-terms", nameEn: "Terms", nameZh: "Terms", entries: [], confirmEn: "I have read the terms.", confirmZh: "", ask: "every_order", on: true };
const item = (number: number, more: Partial<MenuItem> = {}): MenuItem => ({ id: `item-${number}`, number, categoryId: "c", nameEn: `Item ${number}`, nameZh: "", descriptionEn: "", pricePence: 100, allergens: [], soldOut: false, kind: "item", includes: [], ...more });
const choice = (id: string, constraints: string[]): OptionChoice => ({ id, nameEn: id, nameZh: id, pricePence: 0, allergens: [], constraints });

describe("what an order carries", () => {
  it("is each item's own, a set's dishes and the choices taken, and allergens alone for an item from before", () => {
    expect(carried({ allergens: ["soya"] })).toEqual(["allergens/soya"]);
    const wine = item(1, { allergens: ["sulphites"], constraints: ["allergens/sulphites", "g-legal/e-18"] });
    const bread = item(2, { allergens: ["gluten"] });
    const set = item(3, { kind: "set", includes: [{ number: 2, qty: 1 }] });
    const refs = carriedIn(
      [
        { item: wine, choices: [], extras: [] },
        { item: set, choices: [choice("gift", ["g-legal/e-knife"])], extras: [] },
      ],
      [wine, bread, set],
    );
    expect(refs.sort()).toEqual(["allergens/gluten", "allergens/sulphites", "g-legal/e-18", "g-legal/e-knife"]);
  });

  it("counts what the extras bring (DAN-310): it is asked, and sent as on the screen", () => {
    const extra = (more: Partial<Addon>): Addon => ({ id: "x", nameEn: "X", nameZh: "", scope: "item", level: "item", targets: ["item-2"], kind: "fixed", value: 50, auto: false, required: false, ...more });
    const bread = item(2, { allergens: ["gluten"] });
    const cheese = extra({ allergens: ["milk"], constraints: ["allergens/milk"] });
    const rum = extra({ allergens: [], constraints: ["g-legal/e-18"] });
    expect(carriedIn([{ item: bread, choices: [], extras: [cheese, rum] }], [bread]).sort()).toEqual(["allergens/gluten", "allergens/milk", "g-legal/e-18"]);
    // Money off is no food, and a cloud from before says nothing of any.
    expect(carriedIn([{ item: bread, choices: [], extras: [{ ...cheese, value: -50 }, extra({})] }], [bread])).toEqual(["allergens/gluten"]);
  });
});

describe("what a set meal carries, on its page and its row (DAN-211, text 69)", () => {
  it("is its own and each of its dishes', the shop's groups among them, once", () => {
    const wine = item(1, { allergens: ["sulphites"], constraints: ["allergens/sulphites", "g-legal/e-18"] });
    const rice = item(2, { allergens: ["sulphites", "soya"] });
    const set = item(3, { kind: "set", constraints: ["g-legal/e-knife"], includes: [{ number: 1, qty: 1 }, { number: 2, qty: 2 }, { number: 9, qty: 1 }] });
    expect(carriedBy(set, [wine, rice, set]).sort()).toEqual(["allergens/soya", "allergens/sulphites", "g-legal/e-18", "g-legal/e-knife"]);
    expect(carriedBy(rice, [wine, rice, set])).toEqual(["allergens/sulphites", "allergens/soya"]);
  });

  it("counts a dish that is sold out, and one listed in two entries once", () => {
    const wine = item(1, { soldOut: true, allergens: ["sulphites"], constraints: ["allergens/sulphites", "g-legal/e-18"] });
    const set = item(3, { kind: "set", includes: [{ number: 1, qty: 1 }, { number: 1, qty: 2 }] });
    expect(carriedBy(set, [wine, set])).toEqual(["allergens/sulphites", "g-legal/e-18"]);
    expect(carriedIn([{ item: set, choices: [], extras: [] }], [wine, set])).toEqual(["allergens/sulphites", "g-legal/e-18"]);
  });
});

describe("the groups a customer confirms", () => {
  const groups = [allergensGroup(true), legal, terms];

  it("are those that are on, and asked on every order or carried by something in it", () => {
    expect(applying(groups, []).map((group) => group.id)).toEqual(["allergens", "g-terms"]);
    expect(applying(groups, ["g-legal/e-18"]).map((group) => group.id)).toEqual(["allergens", "g-legal", "g-terms"]);
    // Switched off, a group asks nothing; allergens asked only when carried wait for an allergen.
    const quiet = [{ ...allergensGroup(true), ask: "when_tagged" as const }, { ...legal, on: false }];
    expect(applying(quiet, ["g-legal/e-18"])).toEqual([]);
    expect(applying(quiet, ["allergens/soya"]).map((group) => group.id)).toEqual(["allergens"]);
  });

  it("name what the order carries from each of the shop's own groups, in the language shown", () => {
    const refs = ["allergens/soya", "g-legal/e-knife", "g-legal/e-18"];
    expect(namesIn(legal, refs, "en")).toEqual(["18+", "Knife"]);
    expect(ownLabels(refs, groups, "zh-Hant")).toEqual([{ id: "g-legal", name: "法律", names: ["十八歲以上", "刀"] }]);
    expect(ownLabels(["allergens/soya"], groups, "en")).toEqual([]);
    // A sentence written in one language is shown in both.
    expect(sentenceOf(legal, "zh-Hant")).toBe("I am 18 or over.");
  });

  it("always include allergens: switched on where the cloud sends no allergens group, and as the shop set it where it does", () => {
    expect(normalizeGroups(undefined).map((group) => [group.id, group.on])).toEqual([["allergens", true]]);
    expect(normalizeGroups([legal]).map((group) => [group.id, group.on])).toEqual([
      ["allergens", true],
      ["g-legal", true],
    ]);
    expect(normalizeGroups([{ ...allergensGroup(false) }, legal])[0].on).toBe(false);
  });
});

describe("a group's tick (DAN-218)", () => {
  const allergens = allergensGroup(true);
  const milk = ["allergens/milk", "g-legal/e-18"];
  const nuts = ["allergens/milk", "g-legal/e-18", "allergens/nuts"];

  it("is for what the order carried of the group when it was ticked", () => {
    expect(carriedOf(allergens, nuts)).toEqual(["allergens/milk", "allergens/nuts"]);
    expect(stillTicked(undefined, [])).toBe(false);
    expect(stillTicked(carriedOf(allergens, milk), carriedOf(allergens, milk))).toBe(true);
  });

  it("is asked again when a dish added since brings an allergen that was not listed", () => {
    expect(stillTicked(carriedOf(allergens, milk), carriedOf(allergens, nuts))).toBe(false);
    // Ticked when nothing was listed, and now something is.
    expect(stillTicked([], ["allergens/milk"])).toBe(false);
    // The shop's own group has nothing new to read, so its tick stands.
    expect(stillTicked(carriedOf(legal, milk), carriedOf(legal, nuts))).toBe(true);
  });

  it("stands when more of the same is added, and when what was new comes off again", () => {
    expect(stillTicked(["allergens/milk", "allergens/nuts"], ["allergens/milk"])).toBe(true);
    expect(stillTicked(["allergens/milk"], ["allergens/milk"])).toBe(true);
    expect(stillTicked([], [])).toBe(true);
  });
});

describe("the list that was on the screen goes with the tick (DAN-211, text 81)", () => {
  const groups = [{ id: "allergens" }, { id: "g-legal" }];

  it("joins what was listed under each group asked, at the moment it was ticked", () => {
    const ticked = { allergens: ["allergens/eggs", "allergens/soya"], "g-legal": ["g-legal/e-18"], "g-gone": ["g-gone/x"] };
    // Not what a group no longer asked was ticked with.
    expect(onScreen(groups, ticked)).toEqual(["allergens/eggs", "allergens/soya", "g-legal/e-18"]);
  });

  it("is empty where nothing was listed: an allergen added since is then not confirmed", () => {
    expect(onScreen(groups.slice(0, 1), { allergens: [] })).toEqual([]);
    expect(onScreen([], {})).toEqual([]);
  });
});

describe("what the shop has not given is read before the tick too (DAN-309)", () => {
  const rows = (...names: string[]) => names.map((nameEn) => ({ allergens: { listed: [], notGivenFor: [{ nameEn, nameZh: "" }], known: true } }));
  const allergens = allergensGroup();
  const milk = ["allergens/milk", "g-legal/e-18"];

  it("so a tick comes off for something added since with nothing filled in, and stands with it off again", () => {
    const before = toRead(allergens, milk, rows("Curry"));
    expect(stillTicked(before, toRead(allergens, milk, rows("Curry", "Curry")))).toBe(true);
    expect(stillTicked(before, toRead(allergens, milk, rows("Curry", "Plain rice")))).toBe(false);
    expect(stillTicked(before, toRead(allergens, milk, []))).toBe(true);
  });

  it("is of the allergens alone: a tick on a group of the shop's own stands", () => {
    expect(toRead(legal, milk, rows("Curry"))).toEqual(["g-legal/e-18"]);
  });

  it("and is never sent to the shop, which knows it", () => {
    expect(onScreen([allergens, legal], { allergens: toRead(allergens, milk, rows("Curry", "三/四")), "g-legal": toRead(legal, milk, rows("Curry")) })).toEqual(milk);
  });
});

describe("a tick taken off (DAN-211, text 81)", () => {
  it("does not stand, whatever is listed, and sends no list", () => {
    expect(stillTicked(null, [])).toBe(false);
    expect(stillTicked(null, ["allergens/eggs"])).toBe(false);
    expect(onScreen([{ id: "allergens" }], { allergens: null })).toEqual([]);
  });
});
