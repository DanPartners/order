import { ALLERGENS, type Addon, type Allergen, type MenuItem, type OptionChoice, type OrderLineInput, type PricedLine, type TableGuest } from "./types";

/** The server's limits, mirrored so the basket never builds an order it will refuse. */
export const MAX_QTY = 20;
export const MAX_LINES = 30;
export const MAX_ORDER_PENCE = 50_000;

/**
 * One line of the basket: a dish, how many, and how it is taken (the ids of
 * the option choices and of the add-ons for the dish). The same dish taken
 * two ways is two lines. A line of a table's shared cart (DAN-136) also has
 * its id there and who added it: two guests' lines of the same dish are two
 * lines. `itemId`: the dish's own id (`MenuItem.id`), as the shop may give its
 * number to another (DAN-211, text 81). A line kept from before has none.
 */
/**
 * `nameEn`, `nameZh`, `categoryId`: the dish as this menu last had it, kept with a phone's own order so that one the
 * menu has no longer can still be named, and told apart from one whose hours have ended (DAN-279).
 */
export type BasketEntry = { number: number; itemId?: string; qty: number; options: string[]; addons: string[]; id?: string; by?: TableGuest; nameEn?: string; nameZh?: string; categoryId?: string };
export type Basket = BasketEntry[];

type Taken = Pick<BasketEntry, "number" | "itemId" | "options" | "addons">;

/** A dish as something of this site's names it: by its number, and by its id where that is known. */
export type DishRef = { number: number; itemId?: string };

/** Whether two name one dish: by their ids, and by the numbers only where one of them has none. */
export const sameDish = (a: DishRef, b: DishRef) => (a.itemId && b.itemId ? a.itemId === b.itemId : a.number === b.number);

/** A dish of the menu, as it is named. */
export const refOf = (item: Pick<MenuItem, "number" | "id">): DishRef => ({ number: item.number, itemId: item.id });

/** The dish on this menu that is meant: the one with its id, or with no id known the one that has its number. */
export function dishOf<T extends Pick<MenuItem, "number" | "id">>(items: T[], dish: DishRef): T | undefined {
  return items.find((item) => (dish.itemId ? item.id === dish.itemId : item.number === dish.number));
}

/** What tells one line from another: the dish, and how it is taken. */
export function keyOf(entry: Taken): string {
  return `${entry.itemId ?? entry.number}|${[...entry.options].sort().join(",")}|${[...entry.addons].sort().join(",")}`;
}

export const sameWay = (a: string[], b: string[]) => [...a].sort().join(",") === [...b].sort().join(",");

/** A dish as it comes, with nothing chosen. */
export const plain = (item: Pick<MenuItem, "number" | "id">): Taken => ({ ...refOf(item), options: [], addons: [] });

/** What is kept of a dish beside its number and id, where it is known. */
function remembered({ nameEn, nameZh, categoryId }: { nameEn?: unknown; nameZh?: unknown; categoryId?: unknown }) {
  return {
    ...(typeof nameEn === "string" ? { nameEn: nameEn.slice(0, 200) } : {}),
    ...(typeof nameZh === "string" ? { nameZh: nameZh.slice(0, 200) } : {}),
    ...(typeof categoryId === "string" && DISH_ID.test(categoryId) ? { categoryId } : {}),
  };
}

/** The order with each dish this menu has as the menu has it now (`remembered`). The same order where nothing is new. */
export function named(basket: Basket, items: Pick<MenuItem, "number" | "id" | "nameEn" | "nameZh" | "categoryId">[]): Basket {
  let changed = false;
  const next = basket.map((entry) => {
    const item = dishOf(items, entry);
    if (!item) return entry;
    const kept = remembered({ nameEn: item.nameEn, nameZh: item.nameZh ?? "", categoryId: item.categoryId });
    if (entry.nameEn === kept.nameEn && entry.nameZh === kept.nameZh && entry.categoryId === kept.categoryId) return entry;
    changed = true;
    return { ...entry, ...kept };
  });
  return changed ? next : basket;
}

