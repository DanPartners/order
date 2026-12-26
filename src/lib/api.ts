import { unknownField, unknownInput, ApiError } from "./api-error";
import { CONSTRAINT_FIELDS, normalizeGroups, type ConstraintGroup } from "./constraints";
import { ordinary } from "./full-width";
import { readServing, withServed } from "./serving";
import { placeOf } from "./site";
import { brandTheme } from "./brand";
import { normalizeTheme } from "./theme";
import type { Addon, DeliveryQuote, Menu, OrderLineInput, PlaceOrderInput, PublicOrder, Quote, QuoteInput, Shop } from "./types";

/**
 * The shop's customer API, on the Dan cloud's one address (DAN-45):
 * `NEXT_PUBLIC_DAN_CLOUD_URL`, https://cloud.dan.partners. One copy of this site
 * serves every shop (on Vercel); each call names the shop the site is visited
 * for (`?shop=`), and that shop's own customer API answers.
 *
 * This site is open source and holds no secrets: the shop's API decides every
 * price and refuses requests from any site but the shop's own.
 */

export { ApiError };

/** The Dan cloud's address, without /graphql. Null when the site was built without it. */
export function apiBase(configured: string | undefined = process.env.NEXT_PUBLIC_DAN_CLOUD_URL): string | null {
  const raw = (configured?.trim() || "").replace(/\/+$/, "");
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin + url.pathname.replace(/\/+$/, "") : null;
  } catch {
    return null;
  }
}

/**
 * Which shop this visit is for: `NEXT_PUBLIC_DAN_SHOP` when set (local work, a
 * shop's address name); on the shared ordering host (order.dan.partners) the
 * address name in the path (`/goldendragon`); or else the address the site is
 * visited at (goldendragon.dan.partners, or one of the shop's own domains),
 * which the cloud knows. Null for anything that is not a valid name. See `site.ts`.
 */
export function shopName(
  configured: string | undefined = process.env.NEXT_PUBLIC_DAN_SHOP,
  here: string | undefined = typeof window === "undefined" ? undefined : window.location.host,
  pathname: string | undefined = typeof window === "undefined" ? undefined : window.location.pathname,
  shared?: string,
): string | null {
  return placeOf({ configured, host: here, pathname, shared }).shop;
}

/** The shop's GraphQL address on the cloud. */
export function graphqlUrl(base: string, shop: string): string {
  return `${base}/graphql?shop=${encodeURIComponent(shop)}`;
}

/**
 * How long a request waits before the shop counts as not reached (DAN-211, text 70), from the press to the last of the
 * answer. What changes something has longer: the shop may be at work on it.
 */
const READ_MS = 15_000;
const CHANGE_MS = 30_000;

/** `signal`: gives the question up. `limitMs`: another limit than the request's own, or null for none. */
type Options = { fetchImpl?: typeof fetch; base?: string | null; shop?: string | null; signal?: AbortSignal; limitMs?: number | null };

type Body<T> = { data?: T | null; errors?: { message?: string; extensions?: { code?: unknown } & Record<string, unknown> }[] };

/**
 * What this site sends that an older cloud does not have, by the round of the cloud it came with (DAN-211, text 81). Such
 * a cloud refuses the whole request, naming one; the request then goes once more without that round's fields, as it was
 * otherwise, an order with the same key, and they are left out for the rest of the visit. A later field is a new entry
 * here, and nothing else.
 */
const NEWER_FIELDS = [["itemId", "confirmedEntries"], ["expectedTotalPence"]];
const leftOut = new Set<string>();

/** What is sent, without the fields named, at any depth. */
function without(value: unknown, fields: Set<string>): unknown {
  if (Array.isArray(value)) return value.map((each) => without(each, fields));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).flatMap(([key, each]) => (fields.has(key) ? [] : [[key, without(each, fields)]])));
}

