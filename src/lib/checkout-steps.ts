import type { Way } from "./ordering";

/**
 * The checkout, in three steps (RK, 23 Dec 2026; two pages before that,
 * DAN-218, and one section a page before those, DAN-76). Each is the whole
 * bill:
 *
 * 1. `order`: what is on it. The basket and the add-ons for the bill, a promo
 *    code, and how to get it.
 * 2. `check`: every group the customer confirms (allergens, an age limit), a
 *    note for the shop, and a button for each way to pay, which goes on.
 * 3. `pay`: the way chosen, and what it needs. Where a delivery goes, the name
 *    and phone where this order needs them (DAN-165), where to email a
 *    confirmation if the customer wants one (DAN-313), the card form, and the
 *    button that sends it. Back leads to the ways to pay, to choose again.
 *
 * There are always these three, whatever the shop and the basket, so "Step 1
 * of 3" never changes on the way. What this visit has no need to ask is left
 * out of its step. Nothing here knows the page: it says what each asks, which
 * step a problem belongs to, and where a refusal from the shop is said.
 */
export type Step = "order" | "check" | "pay";
export const STEPS: readonly Step[] = ["order", "check", "pay"];

/** Names the steps had when there were more of them (DAN-76). A page left open since then, or a link kept, may still have one. */
const BEFORE: ReadonlyMap<string, Step> = new Map([
  ["way", "order"],
  ["method", "check"],
  ["details", "pay"],
]);

/** The step a name in the address means, or null when it is no step of the checkout. */
export function stepNamed(name: string): Step | null {
  if (name.startsWith("check-")) return "check";
  return STEPS.find((step) => step === name) ?? BEFORE.get(name) ?? null;
}

/** Where the customer is: "Step 1 of 3". */
export function placeOf(step: Step): { number: number; of: number } {
  return { number: STEPS.indexOf(step) + 1, of: STEPS.length };
}

/** The step before, where its "Back" leads. Null on the first. */
export function stepBefore(step: Step): Step | null {
  return STEPS[STEPS.indexOf(step) - 1] ?? null;
}

/**
 * A part of a step: something it asks, and where what is wrong with it is said.
 *
 * - `items`: the order itself. `way`: collection or delivery. `checks`: what the customer confirms.
 * - `method`: how to pay. `address`: where a delivery goes. `details`: the name and phone. `email`: where to email a
 *   confirmation, which may be left empty. `send`: by the button.
 */
export type Part = "items" | "way" | "checks" | "method" | "address" | "details" | "email" | "send";

const STEP_OF: Record<Part, Step> = { items: "order", way: "order", checks: "check", method: "check", address: "pay", details: "pay", email: "pay", send: "pay" };

/** The step a part is on. */
export function stepOf(part: Part): Step {
  return STEP_OF[part];
}

/**
 * What the steps ask on this visit, in order. `ways`: how the order can be had
 * (`offerFor`), and `way` the one chosen. `checks`: how many groups the
 * customer confirms for this basket (`applying`). `free`: there is nothing to
 * pay (DAN-67). `details`: whether the order needs a name and phone before it
 * is sent (`detailsOptional`); without them it is sent first and they come
 * after, on the order's own page. `email`: whether a confirmation of it can be
 * emailed (`asksForEmail`).
 *
 * How to get it is asked when there is a choice to make: a table's order, or a
 * shop with collection alone, has none. `askAgain`: the way chosen is no
 * longer offered, so it is asked with one way left too (DAN-211, text 28). How to pay comes before the details,
 * as the way to pay says whether they are needed (RK, 17 Dec 2026, DAN-165).
 */
export function partsFor({ ways, way, askAgain = false, checks, free, details, email = false }: { ways: Way[]; way: Way | null; askAgain?: boolean; checks: number; free: boolean; details: boolean; email?: boolean }): Part[] {
  const parts: Part[] = ["items"];
  if (ways.length > 1 || askAgain) parts.push("way");
  if (checks > 0) parts.push("checks");
  if (!free) parts.push("method");
  if (way === "delivery") parts.push("address");
  if (details) parts.push("details");
  if (email) parts.push("email");
  parts.push("send");
  return parts;
}

/**
 * What stops an order going further, found on the page before anything is sent:
 *
 * - `way`: collection or delivery not chosen yet, where the shop offers both (DAN-211, text 28).
 * - `price`: the shop has not said what the order comes to; `size`: it is over what the site takes.
 * - `minimum`: under the shop's minimum for delivery.
 * - `confirm:<group>`: a group not ticked.
 * - `note`: the note is longer than the shop takes (DAN-211, text 29).
 * - `method`: no way to pay chosen yet.
 * - `address`, `postcode`, `quote`: where a delivery goes, and Uber's price for it.
 * - `name`, `phone`: who is ordering.
 * - `email`: what is typed for the confirmation is no email address (DAN-313). Empty is no problem.
 */
export type Problem = "way" | "price" | "size" | "short" | "unshown" | "minimum" | "note" | "method" | "address" | "postcode" | "quote" | "name" | "phone" | "email" | `confirm:${string}`;

const ON_PAY: readonly Problem[] = ["address", "postcode", "quote", "name", "phone", "email"];

/** The step where a problem is put right. */
export function stepOfProblem(problem: Problem): Step {
  if (ON_PAY.includes(problem)) return "pay";
  return problem === "method" || problem === "note" || problem.startsWith("confirm:") ? "check" : "order";
}

/** The first step with a problem, or null when nothing is wrong. */
export function firstProblemStep(problems: Problem[]): Step | null {
  return STEPS.find((step) => problems.some((problem) => stepOfProblem(problem) === step)) ?? null;
}

/**
 * The step to show when the address asks for `wanted`: that one, once the
 * steps before it have nothing left to do, and the first that has otherwise.
 * So a link straight to paying, or the page loaded again half way with what
 * was ticked and chosen gone, starts where the customer has something to do.
 * A name that is no step is the order.
 */
export function reachable(wanted: string | null | undefined, problems: Problem[]): Step {
  const asked = STEPS.find((step) => step === wanted) ?? "order";
  const first = firstProblemStep(problems);
  return first && STEPS.indexOf(first) < STEPS.indexOf(asked) ? first : asked;
}

/** What each refusal is about. One not here is about nothing the customer can put right: it is said by the button, to send again. */
const ABOUT: Partial<Record<Part, readonly string[]>> = {
  // An item sold out, no longer served at this time of day (DAN-166) or changed, an order too large, a table's shared cart changed by another guest,
  // or less to pay than a card can be charged (DAN-263).
  items: ["sold_out", "not_served", "unknown_item", "bad_item", "menu_changed", "bad_options", "bad_addon", "too_large_order", "cart_changed", "cart_empty", "cart_full", "card_minimum"],
  way: ["collection_off", "delivery_off", "below_minimum"],
  checks: ["allergens_unconfirmed", "constraints_unconfirmed"],
  address: ["postcode", "address", "quote_expired", "uber_undeliverable", "uber_busy", "uber_unavailable", "uber_account", "uber_shop_details"],
  // One the shop stopped taking since the page loaded.
  method: ["pay_in_person_off", "bank_transfer_off", "card_unavailable", "payment_unavailable"],
  // Needed for this way to pay (DAN-117), or for a promo code counted by phone number (DAN-67), or a phone a courier cannot call.
  details: ["details_needed", "promo_needs_phone", "phone"],
  // An address the shop will not send a confirmation to.
  email: ["email"],
};

/**
 * The part of a step a refusal from the shop is said at, which is where it is
 * put right; the customer is taken to its step. `parts`: what this visit is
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
