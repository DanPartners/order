import type { Way } from "./ordering";

/**
 * The checkout, in two pages (RK, 23 Dec 2026, DAN-218; one section a page
 * before that, DAN-76). Each is the whole bill:
 *
 * 1. `order`: what is on it. The basket and the add-ons for the bill, a promo
 *    code, how to get it, and every group the customer confirms (allergens, an
 *    age limit).
 * 2. `pay`: where a delivery goes, how to pay, a note for the shop, the name
 *    and phone where this order needs them (DAN-165), and the button that
 *    sends it.
 *
 * There are always these two, whatever the shop and the basket, so "Step 1 of
 * 2" never changes on the way. What this visit has no need to ask is left out
 * of its page. Nothing here knows the page: it says what each asks, which page
 * a problem belongs to, and where a refusal from the shop is said.
 */
export type Step = "order" | "pay";
export const STEPS: readonly Step[] = ["order", "pay"];

/** Names the pages had when there were more of them (DAN-76). A page left open since then, or a link kept, may still have one. */
const BEFORE: ReadonlyMap<string, Step> = new Map([
  ["way", "order"],
  ["method", "pay"],
  ["details", "pay"],
]);

/** The page a name in the address means, or null when it is no page of the checkout. */
export function stepNamed(name: string): Step | null {
  if (name.startsWith("check-")) return "order";
  return STEPS.find((step) => step === name) ?? BEFORE.get(name) ?? null;
}

/** Where the customer is: "Step 1 of 2". */
export function placeOf(step: Step): { number: number; of: number } {
  return { number: STEPS.indexOf(step) + 1, of: STEPS.length };
}

/**
 * A part of a page: something it asks, and where what is wrong with it is said.
 *
 * - `items`: the order itself. `way`: collection or delivery. `checks`: what the customer confirms.
 * - `address`: where a delivery goes. `method`: how to pay. `details`: the name and phone. `send`: by the button.
 */
export type Part = "items" | "way" | "checks" | "address" | "method" | "details" | "send";

const STEP_OF: Record<Part, Step> = { items: "order", way: "order", checks: "order", address: "pay", method: "pay", details: "pay", send: "pay" };

/** The page a part is on. */
export function stepOf(part: Part): Step {
  return STEP_OF[part];
}

/**
 * What the pages ask on this visit, in order. `ways`: how the order can be had
 * (`offerFor`), and `way` the one chosen. `checks`: how many groups the
 * customer confirms for this basket (`applying`). `free`: there is nothing to
 * pay (DAN-67). `details`: whether the order needs a name and phone before it
 * is sent (`detailsOptional`); without them it is sent first and they come
 * after, on the order's own page.
 *
 * How to get it is asked when there is a choice to make: a table's order, or a
 * shop with collection alone, has none. How to pay comes before the details,
 * as the way to pay says whether they are needed (RK, 17 Dec 2026, DAN-165).
 */
export function partsFor({ ways, way, checks, free, details }: { ways: Way[]; way: Way | null; checks: number; free: boolean; details: boolean }): Part[] {
  const parts: Part[] = ["items"];
  if (ways.length > 1) parts.push("way");
  if (checks > 0) parts.push("checks");
  if (way === "delivery") parts.push("address");
  if (!free) parts.push("method");
  if (details) parts.push("details");
  parts.push("send");
  return parts;
}

/**
 * What stops an order going further, found on the page before anything is sent:
 *
 * - `price`: the shop has not said what the order comes to; `size`: it is over what the site takes.
 * - `minimum`: under the shop's minimum for delivery.
 * - `confirm:<group>`: a group not ticked.
 * - `address`, `postcode`, `quote`: where a delivery goes, and Uber's price for it.
 * - `name`, `phone`: who is ordering.
 */
export type Problem = "price" | "size" | "minimum" | "address" | "postcode" | "quote" | "name" | "phone" | `confirm:${string}`;

const ON_PAY: readonly Problem[] = ["address", "postcode", "quote", "name", "phone"];

/** The page where a problem is put right. */
export function stepOfProblem(problem: Problem): Step {
  return ON_PAY.includes(problem) ? "pay" : "order";
}

/** The first page with a problem, or null when nothing is wrong. */
export function firstProblemStep(problems: Problem[]): Step | null {
  return STEPS.find((step) => problems.some((problem) => stepOfProblem(problem) === step)) ?? null;
}

/**
 * The page to show when the address asks for `wanted`: paying, once the order
 * has nothing left to do on it, and the order otherwise. So a link straight to
 * paying, or the page loaded again half way with what was ticked gone, starts
 * at the order. A name that is no page is the order too.
 */
export function reachable(wanted: string | null | undefined, problems: Problem[]): Step {
  return wanted === "pay" && firstProblemStep(problems) !== "order" ? "pay" : "order";
}

/** What each refusal is about. One not here is about nothing the customer can put right: it is said by the button, to send again. */
const ABOUT: Partial<Record<Part, readonly string[]>> = {
  // An item sold out, no longer served at this time of day (DAN-166) or changed, an order too large, a table's shared cart changed by another guest.
  items: ["sold_out", "not_served", "unknown_item", "bad_options", "bad_addon", "too_large_order", "cart_changed", "cart_empty", "cart_full"],
  way: ["collection_off", "delivery_off", "below_minimum"],
  checks: ["allergens_unconfirmed", "constraints_unconfirmed"],
  address: ["postcode", "address", "quote_expired", "uber_undeliverable", "uber_busy", "uber_unavailable", "uber_account", "uber_shop_details"],
  // One the shop stopped taking since the page loaded.
  method: ["pay_in_person_off", "bank_transfer_off", "card_unavailable", "payment_unavailable"],
  // Needed for this way to pay (DAN-117), or for a promo code counted by phone number (DAN-67), or a phone a courier cannot call.
  details: ["details_needed", "promo_needs_phone", "phone"],
};

/**
 * The part of a page a refusal from the shop is said at, which is where it is
 * put right; the customer is taken to its page. `parts`: what this visit is
 * asked (`partsFor`). `quoted`: a courier's price is asked for, so the phone
 * number is with the address.
 *
 * A refusal about something this visit is not asked (a table's order has no
 * way to choose) is said by the button. An order under the delivery minimum
 * with no other way to have it is put right by adding to it.
 */
export function partForError(code: string, parts: readonly Part[], quoted = false): Part {
  const about = (Object.keys(ABOUT) as Part[]).find((part) => ABOUT[part]?.includes(code)) ?? "send";
  const part = code === "phone" && quoted ? "address" : code === "below_minimum" && !parts.includes("way") ? "items" : about;
  return parts.includes(part) ? part : "send";
}