/** Puts one request to the shop, as `ask` does, leaving out what the cloud has said it does not have. */
export async function call<T>(query: string, variables: Record<string, unknown> = {}, options: Options = {}): Promise<T> {
  const sent = leftOut.size > 0 ? (without(variables, leftOut) as Record<string, unknown>) : variables;
  try {
    return await ask<T>(query, sent, options);
  } catch (error) {
    const field = unknownInput(error);
    const round = field === null ? undefined : NEWER_FIELDS.find((fields) => fields.includes(field));
    // Only for a field this request had: without it the cloud cannot refuse it again.
    if (!field || !round || !JSON.stringify(sent).includes(`"${field}":`)) throw error;
    for (const each of round) leftOut.add(each);
    return call<T>(query, variables, options);
  }
}

async function ask<T>(query: string, variables: Record<string, unknown>, options: Options): Promise<T> {
  const base = options.base === undefined ? apiBase() : options.base;
  const shop = options.shop === undefined ? shopName() : options.shop;
  if (!base || !shop) throw new ApiError("not_configured", "This site is not connected to a shop yet.");
  // Given up at the limit or by the caller, whichever comes first. By hand: many phones are too old for AbortSignal.any.
  const control = new AbortController();
  const giveUp = () => control.abort();
  if (options.signal?.aborted) giveUp();
  else options.signal?.addEventListener("abort", giveUp);
  const limit = options.limitMs === undefined ? (/^\s*mutation\b/.test(query) ? CHANGE_MS : READ_MS) : options.limitMs;
  const late = limit === null ? undefined : setTimeout(giveUp, limit);
  let response: Response;
  let body: Body<T> | null = null;
  try {
    try {
      response = await (options.fetchImpl ?? fetch)(graphqlUrl(base, shop), {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ query, variables }),
        cache: "no-store",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: control.signal,
      });
    } catch {
      throw new ApiError("unreachable", "The shop could not be reached.");
    }
    try {
      body = (await response.json()) as Body<T>;
    } catch {
      body = null;
    }
  } finally {
    clearTimeout(late);
    options.signal?.removeEventListener("abort", giveUp);
  }
  const error = body?.errors?.[0];
  if (error) {
    const { code: given, ...details } = error.extensions ?? {};
    const code = typeof given === "string" ? given : "error";
    throw new ApiError(code, error.message ?? "The shop could not do that.", details);
  }
  // Not the shop's words at all: a gateway's page while the cloud starts again, or an answer cut short. Never taken for an
  // older cloud that does not know a field ("error"), or the page would do without it from then on (DAN-259).
  if (!body) throw new ApiError("unreachable", "The shop could not be reached.");
  if (!response.ok || !body.data) throw new ApiError("error", "The shop could not do that.");
  return body.data;
}

const THEME = "preset typeface custom { paper ink accent chrome }";
const APPLIED = "id nameEn nameZh kind value amountPence";
/** What the site asks of an order: with what was chosen for each dish, and the add-ons on the bill. */
const ORDER =
  `number status createdAt customerName phone detailsOpen notes fulfilment table address deliveryFeePence deliveryBy totalPence clientSecret payBy payment { method status } bankTransfer { accountName sortCode accountNumber reference amountPence } lines { number nameEn nameZh qty unitPricePence totalPence options { choiceId nameEn nameZh pricePence } addons { ${APPLIED} } } courier { status trackingUrl dropoffEta } refund addons { ${APPLIED} }`;

/**
 * Whether the cloud knows what DAN-63 and DAN-66 added: payment per way of
 * ordering, and what an order paid online came to. It does when it is the
 * version this site was built for; a copy of this site pointed at an older
 * cloud finds out when it loads the shop.
 */
let current = true;

/** Whether the cloud knows groups of constraints (DAN-69). Found out the same way. */
let constrained = true;
/** Whether to send what the customer confirmed group by group: only to a cloud that knows groups. */
export const knowsConstraints = () => constrained;

