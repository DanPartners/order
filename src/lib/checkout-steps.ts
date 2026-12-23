import { ALLERGENS_GROUP } from "./constraints";
import type { Way } from "./ordering";

/**
 * The checkout, one section at a time (DAN-76). Each step is the whole page
 * and has one job:
 *
 * 1. `order`: the basket and the add-ons for the bill.
 * 2. `way`: collection or delivery, with the delivery address.
 * 3. `check`: one group the customer confirms (allergens, an age limit), a
 *    page for each group.
 * 4. `method`: how to pay, when there is more than one way. Name and phone
 *    sit on this step when the order needs them, as the way to pay says
 *    whether it does (RK, 17 Dec 2026, DAN-165).
 * 5. `details`: name and phone, only where the order needs them and there
 *    was no choice of how to pay. An order that may go without them goes to
 *    the kitchen first, and the customer adds them on the order page after.
 * 6. `pay`: the way to pay chosen, the total, and the button that sends the order.
 *
 * A step with nothing to ask is left out. Nothing here knows the page: it
 * says which steps there are for a shop and a basket, which comes next and
 * before, which step a problem belongs to, and where a refusal from the shop
 * sends the customer.
 */
export type StepKind = "order" | "way" | "check" | "method" | "details" | "pay";

export type Step = {
  kind: StepKind;
  /** Its name in the page's address (`/checkout#details`): the kind, or for a check `check-` and its group. */
  id: string;
  /** For a check: the group it asks. */
  group?: string;
};

/**
 * The steps for this visit, in order. `ways`: how the order can be had
 * (`offerFor`). `checks`: the ids of the groups the customer confirms for
 * this basket (`applying`). `payChoices`: how many ways to pay there are for
 * the way it is had (`payWaysFor`), 0 for an order with nothing to pay.
 * `details`: whether the order needs a name and phone before it is sent
 * (`detailsOptional`); without them it is sent first and they come after.
 *
 * How to get it is asked when there is a choice to make, or an address to
 * give. A table's order, or a shop with collection alone, has nothing to ask.
 * How to pay is asked when there is a choice to make. Name and phone, when
 * the order needs them, are asked on how to pay when that step is there, and
 * otherwise on a details step of their own.
 */
export function stepsFor({
  ways,
  checks,
  payChoices,
  details = true,
}: {
  ways: Way[];
  checks: string[];
  payChoices: number;
  details?: boolean;
}): Step[] {
  const steps: Step[] = [{ kind: "order", id: "order" }];
  if (ways.length > 1 || ways.includes("delivery")) steps.push({ kind: "way", id: "way" });
  for (const group of [...new Set(checks)]) steps.push({ kind: "check", id: `check-${group}`, group });
  if (payChoices > 1) steps.push({ kind: "method", id: "method" });
  else if (details) steps.push({ kind: "details", id: "details" });
  steps.push({ kind: "pay", id: "pay" });
  return steps;
}

/** The step of that name, or null: the address may name a step this basket no longer has. */
export function stepNamed(steps: Step[], id: string | null | undefined): Step | null {
  return steps.find((step) => step.id === id) ?? null;
}

/**
 * The step an address names. `#details` still opens the bill: when name and
 * phone are asked on how to pay, that is the step; when they are not asked
 * at all, the last step.
 */
export function stepForAddress(steps: Step[], id: string | null | undefined): Step | null {
  const named = stepNamed(steps, id);
  if (named) return named;
  if (id !== "details") return null;
  return firstOf(steps, "method") ?? lastOf(steps);
}

/** The step after this one, or null on the last. */
export function nextStep(steps: Step[], id: string): Step | null {
  const index = steps.findIndex((step) => step.id === id);
  return index < 0 ? null : (steps[index + 1] ?? null);
}

/** The step before this one, or null on the first. */
export function previousStep(steps: Step[], id: string): Step | null {
  const index = steps.findIndex((step) => step.id === id);
  return index < 1 ? null : steps[index - 1];
}

/** Where the customer is: "Step 2 of 4". An unknown step is the first. */
export function placeIn(steps: Step[], id: string): { number: number; of: number } {
  return { number: Math.max(0, steps.findIndex((step) => step.id === id)) + 1, of: steps.length };
}

/**
 * What stops an order going further, found on the page before anything is sent:
 *
 * - `price`: the shop has not said what the order comes to; `size`: it is over what the site takes.
 * - `minimum`: under the shop's minimum for delivery.
 * - `address`, `postcode`, `quote`: where a delivery goes, and Uber's price for it.
 * - `confirm:<group>`: a group not ticked.
 * - `name`, `phone`: who is ordering.
 */
export type Problem = "price" | "size" | "minimum" | "address" | "postcode" | "quote" | "name" | "phone" | `confirm:${string}`;

