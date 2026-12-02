import { ApiError } from "./api-error";
import { CONSTRAINT_FIELDS, normalizeGroups, type ConstraintGroup } from "./constraints";
import { demoPhoto } from "./demo/photos";
import { demoBackend } from "./demo/runtime";
import { demoShopAt, loadDemoShop } from "./demo/shops";
import { placeOf } from "./site";
import { brandTheme } from "./brand";
import { normalizeTheme } from "./theme";
import type { Addon, DeliveryQuote, Menu, OrderLineInput, PlaceOrderInput, PublicOrder, Quote, Shop } from "./types";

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

type Options = { fetchImpl?: typeof fetch; base?: string | null; shop?: string | null };

/**
 * Whether this visit is one of the demo shops built into this site, by its
 * address name (DAN-100, DAN-104): Takoyaki Party at `demo`, Pearl Party at
 * `pearl-party`. Their answers come from this browser, and nothing is sent to
 * the cloud or to Stripe.
 */
export function isDemo(shop: string | null | undefined = shopName()): boolean {
  return demoShopAt(shop) !== null;
}

/** The demo shop's address name when a call is for one, or null for a real shop. */
const demoHere = (options?: Options): string | null => {
  const shop = options?.shop === undefined ? shopName() : options.shop;
  return isDemo(shop) ? shop : null;
};

type Body<T> = { data?: T | null; errors?: { message?: string; extensions?: { code?: unknown } }[] };

export async function call<T>(
  query: string,
  variables: Record<string, unknown> = {},
  options: Options = {},
): Promise<T> {
  const base = options.base === undefined ? apiBase() : options.base;
  const shop = options.shop === undefined ? shopName() : options.shop;
  if (!base || !shop) throw new ApiError("not_configured", "This site is not connected to a shop yet.");
  let response: Response;
  try {
    response = await (options.fetchImpl ?? fetch)(graphqlUrl(base, shop), {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ query, variables }),
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
  } catch {
    throw new ApiError("unreachable", "The shop could not be reached.");
  }
  let body: Body<T> | null = null;
  try {
    body = (await response.json()) as Body<T>;
  } catch {
    body = null;
  }
  const error = body?.errors?.[0];
  if (error) {
    const code = typeof error.extensions?.code === "string" ? error.extensions.code : "error";
    throw new ApiError(code, error.message ?? "The shop could not do that.");
  }
  if (!response.ok || !body?.data) throw new ApiError("error", "The shop could not do that.");
  return body.data;
}

const THEME = "preset typeface custom { paper ink accent chrome }";
const APPLIED = "id nameEn nameZh kind value amountPence";
/** What every shop server knows of an order. */
const ORDER_PLAIN =
  "number status createdAt customerName notes fulfilment table address deliveryFeePence deliveryBy totalPence clientSecret payBy payment { method status } bankTransfer { accountName sortCode accountNumber reference amountPence } lines { number nameEn nameZh qty unitPricePence } courier { status trackingUrl dropoffEta } refund";
/** With what was chosen for each dish and the add-ons on the bill. */
const ORDER_PRICED = `${ORDER_PLAIN.replace("lines { number nameEn nameZh qty unitPricePence }", `lines { number nameEn nameZh qty unitPricePence totalPence options { nameEn nameZh pricePence } addons { ${APPLIED} } }`)} addons { ${APPLIED} }`;

/**
 * Whether the shop server knows dish options and add-ons. It does when it is
 * the version this site was built for (they are deployed together); a copy of
 * this site pointed at an older shop server finds out when it loads the shop.
 */
let priced = true;
/**
 * Whether the cloud knows what DAN-63 and DAN-66 added: payment per way of
 * ordering, and what an order paid online came to. Found out the same way.
 */
let current = true;

/** Whether the cloud knows groups of constraints (DAN-69). Found out the same way. */
let constrained = true;
/** Whether to send what the customer confirmed group by group: only to a cloud that knows groups. */
export const knowsConstraints = () => constrained;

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

/** The order fields to ask for, for queries and the live channel alike; with the estimated wait unless said otherwise. */
export const orderFields = (withWait = waits) => `${priced ? ORDER_PRICED : ORDER_PLAIN}${current ? " paidPence" : ""}${withWait ? " wait { readyBy ahead }" : ""}`;