/** Whether the cloud takes a key with any order, and so places it once (DAN-257). Found out the same way: it came with when a table pays (DAN-239). */
let keyed = true;
export const knowsSendKeys = () => keyed;

/**
 * Whether the cloud knows the estimated wait (DAN-58). Found out when an
 * order is first asked for: a cloud from before refuses the field, and the
 * order is asked for again without it.
 */
let waits = true;
/** Whether to ask for the estimated wait. */
export const knowsWaits = () => waits;
/** The cloud refused the estimated wait: stop asking for it. */
export const noWaits = () => {
  waits = false;
};

/**
 * How much of what is newest the cloud says of an order. 2: whether a confirmation of it goes by email (DAN-313). 1: that
 * Dan has stopped a shop (DAN-211, text 64) and when a shop's bank details changed (text 46). 0: none of them. Asked of
 * an order that is read, never of one that is being placed. A cloud from before refuses a field by name, and what came
 * with it is not asked for again.
 */
type Recent = 0 | 1 | 2;
let recent: Recent = 2;
export const knowsRecent = () => recent;
/** Whether a refusal is of a field that new: then it is asked for no more. */
export function refusedRecent(message: string | undefined): boolean {
  const field = /^Unknown field "(\w+)"/.exec(message ?? "")?.[1];
  if (field === "confirmationEmail") recent = recent === 0 ? 0 : 1;
  else if (field === "shopStopped" || field === "changedAt") recent = 0;
  else return false;
  return true;
}
const STOPPED = "shopStopped { name nameZh phone address city }";

/** The promo code on an order, and whether it was a free order (DAN-67). */
const PROMO = "promo { code kind value amountPence } payment { free }";
/** Which way it was paid online (DAN-244). The same `payment` again: GraphQL merges them. */
const PAID_WAY = "payment { onlineWay }";

/** What goes back for a cancelled order, and what the shop changed since it was paid (DAN-273). */
const MONEY = "giveBack { paymentPence counterPence } changes { at changes { field before after } lines { number nameEn nameZh detail beforeQty afterQty } }";
/** The allergens the shop kept with each line (DAN-308). The same `lines` again: GraphQL merges them. */
const KEPT_ALLERGENS = "lines { allergens { listed { id nameEn nameZh } notGivenFor { nameEn nameZh } } }";

/**
 * The order fields to ask for, for queries and the live channel alike; with
 * the newer ones unless said otherwise: the estimated wait (DAN-58), whether
 * the shop turned the order down (DAN-131), its promo code and whether it was
 * free (DAN-67), which way it was paid online (DAN-244), a transfer's
 * reference (DAN-272), what is said of money once paid (DAN-273), whether
 * the bank has a payment that is waited for (DAN-262), and each line's
 * allergens as they were ordered (DAN-308). A cloud that refuses any is asked
 * again without them.
 */
export const orderFields = (withWait = waits, withRecent: Recent = 0) =>
  `${withRecent ? ORDER.replace("reference amountPence }", "reference amountPence changedAt }") : ORDER}${current ? " paidPence squarePayment" : ""}${withWait ? ` wait { readyBy ahead } rejected bankReference ${PROMO} ${PAID_WAY} ${MONEY} paymentAtBank ${KEPT_ALLERGENS}` : ""}${withRecent ? ` ${STOPPED}` : ""}${withRecent === 2 ? " confirmationEmail" : ""}`;

