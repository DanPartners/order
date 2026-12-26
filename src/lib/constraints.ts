import { bringsSomething, withParts, type AllergenRow, type BasketLine } from "./basket";
import { ALLERGENS, type Allergen, type MenuItem } from "./types";

/**
 * Constraints (DAN-69): what a customer reads and confirms before ordering.
 *
 * A shop has groups of them: allergens, and any of its own (an age limit, its
 * terms). An item and an option choice carry entries of a group, as
 * `group/entry`. A group that is `on` is confirmed at checkout: on every
 * order (`every_order`), or only when something in the order carries one of
 * its entries (`when_tagged`). One tick for each group, and the shop refuses
 * the order without it.
 */
export type ConstraintEntry = { id: string; nameEn: string; nameZh: string };
export type ConstraintGroup = {
  id: string;
  nameEn: string;
  nameZh: string;
  entries: ConstraintEntry[];
  /** What the customer agrees to by ticking. */
  confirmEn: string;
  confirmZh: string;
  ask: "every_order" | "when_tagged";
  on: boolean;
};

export const ALLERGENS_GROUP = "allergens";
export const CONSTRAINT_FIELDS = "id nameEn nameZh entries { id nameEn nameZh } confirmEn confirmZh ask on";

/** The allergens group, for a shop whose cloud is from before constraints: on, asked on every order. */
export function allergensGroup(on = true): ConstraintGroup {
  return {
    id: ALLERGENS_GROUP,
    nameEn: "Allergens",
    nameZh: "致敏原",
    entries: ALLERGENS.map((allergen) => ({ id: allergen, nameEn: allergen, nameZh: allergen })),
    confirmEn: "",
    confirmZh: "",
    ask: "every_order",
    on,
  };
}

/**
 * What the shop sent, read leniently. Without the allergens group, it is
 * added switched on (the cautious side): its on and off comes from the
 * shop's groups alone.
 */
export function normalizeGroups(raw: unknown): ConstraintGroup[] {
  const list = Array.isArray(raw) ? (raw as Partial<ConstraintGroup>[]) : [];
  const groups = list
    .filter((group) => typeof group?.id === "string" && group.id)
    .map(
      (group): ConstraintGroup => ({
        id: group.id as string,
        nameEn: group.nameEn ?? "",
        nameZh: group.nameZh ?? "",
        entries: (group.entries ?? []).filter((entry) => typeof entry?.id === "string").map((entry) => ({ id: entry.id, nameEn: entry.nameEn ?? "", nameZh: entry.nameZh ?? "" })),
        confirmEn: group.confirmEn ?? "",
        confirmZh: group.confirmZh ?? "",
        ask: group.ask === "when_tagged" ? "when_tagged" : "every_order",
        on: group.on !== false,
      }),
    );
  return groups.some((group) => group.id === ALLERGENS_GROUP) ? groups : [allergensGroup(), ...groups];
}

const groupOf = (ref: string) => ref.slice(0, Math.max(0, ref.indexOf("/")));

/** Everything an item, a choice or an extra carries. One from before constraints has its allergens only. */
export function carried(thing: { constraints?: string[] | null; allergens?: Allergen[] | null }): string[] {
  return [...new Set([...(thing.allergens ?? []).map((allergen) => `${ALLERGENS_GROUP}/${allergen}`), ...(thing.constraints ?? [])])];
}

/** Everything a dish carries, itself and in the dishes it includes (DAN-211, text 69). */
export function carriedBy(item: MenuItem, items: MenuItem[]): string[] {
  return [...new Set(withParts(item, items).flatMap(carried))];
}

/** Everything the order carries: the dishes, the dishes of a set meal, the choices taken, and the extras (DAN-310). */
export function carriedIn(basketLines: Pick<BasketLine, "item" | "choices" | "extras">[], items: MenuItem[]): string[] {
  const found = new Set<string>();
  for (const { item, choices, extras } of basketLines) {
    for (const ref of carriedBy(item, items)) found.add(ref);
    for (const thing of [...choices, ...extras.filter(bringsSomething)]) for (const ref of carried(thing)) found.add(ref);
  }
  return [...found];
}

/** The groups the customer confirms for an order carrying `refs`, by the cloud's rule. */
export function applying(groups: ConstraintGroup[], refs: string[]): ConstraintGroup[] {
  return groups.filter((group) => group.on && (group.ask === "every_order" || refs.some((ref) => groupOf(ref) === group.id)));
}

/** What the order carries of one group, as `group/entry`: what the customer reads before ticking it. */
export function carriedOf(group: Pick<ConstraintGroup, "id">, refs: string[]): string[] {
  return refs.filter((ref) => groupOf(ref) === group.id);
}

/** Before the name of a thing the shop has not given the allergens of: something to read, and no entry (`group/entry`). */
const NOT_GIVEN = "?";

/** What the customer reads of a group before ticking it: what the order carries of it and, for the allergens, what the shop has not given them for (DAN-309). */
export function toRead(group: Pick<ConstraintGroup, "id">, refs: string[], rows: Pick<AllergenRow, "allergens">[]): string[] {
  const missing = group.id === ALLERGENS_GROUP ? rows.flatMap(({ allergens }) => allergens.notGivenFor.map((each) => `${NOT_GIVEN}${each.nameEn || each.nameZh}`)) : [];
  return [...carriedOf(group, refs), ...new Set(missing)];
}

/**
 * Whether a group's tick still stands (DAN-218). A tick is for what was listed
 * when it was given (`ticked`; none, not ticked). The order can still change
 * beside it, so something new on the list, an allergen that came with another
 * dish, asks for the tick again. With that dish off again, it stands. Null: the
 * tick was taken off, and is asked for again whatever is listed (DAN-211, text 81).
 */
export function stillTicked(ticked: string[] | null | undefined, listed: string[]): boolean {
  return Array.isArray(ticked) && listed.every((ref) => ticked.includes(ref));
}

/**
 * What was on the screen when the boxes were ticked: for each group asked, what was listed under it then, all in one
 * list, as the shop takes it beside the ticks (DAN-211, text 81). A tick stands for that list, so the shop does not take
 * it for anything the order has come to carry since. Empty where nothing was listed. What it has not given itself is
 * not sent back to it.
 */
export function onScreen(asked: Pick<ConstraintGroup, "id">[], ticked: Record<string, string[] | null | undefined>): string[] {
  return asked.flatMap((group) => ticked[group.id] ?? []).filter((ref) => !ref.startsWith(NOT_GIVEN));
}

export const nameOf = (named: { nameEn: string; nameZh: string }, locale: string) => (locale === "zh-Hant" ? named.nameZh || named.nameEn : named.nameEn || named.nameZh);
export const sentenceOf = (group: ConstraintGroup, locale: string) => (locale === "zh-Hant" ? group.confirmZh || group.confirmEn : group.confirmEn || group.confirmZh);

/** The names of a group's entries among `refs`, in the group's order. */
export function namesIn(group: ConstraintGroup, refs: string[], locale: string): string[] {
  const held = new Set(refs);
  return group.entries.filter((entry) => held.has(`${group.id}/${entry.id}`)).map((entry) => nameOf(entry, locale));
}

/** What is carried from the shop's own groups (allergens are shown in their own words), group by group. */
export function ownLabels(refs: string[], groups: ConstraintGroup[], locale: string): { id: string; name: string; names: string[] }[] {
  return groups
    .filter((group) => group.id !== ALLERGENS_GROUP)
    .map((group) => ({ id: group.id, name: nameOf(group, locale), names: namesIn(group, refs, locale) }))
    .filter((group) => group.names.length > 0);
}