/** Adds to a line (or takes from it, with a minus). A line at nothing goes; a new line is refused once the basket is full. */
export function add(basket: Basket, taken: Taken, by = 1): Basket {
  const at = basket.findIndex((entry) => sameDish(entry, taken) && sameWay(entry.options, taken.options) && sameWay(entry.addons, taken.addons));
  if (at < 0) {
    if (by <= 0 || basket.length >= MAX_LINES) return basket;
    const dish = taken.itemId ? { number: taken.number, itemId: taken.itemId } : { number: taken.number };
    return [...basket, { ...dish, ...remembered(taken as Partial<BasketEntry>), qty: Math.min(MAX_QTY, by), options: [...taken.options], addons: [...taken.addons] }];
  }
  const qty = Math.min(MAX_QTY, Math.max(0, basket[at].qty + by));
  return qty === 0 ? basket.filter((_, index) => index !== at) : basket.map((entry, index) => (index === at ? { ...entry, qty } : entry));
}

/** How many more of a dish taken one way the order takes, and why it takes none. */
export type Room = { left: number; full: "line" | "order" | null };

/**
 * The shop takes 20 on a line and 30 lines (DAN-211, text 29): what is left of them for a dish taken this way. `mine`:
 * the lines it would join, which at a table are this guest's own; the 30 are everybody's.
 */
export function roomFor(basket: Basket, taken: Taken, mine: Basket = basket): Room {
  const line = mine.find((entry) => sameDish(entry, taken) && sameWay(entry.options, taken.options) && sameWay(entry.addons, taken.addons));
  if (line) return { left: Math.max(0, MAX_QTY - line.qty), full: line.qty >= MAX_QTY ? "line" : null };
  return basket.length >= MAX_LINES ? { left: 0, full: "order" } : { left: MAX_QTY, full: null };
}

/** How many of a dish are in the basket, however they are taken. */
export function countOf(basket: Basket, item: Pick<MenuItem, "number" | "id">): number {
  return basket.filter((entry) => sameDish(entry, refOf(item))).reduce((sum, entry) => sum + entry.qty, 0);
}

/**
 * The one plain line of a dish, when the card can change its quantity itself:
 * no options, no extras, and a single line on the bill. Null when the dish
 * asks how it is taken, or is on the bill more than one way.
 */
export function plainLineOf(basket: Basket, item: Pick<MenuItem, "number" | "id">): BasketEntry | null {
  const lines = basket.filter((entry) => sameDish(entry, refOf(item)));
  if (lines.length !== 1) return null;
  const line = lines[0];
  return line.options.length === 0 && line.addons.length === 0 ? line : null;
}

export type BasketLine = {
  key: string;
  /** The line as it is kept in the basket, for adding to it and taking from it. */
  entry: BasketEntry;
  item: MenuItem;
  qty: number;
  /** The choices taken, in the dish's own order. */
  choices: OptionChoice[];
  /** The add-ons for the dish that were ticked, in the shop's order. Required ones are the shop's to add. */
  addons: Addon[];
  /** Every extra that comes with it: the ones ticked, and the ones the shop always adds (DAN-310). */
  extras: Addon[];
  /** One of the dish with its choices: the menu's price and what each choice adds. */
  unitPence: number;
};

/**
 * What the first choices of a dish are: one of each "choose one" group (its
 * first), none of the others. What the shop takes when nothing is named.
 */
export function firstChoices(item: MenuItem): string[] {
  return (item.options ?? []).filter((group) => group.kind === "one" && group.choices.length > 0).map((group) => group.choices[0].id);
}

/**
 * The price a dish has on the menu (DAN-211, text 30): the least it can be had
 * for. Its own price and, for each group where one must be chosen, the
 * cheapest choice, also one that takes money off. `from`: the choices of such
 * a group differ in price, so it can cost more.
 */
export function leastPrice(item: Pick<MenuItem, "pricePence" | "options">): { pence: number; from: boolean } {
  const prices = (item.options ?? []).filter((group) => group.kind === "one" && group.choices.length > 0).map((group) => group.choices.map((choice) => choice.pricePence));
  return {
    pence: prices.reduce((sum, each) => sum + Math.min(...each), item.pricePence),
    from: prices.some((each) => each.some((price) => price !== each[0])),
  };
}

/**
 * One of a dish with its extras (DAN-211, text 30): the ones ticked, and the
 * ones the shop always includes. As at the shop, money off stops at nothing.
 * Null once one that applies is a percentage: what that comes to is the
 * shop's to work out.
 */
export function unitWithExtras(unitPence: number, dishAddons: Addon[], ticked: string[]): number | null {
  const applied = dishAddons.filter((addon) => addon.required || ticked.includes(addon.id));
  if (applied.some((addon) => addon.kind === "percent")) return null;
  return applied.reduce((sum, addon) => Math.max(0, sum + addon.value), unitPence);
}

/**
 * What is still chosen of a dish as the menu has it now (DAN-279): a choice that has gone is dropped, and where one had
 * to be taken, the first of those left is, as on opening.
 */