/** What one way of ordering takes as payment (DAN-63). */
const WAY_PAY = "inPerson card bankTransfer";
/** How far the shop delivers, in its own words (DAN-211, text 33). */
const AREA = " deliveryAreaEn deliveryAreaZh";
const SHOP_FIELDS = `name nameZh address city phone theme { ${THEME} } payments { card atShop } ordering { acceptingOrders table collection delivery deliveryFeePence deliveryMinimumPence${AREA} payInPerson cashOnDelivery card bankTransfer deliveryQuoted deliveryFreeOverPence } stripePublishableKey stripeAccount`;
/** With each way of ordering's own payments (DAN-63), for a cloud that knows them. */
const SHOP_FIELDS_BY_WAY = `${SHOP_FIELDS.replace("deliveryFreeOverPence }", `deliveryFreeOverPence payments { table { ${WAY_PAY} } collection { ${WAY_PAY} } delivery { ${WAY_PAY} } } }`)} emailBills`;
const ITEM_PLAIN = "id number categoryId nameEn nameZh descriptionEn pricePence allergens soldOut kind includes { number qty } photo";
/** Who runs the shop (DAN-312), and the words on the label of what is sold ready packed (DAN-311). They came together. */
const SELLER = " seller { legalName companyNumber registeredIn registeredOffice businessAddress email phone vatNumber }";
const LABEL = " readyPacked labelText";

/**
 * The shop, its menu with each item's options and the shop's add-ons, and its
 * groups of constraints, in one request. Every shop has the same words (Menu,
 * Item, Items, Being prepared), written into the copy, so none are asked for.
 * A cloud from before a field says it does not know it: the request is made
 * again without it. One from before payment per way of ordering (DAN-63)
 * is asked without it: every way then takes what the shop takes at all.
 *
 * A demo shop (DAN-105, DAN-110) is a shop like any other, at its own address
 * name; the cloud's answer says it is one (`shop.demo`). No address name is
 * special here.
 */