/** What one way of ordering takes as payment (DAN-63). */
const WAY_PAY = "inPerson card bankTransfer";
const SHOP_FIELDS = `name nameZh address city phone theme { ${THEME} } payments { card atShop } ordering { acceptingOrders table collection delivery deliveryFeePence deliveryMinimumPence payInPerson cashOnDelivery card bankTransfer deliveryQuoted deliveryFreeOverPence } stripePublishableKey stripeAccount`;
/** With each way of ordering's own payments (DAN-63), for a shop server that knows them. */
const SHOP_FIELDS_BY_WAY = `${SHOP_FIELDS.replace("deliveryFreeOverPence }", `deliveryFreeOverPence payments { table { ${WAY_PAY} } collection { ${WAY_PAY} } delivery { ${WAY_PAY} } } }`)} emailBills`;
const ITEM_PLAIN = "id number categoryId nameEn nameZh descriptionEn pricePence allergens soldOut kind includes { number qty } photo";

/**
 * The shop, its menu and its groups of constraints, in one request. Every
 * shop has the same words (Menu, Item, Items, Being prepared), written into
 * the copy, so none are asked for. A cloud or shop server from before a field
 * answers with an error for it: the request is made again without it. One
 * from before payment per way of ordering (DAN-63) is asked without it: every
 * way then takes what the shop takes at all. One from before options and
 * add-ons is asked without those too.
 */
export async function loadShop(options?: Options): Promise<{ shop: Shop; menu: Menu; groups: ConstraintGroup[] }> {
  const demo = demoShopAt(demoHere(options));
  if (demo) return loadDemoShop(demo);
  const ask = (withOptions: boolean, byWay = false, withGroups = false, withLevels = false, withOpen = false, withPreset = false, withBrand = false) =>
    call<Loaded>(
      `query Shop {${withGroups ? `\n      constraintGroups { ${CONSTRAINT_FIELDS} }` : ""}
      shop { ${(byWay ? SHOP_FIELDS_BY_WAY : SHOP_FIELDS).replace("ordering { acceptingOrders", withOpen ? "ordering { acceptingOrders open" : "ordering { acceptingOrders")}${withPreset ? " boardPreset" : ""}${withBrand ? " brand { colour logo }" : ""} }
      catalog {
        categories { id nameEn nameZh sort }
        items { ${ITEM_PLAIN}${withGroups ? " constraints" : ""}${withOptions ? ` options { id nameEn nameZh kind choices { id nameEn nameZh pricePence allergens${withGroups ? " constraints" : ""} } }` : ""} }
      }${withOptions ? `\n      addons { id nameEn nameZh scope${withLevels ? " level targets" : ""} kind value auto required }` : ""}
    }`,
      {},
      options,
    );
  const unknownField = (error: unknown) => error instanceof ApiError && error.code === "error";
  let data;
  try {
    data = await ask(true, true, true, true, true, true, true);
    priced = true;
    current = true;
    constrained = true;
    return shaped(data);
  } catch (error) {
    // A cloud from before the shop's colour and logo (DAN-92): its theme paints the pages.
    if (!unknownField(error)) throw error;
  }
  try {
    data = await ask(true, true, true, true, true, true);
    priced = true;
    current = true;
    constrained = true;
    return shaped(data);
  } catch (error) {
    // A cloud from before column presets (DAN-90): the order page has the first preset's steps.
    if (!unknownField(error)) throw error;
  }
  try {
    data = await ask(true, true, true, true, true);
    priced = true;
    current = true;
    constrained = true;
    return shaped(data);
  } catch (error) {
    // A cloud from before open and closed (DAN-88): it is open whenever it takes orders.
    if (!unknownField(error)) throw error;
  }
  try {
    data = await ask(true, true, true, true);
    priced = true;
    current = true;
    constrained = true;
    return shaped(data);
  } catch (error) {
    // A cloud from before add-on levels (DAN-86): an add-on on dishes is on every one of them.
    if (!unknownField(error)) throw error;
  }
  try {
    data = await ask(true, true, true);
    priced = true;
    current = true;
    constrained = true;
    return shaped(data);
  } catch (error) {
    // A cloud from before groups of constraints: it has the allergens alone, switched on.
    if (!unknownField(error)) throw error;
    constrained = false;
  }
  try {
    data = await ask(true, true);
    priced = true;
    current = true;
    return shaped(data);
  } catch (error) {
    // A shop server from before payment per way of ordering.
    if (!unknownField(error)) throw error;
    current = false;
  }
  try {
    data = await ask(true);
    priced = true;
  } catch (error) {
    // A shop server from before options and add-ons does not know those fields: the menu without them.
    if (!unknownField(error)) throw error;
    data = await ask(false);
    priced = false;
  }
  return shaped(data);
}

type Loaded = { shop: Shop; catalog: Omit<Menu, "addons">; addons?: Menu["addons"]; constraintGroups?: unknown };