export function choicesNow(item: Pick<MenuItem, "options">, ids: string[]): string[] {
  return (item.options ?? []).flatMap((group) => {
    const picked = group.choices.filter((choice) => ids.includes(choice.id)).map((choice) => choice.id);
    if (group.kind !== "one") return picked;
    return (picked.length > 0 ? picked : group.choices.map((choice) => choice.id)).slice(0, 1);
  });
}

/** The choices of a dish that the ids name, or null when they do not fit the dish as it is now. */
function choicesFor(item: MenuItem, ids: string[]): OptionChoice[] | null {
  const groups = item.options ?? [];
  if (ids.some((id) => !groups.some((group) => group.choices.some((choice) => choice.id === id)))) return null;
  const taken: OptionChoice[] = [];
  for (const group of groups) {
    const picked = group.choices.filter((choice) => ids.includes(choice.id));
    if (group.kind === "one" && picked.length > 1) return null;
    // None named (the group was added since): the first, as the shop itself would take.
    taken.push(...(group.kind === "one" && picked.length === 0 ? group.choices.slice(0, 1) : picked));
  }
  return taken;
}

/**
 * The extras a dish has (DAN-86): its own, and those of its category. One on
 * a category that names none is on every category.
 */
export function extrasFor(item: Pick<MenuItem, "id" | "categoryId">, shopAddons: Addon[]): Addon[] {
  return shopAddons.filter((addon) =>
    addon.level === "category" ? addon.targets.length === 0 || addon.targets.includes(item.categoryId) : addon.level === "item" && addon.targets.includes(item.id),
  );
}

/** Cannot be ordered now: sold out, or a set meal short of a dish (DAN-261). `lines` keeps a short set on the order. */
export const offSale = (item: Pick<MenuItem, "soldOut" | "short">) => item.soldOut || Boolean(item.short);

/**
 * The basket against the menu as it is now. A line is left out when its dish
 * has gone, sold out or is not served at this time of day (DAN-166), or when
 * what was chosen no longer fits it (the owner changed its options since):
 * the shop would refuse it. `held`: the lines are the shop's, on a table's cart
 * or on an order already sent from here, and are what is sent or paid for, so a
 * dish this menu calls sold out or out of its hours stays (DAN-261), with its
 * price and its allergens. A dish is found by its id, under whatever number it
 * has now, and never drawn as another that has its old one (DAN-211, text 81).
 */
export function lines(basket: Basket, items: MenuItem[], shopAddons: Addon[] = [], held = false): BasketLine[] {
  return basket.flatMap((entry) => {
    const item = dishOf(items, entry);
    if (!item || (!held && (item.soldOut || item.notServed)) || entry.qty < 1) return [];
    // An extra this dish no longer has (the owner moved or removed it) leaves the line out, as the shop would refuse it.
    const forDish = extrasFor(item, shopAddons);
    const choices = choicesFor(item, entry.options);
    if (!choices || entry.addons.some((id) => !forDish.some((addon) => addon.id === id))) return [];
    return [
      {
        key: entry.id ?? keyOf(entry),
        entry,
        item,
        qty: entry.qty,
        choices,
        addons: forDish.filter((addon) => entry.addons.includes(addon.id)),
        extras: forDish.filter((addon) => addon.required || entry.addons.includes(addon.id)),
        unitPence: item.pricePence + choices.reduce((sum, choice) => sum + choice.pricePence, 0),
      },
    ];
  });
}

export function count(basketLines: BasketLine[]): number {
  return basketLines.reduce((sum, line) => sum + line.qty, 0);
}

/**
 * The dishes with their choices, and no add-ons. For display only: it is
 * the whole bill only where the shop has no add-ons; otherwise the shop
 * works the bill out (`quote`), and always when the order is placed.
 */
export function total(basketLines: BasketLine[]): number {
  return basketLines.reduce((sum, line) => sum + line.unitPence * line.qty, 0);
}

/** A line as a bill lists it, where the shop has no add-ons to work out: the dishes with their choices are all it comes to. */
export function asPriced({ item, qty, choices, unitPence }: BasketLine): PricedLine {
  return {
    number: item.number,
    nameEn: item.nameEn,
    nameZh: item.nameZh,
    qty,
    unitPricePence: unitPence,
    options: choices.map(({ nameEn, nameZh, pricePence }) => ({ nameEn, nameZh, pricePence })),
    totalPence: unitPence * qty,
  };
}