export async function loadShop(options?: Options): Promise<{ shop: Shop; menu: Menu; groups: ConstraintGroup[] }> {
  // Whether to ask what an owner can say of a dish: it has none of the 14 (DAN-211, text 55). Left out once the cloud says
  // by name that it does not know it, and only that: what is blank is then not known. The same for what an extra brings
  // (DAN-310), which came after.
  let withNone = true;
  let withExtras = true;
  // And how far the shop delivers (DAN-211, text 33), left out the same way; and who runs it, with the words on labels.
  let withArea = true;
  let withSeller = true;
  const askOnce = (byWay = false, withGroups = false, withLevels = false, withOpen = false, withBrand = false, withDemo = false, withPromo = false, withBookings = false, withServing = false, withPaysAtEnd = false, withShort = false) =>
    call<Loaded>(
      `query Shop {${withGroups ? `\n      constraintGroups { ${CONSTRAINT_FIELDS} }` : ""}${withServing ? `\n      serving { ${SERVING_FIELDS} }` : ""}
      shop { ${(byWay ? SHOP_FIELDS_BY_WAY : SHOP_FIELDS).replace(withArea ? "" : AREA, "").replace("ordering { acceptingOrders", `ordering { acceptingOrders${withOpen ? " open" : ""}${withPromo ? " promoCodes" : ""}${withPaysAtEnd ? " tablePaysAtEnd" : ""}`)}${withSeller ? SELLER : ""}${withBrand ? " brand { colour logo }" : ""}${withBookings ? " bookings { offered largestParty daysAhead }" : ""}${withDemo ? " demo" : ""}${withServing ? " squareApplicationId squareLocationId squareEnvironment" : ""} }
      catalog {${withShort ? "\n        shortSets { number short reason }" : ""}
        categories { id nameEn nameZh sort }
        items { ${ITEM_PLAIN}${withSeller ? LABEL : ""}${withGroups ? " constraints" : ""}${withNone ? " noAllergens" : ""} options { id nameEn nameZh kind choices { id nameEn nameZh pricePence allergens${withGroups ? " constraints" : ""}${withNone ? " noAllergens" : ""} } } }
      }
      addons { id nameEn nameZh scope${withLevels ? " level targets" : ""} kind value auto required${withExtras ? ` allergens noAllergens${withGroups ? " constraints" : ""}` : ""} }
    }`,
      {},
      options,
    );
  // Only the cloud's own words for a field it does not know. Any other error with no code is a failed load: taken for an
  // older cloud, one reading again would hand the page a shop without what it has (DAN-211, text 71).
  const ask = async (...rungs: Parameters<typeof askOnce>): Promise<Loaded> => {
    try {
      return await askOnce(...rungs);
    } catch (error) {
      const said = unknownField(error) ? (error as Error).message : "";
      if (withExtras && /^Unknown field "(allergens|noAllergens|constraints)" on type "Addon"/.test(said)) withExtras = false;
      else if (withNone && said.includes('"noAllergens"')) withNone = withExtras = false;
      else if (withArea && said.includes('"deliveryArea')) withArea = false;
      else if (withSeller && /"(seller|readyPacked|labelText)"/.test(said)) withSeller = false;
      else throw error;
      return ask(...rungs);
    }
  };
  let data;
  try {
    data = await ask(true, true, true, true, true, true, true, true, true, true, true);
    current = true;
    constrained = true;
    keyed = true;
    return shaped(data);
  } catch (error) {
    // A cloud from before it said which set meals are short of a dish (DAN-261): none is marked.
    if (!unknownField(error)) throw error;
  }
  try {
    data = await ask(true, true, true, true, true, true, true, true, true, true);
    current = true;
    constrained = true;
    keyed = true;
    return shaped(data);
  } catch (error) {
    // A cloud from before a table could pay at the end (DAN-239): it pays before the shop starts.
    if (!unknownField(error)) throw error;
    keyed = false;
  }
  try {
    data = await ask(true, true, true, true, true, true, true, true, true);
    current = true;
    constrained = true;
    return shaped(data);
  } catch (error) {
    // A cloud from before menus by time of day (DAN-166): everything on its menu is served.
    if (!unknownField(error)) throw error;
  }
  try {
    data = await ask(true, true, true, true, true, true, true, true);
    current = true;
    constrained = true;
    return shaped(data);
  } catch (error) {
    // A cloud from before table bookings (DAN-157): Book a table is not offered.
    if (!unknownField(error)) throw error;
  }
  try {
    data = await ask(true, true, true, true, true, true, true);
    current = true;
    constrained = true;
    return shaped(data);
  } catch (error) {
    // A cloud from before promo codes (DAN-67): checkout has no code field.
    if (!unknownField(error)) throw error;
  }
  try {
    data = await ask(true, true, true, true, true, true);
    current = true;
    constrained = true;
    return shaped(data);
  } catch (error) {
    // A cloud from before demo shops (DAN-105): every shop is a real one.
    if (!unknownField(error)) throw error;
  }
  try {
    data = await ask(true, true, true, true, true);
    current = true;
    constrained = true;
    return shaped(data);
  } catch (error) {
    // A cloud from before the shop's colour and logo (DAN-92): its theme paints the pages.
    if (!unknownField(error)) throw error;
  }
  try {
    data = await ask(true, true, true, true);
    current = true;
    constrained = true;
    return shaped(data);
  } catch (error) {
    // A cloud from before open and closed (DAN-88): it is open whenever it takes orders.
    if (!unknownField(error)) throw error;
  }
  try {
    data = await ask(true, true, true);
    current = true;
    constrained = true;
    return shaped(data);
  } catch (error) {
    // A cloud from before add-on levels (DAN-86): an add-on on dishes is on every one of them.
    if (!unknownField(error)) throw error;
  }
  try {
    data = await ask(true, true);
    current = true;
    constrained = true;
    return shaped(data);
  } catch (error) {
    // A cloud from before groups of constraints: it has the allergens alone, switched on.
    if (!unknownField(error)) throw error;
    constrained = false;
  }
  try {
    data = await ask(true);
    current = true;
    return shaped(data);
  } catch (error) {
    // A cloud from before payment per way of ordering.
    if (!unknownField(error)) throw error;
    current = false;
  }
  return shaped(await ask());
}

type Loaded = { shop: Shop; catalog: Omit<Menu, "addons" | "serving"> & { shortSets?: { number: number; short: number; reason: string }[] }; addons?: Menu["addons"]; constraintGroups?: unknown; serving?: unknown };

/** An add-on from a cloud older than levels: on the bill, or on every dish. */
function withLevel(addon: Omit<Addon, "level" | "targets"> & Partial<Pick<Addon, "level" | "targets">>): Addon {
  const level = addon.level ?? (addon.scope === "item" ? "category" : "bill");
  return { ...addon, level, targets: level === "bill" ? [] : (addon.targets ?? []) };
}

/** What the cloud is asked about the menus by time of day (DAN-166). */
const SERVING_FIELDS = "nothing changesAt menus { id nameEn nameZh until } next { at time daysAhead nameEn nameZh }";

/** Marks the set meals the cloud says cannot be made now, with the dish each is short of (DAN-261). */
function withShort({ shortSets, ...catalog }: Loaded["catalog"]) {
  if (!shortSets?.length) return catalog;
  const short = new Map(shortSets.map((set) => [set.number, { number: set.short, reason: set.reason === "SOLD_OUT" ? ("sold_out" as const) : ("off_menu" as const) }]));
  return { ...catalog, items: catalog.items.map((item) => (short.has(item.number) ? { ...item, short: short.get(item.number) } : item)) };
}

/** The answer as the site uses it: the theme and groups read leniently. */
function shaped(data: Loaded): { shop: Shop; menu: Menu; groups: ConstraintGroup[] } {
  return {
    // The shop's colour paints its pages in Dan's look (DAN-92); a cloud from before has its theme.
    shop: { ...data.shop, demo: data.shop.demo === true, theme: data.shop.brand !== undefined ? brandTheme(data.shop.brand) : normalizeTheme(data.shop.theme) },
    menu: { ...withShort(withServed(data.catalog)), addons: (data.addons ?? []).map(withLevel), serving: readServing(data.serving) },
    // A cloud from before groups has the allergens alone, asked on every order.
    groups: normalizeGroups(data.constraintGroups),
  };
}

/**
 * What a basket comes to, worked out by the shop: each line, the add-ons on
 * the bill, and the total before any delivery fee. `addons`: the bill
 * add-ons ticked; left out, the ones ticked to begin with. With a promo code
 * (DAN-67), what it takes off, checked for the way of ordering and the phone
 * number once they are known; only a cloud that offers codes is sent one.
 */
export async function quote(input: QuoteInput, options?: Options): Promise<Quote> {
  const coded = Boolean(input.promoCode);
  const data = await call<{ quote: Quote }>(
    `query Quote($input: QuoteInput!) { quote(input: $input) { totalPence addons { ${APPLIED} } lines { number nameEn nameZh qty unitPricePence totalPence options { choiceId nameEn nameZh pricePence } addons { ${APPLIED} } }${coded ? " promo { code kind value amountPence } beforePromoPence promoNeedsPhone" : ""} } }`,
    { input },
    options,
  );
  return data.quote;
}

/** The shop reads a postcode in ordinary letters only (DAN-211, text 27). The address and the rest go as typed. */
const withOrdinaryPostcode = <T extends { postcode?: string }>(input: T): T => (input.postcode ? { ...input, postcode: ordinary(input.postcode) } : input);

/** Where the confirmation of an order goes, and in which language (DAN-313). */
const CONFIRMING = new Set(["email", "locale"]);

export async function placeOrder(input: PlaceOrderInput, options?: Options): Promise<{ token: string; order: PublicOrder }> {
  try {
    const data = await call<{ placeOrder: { token: string; order: PublicOrder } }>(
      // Without the wait: the order's own page asks for it. With a code, what it took off and whether the order was free.
      `mutation Place($input: PlaceOrderInput!) { placeOrder(input: $input) { token order { ${orderFields(false)}${input.promoCode || input.expectedTotalPence !== undefined ? ` ${PROMO}` : ""} } } }`,
      { input: withOrdinaryPostcode(input) },
      options,
    );
    return data.placeOrder;
  } catch (error) {
    // Refused before anything was done, by a cloud from before confirmations by email: the same order goes without one,
    // and its page says of none. Not left out of what is sent after it, as other requests have an address of their own.
    if (!CONFIRMING.has(unknownInput(error) ?? "") || !("email" in input)) throw error;
    return placeOrder(without(input, CONFIRMING) as PlaceOrderInput, options);
  }
}

/** What an Uber courier to this address costs now. Held for 20 minutes; pass its token with the order. */
export async function deliveryQuote(
  input: { address: string; postcode: string; phone: string; lines: OrderLineInput[]; addons?: string[] },
  options?: Options,
): Promise<DeliveryQuote> {
  const data = await call<{ deliveryQuote: DeliveryQuote }>(
    "mutation Quote($input: DeliveryQuoteInput!) { deliveryQuote(input: $input) { token feePence expiresAt } }",
    { input: withOrdinaryPostcode(input) },
    options,
  );
  return data.deliveryQuote;
}

/**
 * Takes a Square card payment for a waiting order (DAN-98). `sourceId` is the Web Payments SDK token. No time limit: a
 * card being charged is not given up on (DAN-211, text 70).
 */
export async function paySquareOrder(token: string, sourceId: string, options?: Options): Promise<PublicOrder> {
  const data = await call<{ paySquareOrder: PublicOrder }>(
    `mutation PaySquare($token: String!, $sourceId: String!) { paySquareOrder(token: $token, sourceId: $sourceId) { ${orderFields()} } }`,
    { token, sourceId },
    { ...options, limitMs: null },
  );
  return data.paySquareOrder;
}

export async function loadOrder(token: string, options?: Options): Promise<PublicOrder> {
  for (;;) {
    const asked = { waits, recent };
    try {
      return (await call<{ order: PublicOrder }>(`query Order($token: String!) { order(token: $token) { ${orderFields(asked.waits, asked.recent)} } }`, { token }, options)).order;
    } catch (error) {
      if (!(error instanceof ApiError && error.code === "error")) throw error;
      if (asked.recent && refusedRecent(error.message)) continue;
      // A cloud from before the estimated wait (DAN-58) does not know the field.
      if (!asked.waits) throw error;
      noWaits();
    }
  }
}

/**
 * Gives up an order that waits for its payment, by its private link (DAN-211,
 * text 05): the payment is stopped, and the portions and the promo code it held
 * are free. Answers `expired`, also when it had lapsed or was given up before.
 * Refused with `already_paid`, `payment_processing`, `payment_unavailable`,
 * `bank_transfer`, `not_paying`, `not_found` or `rate_limited`.
 */
export async function giveUpPayment(token: string, options?: Options): Promise<Pick<PublicOrder, "status">> {
  const data = await call<{ giveUpPayment: Pick<PublicOrder, "status"> }>("mutation GiveUp($token: String!) { giveUpPayment(token: $token) { status } }", { token }, options);
  return data.giveUpPayment;
}

/**
 * The order this phone sent with this key, or null where the shop has none of
 * it (DAN-211, text 76). It places nothing: it is asked about a send that had
 * no answer.
 */
export async function sentOrder(sendKey: string, options?: Options) {
  try {
    const data = await call<{ sentOrder: { token: string; order: PublicOrder } | null }>(
      `query Sent($sendKey: String!) { sentOrder(sendKey: $sendKey) { token order { ${orderFields(false)} ${PROMO} } } }`,
      { sendKey },
      options,
    );
    return data.sentOrder;
  } catch (error) {
    // A cloud from before the question: as before it, a changed order is a new one, and nothing is said.
    if (error instanceof ApiError && error.code === "error" && error.message.startsWith("Unknown field")) return null;
    throw error;
  }
}

/**
 * Emails the order's bill to this address (DAN-66), from the shop's name.
 * The address is used for that one email and is not kept. `locale`: the
 * page's language. Refused with `email`, `rate_limited`, `email_failed`,
 * `email_unavailable` or `not_ready`.
 */
export async function emailBill(token: string, email: string, locale: string, options?: Options): Promise<void> {
  await call<{ emailBill: boolean }>("mutation EmailBill($token: String!, $email: String!, $locale: String) { emailBill(token: $token, email: $email, locale: $locale) }", { token, email, locale }, options);
}

/**
 * The customer's name and phone, added or changed after the order went
 * (RK, 17 Dec 2026, DAN-165): only on an order that could go without them, and
 * until it is finished. The shop's screens show them at once; a printed ticket
 * is not printed again. Refused with `invalid`, `not_found`, `not_ready` (a
 * payment still to go through), `details_fixed` (an order that needed them),
 * `order_finished` or `rate_limited`.
 */
export async function setMyDetails(token: string, customerName: string, phone: string, options?: Options): Promise<PublicOrder> {
  const withRecent = recent;
  try {
    const data = await call<{ setMyDetails: PublicOrder }>(
      `mutation MyDetails($token: String!, $customerName: String!, $phone: String!) { setMyDetails(token: $token, customerName: $customerName, phone: $phone) { ${orderFields(waits, withRecent)} } }`,
      { token, customerName, phone },
      options,
    );
    return data.setMyDetails;
  } catch (error) {
    // Refused for a field before anything was done, by a cloud from before it: sent again without.
    if (!withRecent || !(error instanceof ApiError) || !refusedRecent(error.message)) throw error;
    return setMyDetails(token, customerName, phone, options);
  }
}

/**
 * The cloud's key for notifications (RK, 21 Dec 2026, DAN-187): what a browser
 * needs to make an address the cloud can tell when the order is ready. Null
 * where the cloud cannot notify, where it is an older cloud that does not
 * know the question, and when it cannot be reached: nothing is offered then.
 */
export async function pushKey(options?: Options): Promise<string | null> {
  try {
    const { pushKey: key } = await call<{ pushKey: string | null }>("query PushKey { pushKey }", {}, options);
    return key || null;
  } catch {
    return null;
  }
}

/**
 * Asks the cloud to tell this phone, once, when the order is ready (DAN-187),
 * by the order's private link: the address the browser made and the two keys
 * that seal messages for it. Answers the notification's own name. The cloud
 * keeps the address only until it is sent or the order ends. Refused with
 * `push_off`, `invalid`, `not_found`, `not_ready` (a payment still to go
 * through), `already_ready`, `order_finished` or `rate_limited`.
 */
export async function notifyMe(token: string, phone: { endpoint: string; p256dh: string; auth: string }, locale: string, options?: Options): Promise<string> {
  const { notifyMe: tag } = await call<{ notifyMe: string }>(
    "mutation NotifyMe($token: String!, $endpoint: String!, $p256dh: String!, $auth: String!, $locale: String) { notifyMe(token: $token, endpoint: $endpoint, p256dh: $p256dh, auth: $auth, locale: $locale) }",
    { token, endpoint: phone.endpoint, p256dh: phone.p256dh, auth: phone.auth, locale },
    options,
  );
  return tag;
}

/** A private link's code is 32 hex characters. Anything else is not looked up. */
export function isToken(value: string): boolean {
  return /^[0-9a-f]{32}$/.test(value);
}

/** A dish photo's address: served by the Dan cloud, under the shop (DAN-45). Null for anything but a photo path. */
export function photoUrl(
  photo: string | null | undefined,
  size: "thumb" | "large",
  base: string | null = apiBase(),
  shop: string | null = shopName(),
): string | null {
  if (!photo || !base || !shop || !/^images\/[0-9a-f]{64}$/.test(photo)) return null;
  return `${base}/shops/${encodeURIComponent(shop)}/${photo}/${size}.jpg`;
}