const lastOf = (steps: Step[]) => steps[steps.length - 1];
const firstOf = (steps: Step[], kind: StepKind) => steps.find((step) => step.kind === kind);

/**
 * The step where a problem is put right. One whose own step is not among
 * these (an address when nothing is delivered) falls to the last step, where
 * the order is sent.
 */
export function stepOfProblem(steps: Step[], problem: Problem): Step {
  if (problem.startsWith("confirm:")) return stepNamed(steps, `check-${problem.slice("confirm:".length)}`) ?? lastOf(steps);
  if (problem === "name" || problem === "phone") return firstOf(steps, "details") ?? firstOf(steps, "method") ?? lastOf(steps);
  const kind: StepKind = problem === "price" || problem === "size" ? "order" : "way";
  return firstOf(steps, kind) ?? lastOf(steps);
}

/** The earliest step with a problem, or null when nothing is wrong. */
export function firstProblemStep(steps: Step[], problems: Problem[]): Step | null {
  const held = new Set(problems.map((problem) => stepOfProblem(steps, problem).id));
  return steps.find((step) => held.has(step.id)) ?? null;
}

/**
 * The step to show when the address asks for `wanted`: that one, unless a
 * step before it still has a problem, and then that earlier one. So a link
 * straight to the last step, or the page loaded again half way with what was
 * typed gone, starts where there is something to do. A name that is no step
 * is the first step.
 */
export function reachable(steps: Step[], wanted: string | null | undefined, problems: Problem[]): Step {
  const index = Math.max(0, steps.findIndex((step) => step.id === (stepForAddress(steps, wanted)?.id ?? wanted)));
  const stuck = firstProblemStep(steps, problems);
  const gate = stuck ? steps.indexOf(stuck) : steps.length;
  return steps[Math.min(index, gate)];
}

/** Refusals about what is in the order: fixed in the basket. */
const ABOUT_ORDER = ["sold_out", "not_served", "unknown_item", "bad_options", "bad_addon", "too_large_order", "cart_changed", "cart_empty", "cart_full"];
/** Refusals about how the order is had, and where it goes. */
const ABOUT_WAY = ["collection_off", "delivery_off", "below_minimum", "postcode", "address", "quote_expired", "uber_undeliverable", "uber_busy", "uber_unavailable", "uber_account", "uber_shop_details"];
/** Refusals about what the customer confirms. */
const ABOUT_CHECKS = ["allergens_unconfirmed", "constraints_unconfirmed"];
/** Refusals about the way to pay: one the shop stopped taking since the page loaded. */
const ABOUT_PAY = ["pay_in_person_off", "bank_transfer_off", "card_unavailable", "payment_unavailable"];
/** Refusals about who is ordering: a phone a courier cannot call, details needed for this way to pay (DAN-117), or a promo code counted by phone number (DAN-67). */
const ABOUT_DETAILS = ["phone", "details_needed", "promo_needs_phone"];

/**
 * The step a refusal from the shop sends the customer to: the one that fixes
 * it. `unticked`: the groups asked and not ticked now.
 *
 * - An item sold out, no longer served at this time of day (DAN-166) or changed, an order too large, a table's shared cart changed by another guest: the order.
 * - A way of ordering switched off, the address, the delivery price or minimum: how to get it.
 * - A check not confirmed: the allergens' own page for `allergens_unconfirmed`,
 *   otherwise the first check not ticked (the shop does not say which), or the first check.
 * - A phone number the courier cannot call, details needed to pay on collection or for delivery, or a promo code that needs the phone number: your details, or how to pay when they are asked there.
 * - A way to pay the shop no longer takes: how to pay, to choose another.
 * - Anything else (the shop is busy, the line dropped): the last step, to send again.
 *
 * A refusal whose step this visit does not have (a table's order has no way to choose) also stays on the last step.
 */
export function stepForError(code: string, steps: Step[], unticked: string[] = []): Step {
  const last = lastOf(steps);
  if (ABOUT_ORDER.includes(code)) return firstOf(steps, "order") ?? last;
  if (ABOUT_WAY.includes(code)) return firstOf(steps, "way") ?? last;
  if (ABOUT_DETAILS.includes(code)) return firstOf(steps, "details") ?? firstOf(steps, "method") ?? last;
  if (ABOUT_PAY.includes(code)) return firstOf(steps, "method") ?? last;
  if (ABOUT_CHECKS.includes(code)) {
    const checks = steps.filter((step) => step.kind === "check");
    const allergens = code === "allergens_unconfirmed" ? checks.find((step) => step.group === ALLERGENS_GROUP) : undefined;
    return allergens ?? checks.find((step) => step.group !== undefined && unticked.includes(step.group)) ?? checks[0] ?? last;
  }
  return last;
}