/** An add-on from a cloud older than levels: on the bill, or on every dish. */
function withLevel(addon: Omit<Addon, "level" | "targets"> & Partial<Pick<Addon, "level" | "targets">>): Addon {
  const level = addon.level ?? (addon.scope === "item" ? "category" : "bill");
  return { ...addon, level, targets: level === "bill" ? [] : (addon.targets ?? []) };
}

/** The answer as the site uses it: the theme and groups read leniently. */
function shaped(data: Loaded): { shop: Shop; menu: Menu; groups: ConstraintGroup[] } {
  return {
    // The shop's colour paints its pages in Dan's look (DAN-92); a cloud from before has its theme.
    shop: { ...data.shop, theme: data.shop.brand !== undefined ? brandTheme(data.shop.brand) : normalizeTheme(data.shop.theme) },
    menu: { ...data.catalog, addons: (data.addons ?? []).map(withLevel) },
    // A cloud from before groups has the allergens alone, asked on every order.
    groups: normalizeGroups(data.constraintGroups),
  };
}

/**
 * What a basket comes to, worked out by the shop: each line, the add-ons on
 * the bill, and the total before any delivery fee. `addons`: the bill
 * add-ons ticked; left out, the ones ticked to begin with.
 */
export async function quote(input: { lines: OrderLineInput[]; addons?: string[] }, options?: Options): Promise<Quote> {
  const demo = demoHere(options);
  if (demo) return demoBackend(demo).quote(input);
  const data = await call<{ quote: Quote }>(
    `query Quote($input: QuoteInput!) { quote(input: $input) { totalPence addons { ${APPLIED} } lines { number nameEn nameZh qty unitPricePence totalPence options { choiceId nameEn nameZh pricePence } addons { ${APPLIED} } } } }`,
    { input },
    options,
  );
  return data.quote;
}

export async function placeOrder(input: PlaceOrderInput, options?: Options) {
  const demo = demoHere(options);
  if (demo) return demoBackend(demo).placeOrder(input);
  const data = await call<{ placeOrder: { token: string; order: PublicOrder } }>(
    // Without the wait: the order's own page asks for it.
    `mutation Place($input: PlaceOrderInput!) { placeOrder(input: $input) { token order { ${orderFields(false)} } } }`,
    { input },
    options,
  );
  return data.placeOrder;
}

/** What an Uber courier to this address costs now. Held for 20 minutes; pass its token with the order. */
export async function deliveryQuote(
  input: { address: string; postcode: string; phone: string; lines: OrderLineInput[]; addons?: string[] },
  options?: Options,
): Promise<DeliveryQuote> {
  if (demoHere(options)) throw new ApiError("delivery_off", "A demo shop does not deliver.");
  const data = await call<{ deliveryQuote: DeliveryQuote }>(
    "mutation Quote($input: DeliveryQuoteInput!) { deliveryQuote(input: $input) { token feePence expiresAt } }",
    { input },
    options,
  );
  return data.deliveryQuote;
}

export async function loadOrder(token: string, options?: Options): Promise<PublicOrder> {
  const demo = demoHere(options);
  if (demo) return demoBackend(demo).order(token);
  const ask = (withWait: boolean) => call<{ order: PublicOrder }>(`query Order($token: String!) { order(token: $token) { ${orderFields(withWait)} } }`, { token }, options);
  if (!waits) return (await ask(false)).order;
  try {
    return (await ask(true)).order;
  } catch (error) {
    // A cloud from before the estimated wait (DAN-58) does not know the field.
    if (!(error instanceof ApiError && error.code === "error")) throw error;
    noWaits();
    return (await ask(false)).order;
  }
}

/**
 * Emails the order's bill to this address (DAN-66), from the shop's name.
 * The address is used for that one email and is not kept. `locale`: the
 * page's language. Refused with `email`, `rate_limited`, `email_failed`,
 * `email_unavailable` or `not_ready`.
 */
export async function emailBill(token: string, email: string, locale: string, options?: Options): Promise<void> {
  // The demo sends no email: it offers none (`emailBills` is off).
  if (demoHere(options)) throw new ApiError("email_unavailable", "A demo shop sends no email.");
  await call<{ emailBill: boolean }>("mutation EmailBill($token: String!, $email: String!, $locale: String) { emailBill(token: $token, email: $email, locale: $locale) }", { token, email, locale }, options);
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
  // A demo shop's pictures are this site's own.
  const demo = demoShopAt(shop);
  if (demo) return demoPhoto(demo, photo, size);
  if (!photo || !base || !shop || !/^images\/[0-9a-f]{64}$/.test(photo)) return null;
  return `${base}/shops/${encodeURIComponent(shop)}/${photo}/${size}.jpg`;
}