/**
 * A dish with the dishes it includes, as a set meal does (DAN-211, text 69):
 * what any of them brings, the dish brings. The one sum behind its sheet, its
 * card and the bill. A dish taken off the menu is not sent to this site, so it
 * is not among them. In the menu's order.
 */
export function withParts(item: MenuItem, items: MenuItem[]): MenuItem[] {
  return [item, ...items.filter((entry) => item.includes.some((include) => include.number === entry.number))];
}

/**
 * The words on the label of what is sold ready packed (DAN-311), as the shop
 * typed them: the item's, and those of the items a set includes. One the shop
 * has not typed any for says nothing here; its owner is told.
 */
export function onLabels(item: MenuItem, items: MenuItem[]): { item: MenuItem; text: string }[] {
  return withParts(item, items).flatMap((each) => (each.readyPacked && each.labelText?.trim() ? [{ item: each, text: each.labelText }] : []));
}

/** A dish's allergens, its own and those of the dishes it includes, in the shop's order. A dish alone keeps its own as they come. */
export function allergensOf(item: MenuItem, items: MenuItem[]): Allergen[] {
  if (item.includes.length === 0) return item.allergens;
  const held = new Set(withParts(item, items).flatMap((each) => each.allergens));
  return ALLERGENS.filter((allergen) => held.has(allergen));
}

/** Whether an extra adds something to its item, which can bring an allergen: not a charge on the bill, and not money off (DAN-310). */
export const bringsSomething = (addon: Pick<Addon, "level" | "value">) => addon.level !== "bill" && addon.value > 0;

/**
 * Whether an item's card carries the small "Allergens" mark (DAN-114, back
 * with DAN-188): it lists an allergen, itself or in a dish it includes, or a
 * choice or an extra it can be taken with brings one. What they are is on the
 * item's sheet and at the checkout.
 */
export function listsAllergens(item: MenuItem, items: MenuItem[], shopAddons: Addon[] = []): boolean {
  return (
    allergensOf(item, items).length > 0 ||
    (item.options ?? []).some((group) => group.choices.some((choice) => choice.allergens.length > 0)) ||
    extrasFor(item, shopAddons).some((addon) => bringsSomething(addon) && (addon.allergens ?? []).length > 0)
  );
}

/**
 * Whether a choice or an extra can add an allergen to what the item says of
 * itself, or is not filled in. "None of the 14" is of a flat white without its
 * milk, and the milk is a choice (DAN-310).
 */
export function canAddAllergens(item: MenuItem, extras: Addon[], own: readonly Allergen[]): boolean {
  return [...(item.options ?? []).flatMap((group) => group.choices), ...extras.filter(bringsSomething)].some(
    (thing) => notFilled(thing) || (thing.allergens ?? []).some((allergen) => !own.includes(allergen)),
  );
}

/** What can bring an allergen: an item, a choice of its options, or an extra. */
type Filled = { allergens?: Allergen[]; noAllergens?: boolean };

/** One that nobody has filled in: it lists no allergen, and the shop has not said it has none (DAN-211, text 55). */
export const notFilled = (thing: Filled) => (thing.allergens ?? []).length === 0 && thing.noAllergens === false;

/**
 * What is known of a dish's allergens (DAN-211, text 55). A set meal is read from the dishes it includes, whatever is said
 * of the set itself: `blank` names those nobody has filled in, and `none`, "none of the 14", is never true while one of
 * them is blank or is not on the menu. A cloud from before says neither.
 */
export function allergenState(item: MenuItem, items: MenuItem[]): { allergens: Allergen[]; blank: MenuItem[]; none: boolean } {
  const allergens = allergensOf(item, items);
  const dishes = item.includes.length === 0 ? [item] : withParts(item, items).slice(1);
  const allHere = item.includes.every((include) => dishes.some((dish) => dish.number === include.number));
  return { allergens, blank: dishes.filter(notFilled), none: allergens.length === 0 && allHere && dishes.every((dish) => dish.noAllergens === true) };
}

/** Something on the bill as it is named, in both languages. */
type Named = { nameEn: string; nameZh: string };

/**
 * What is known of the allergens of one line. `listed`: every one that something on it lists, in the shop's order.
 * `notGivenFor`: what nobody has filled in, by name. Both empty: checked, and none of the 14. `known`: false where
 * something lists nothing and the cloud, one from before, does not say which of the two that is.
 */
export type LineAllergens = { listed: Allergen[]; notGivenFor: Named[]; known: boolean };

/**
 * A line's allergens, by the rule the shop keeps them by once it is ordered (DAN-308): the item, or the items of a set,
 * which speak for it; the choices taken; and the extras, those the shop always adds among them (DAN-310).
 */
export function lineAllergens({ item, choices, extras }: Pick<BasketLine, "item" | "choices" | "extras">, items: MenuItem[]): LineAllergens {
  const dishes = item.includes.length === 0 ? [item] : withParts(item, items).slice(1);
  const counted: (Named & Filled)[] = [...dishes, ...choices, ...extras.filter(bringsSomething)];
  const listed = new Set([item, ...counted].flatMap((each) => each.allergens ?? []));
  // An item of the set that is not on the menu: what it contains is not known, so the set is named.
  const missing = item.includes.some((include) => !dishes.some((dish) => dish.number === include.number));
  const blank = [...(missing ? [item] : []), ...counted.filter(notFilled)].map(({ nameEn, nameZh }) => ({ nameEn, nameZh }));
  return {
    listed: ALLERGENS.filter((allergen) => listed.has(allergen)),
    notGivenFor: blank.filter((each, at) => blank.findIndex((other) => other.nameEn === each.nameEn && other.nameZh === each.nameZh) === at),
    known: counted.every((each) => (each.allergens ?? []).length > 0 || each.noAllergens !== undefined),
  };
}

/** One way an item is taken, for the check before ordering: the choices and extras it is taken with, and its allergens. */
export type AllergenRow = { key: string; item: MenuItem; taken: Named[]; allergens: LineAllergens };

/** The order as the check goes through it (DAN-309), item by item: a row for each way one is taken, whoever added it. */
export function allergenRows(basketLines: BasketLine[], items: MenuItem[]): AllergenRow[] {
  const rows = new Map<string, AllergenRow>();
  for (const line of basketLines) {
    const key = keyOf(line.entry);
    if (!rows.has(key)) rows.set(key, { key, item: line.item, taken: [...line.choices, ...line.extras], allergens: lineAllergens(line, items) });
  }
  return [...rows.values()];
}

/**
 * The basket as an order asks for it. `explicit`: the shop has options or
 * add-ons, so each line says exactly how it is taken. A shop with neither
 * gets a dish and how many, which is all its order needs.
 */
export function orderLines(basketLines: BasketLine[], explicit: boolean): OrderLineInput[] {
  return basketLines.map((line) =>
    explicit
      ? { ...refOf(line.item), qty: line.qty, options: line.choices.map((choice) => choice.id), addons: line.addons.map((addon) => addon.id) }
      : { ...refOf(line.item), qty: line.qty },
  );
}

/**
 * The basket against a menu just read: each line has its dish's id and the number that dish has now. A line kept from
 * before ids is read by its number this once (DAN-211, text 81). The same basket where there is nothing to change.
 */
export function followed(basket: Basket, items: Pick<MenuItem, "number" | "id">[]): Basket {
  let changed = false;
  const next = basket.map((entry) => {
    const item = dishOf(items, entry);
    if (!item || (entry.itemId === item.id && entry.number === item.number)) return entry;
    changed = true;
    return { ...entry, ...refOf(item) };
  });
  return changed ? next : basket;
}

/** What a dish's id may look like, as the cloud gives it. */
export const DISH_ID = /^[A-Za-z0-9_-]{1,64}$/;
const ID = /^[a-z0-9_-]{1,32}$/;
const ids = (value: unknown): string[] => (Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === "string" && ID.test(id)))].slice(0, 40) : []);

/** Reads a stored basket, keeping only sensible entries. One saved before options (dish number to quantity) is read too. */
export function parse(value: unknown): Basket {
  if (!value || typeof value !== "object") return [];
  const entries: unknown[] = Array.isArray(value) ? value : Object.entries(value as Record<string, unknown>).map(([number, qty]) => ({ number: Number(number), qty }));
  let basket: Basket = [];
  for (const raw of entries) {
    if (!raw || typeof raw !== "object") continue;
    const { number, itemId, qty, options, addons } = raw as Record<string, unknown>;
    if (!Number.isInteger(number) || (number as number) < 1 || (number as number) > 999 || !Number.isInteger(qty) || (qty as number) < 1) continue;
    const id = typeof itemId === "string" && DISH_ID.test(itemId) ? { itemId } : {};
    basket = add(basket, { number: number as number, ...id, ...remembered(raw as Record<string, unknown>), options: ids(options), addons: ids(addons) } as Taken, qty as number);
    if (basket.length >= MAX_LINES) break;
  }
  return basket;
}
