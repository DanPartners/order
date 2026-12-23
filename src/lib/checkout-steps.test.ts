import { describe, expect, it } from "vitest";
import { firstProblemStep, nextStep, placeIn, previousStep, reachable, stepForAddress, stepForError, stepNamed, stepOfProblem, stepsFor } from "./checkout-steps";
import { isStepName } from "./use-checkout-step";

const ids = (steps: { id: string }[]) => steps.map((step) => step.id);

// A shop with collection and delivery, asking allergens and its own age limit, with two ways to pay.
const full = stepsFor({ ways: ["collection", "delivery"], checks: ["allergens", "g-legal"], payChoices: 2 });
// A table's order where nothing is confirmed, with one way to pay: it may go without the details (DAN-165).
const short = stepsFor({ ways: ["eat_in"], checks: [], payChoices: 1, details: false });

describe("the steps of a checkout", () => {
  it("are the order, how to get it, each check on its own page, how to pay and the payment", () => {
    // Name and phone sit on how to pay when there is a choice (RK, 17 Dec 2026, DAN-165): the way to pay says whether they can be skipped.
    expect(ids(full)).toEqual(["order", "way", "check-allergens", "check-g-legal", "method", "pay"]);
    expect(full.map((step) => step.kind)).toEqual(["order", "way", "check", "check", "method", "pay"]);
    expect(full[3].group).toBe("g-legal");
  });

  it("leave out how to pay when there is one way to pay, or nothing to pay", () => {
    expect(ids(stepsFor({ ways: ["collection"], checks: [], payChoices: 3 }))).toEqual(["order", "method", "pay"]);
    expect(ids(stepsFor({ ways: ["collection"], checks: [], payChoices: 1 }))).toEqual(["order", "details", "pay"]);
    expect(ids(stepsFor({ ways: ["collection"], checks: [], payChoices: 0 }))).toEqual(["order", "details", "pay"]);
  });

  it("leave out how to get it when there is nothing to choose and no address to give", () => {
    expect(ids(stepsFor({ ways: ["collection"], checks: ["allergens"], payChoices: 1 }))).toEqual(["order", "check-allergens", "details", "pay"]);
    expect(ids(stepsFor({ ways: ["eat_in"], checks: ["allergens"], payChoices: 1 }))).toEqual(["order", "check-allergens", "details", "pay"]);
    // Delivery alone is no choice, but it has an address to ask for.
    expect(ids(stepsFor({ ways: ["delivery"], checks: [], payChoices: 1 }))).toEqual(["order", "way", "details", "pay"]);
  });

  it("leave out the checks when none applies, and always end with the payment", () => {
    expect(ids(stepsFor({ ways: ["collection"], checks: [], payChoices: 1 }))).toEqual(["order", "details", "pay"]);
    expect(ids(stepsFor({ ways: [], checks: [], payChoices: 0 }))).toEqual(["order", "details", "pay"]);
  });

  it("leave out the details where the order may go without them: it goes to the kitchen first (RK, 17 Dec 2026, DAN-165)", () => {
    expect(ids(short)).toEqual(["order", "pay"]);
    expect(ids(stepsFor({ ways: ["collection"], checks: ["allergens"], payChoices: 2, details: false }))).toEqual(["order", "check-allergens", "method", "pay"]);
    expect(ids(stepsFor({ ways: ["collection"], checks: ["allergens"], payChoices: 2 }))).toEqual(["order", "check-allergens", "method", "pay"]);
  });

  it("are each a name the address may hold, so the bill stays up on a phone at every step (DAN-165)", () => {
    for (const id of ids(full)) expect(isStepName(id), id).toBe(true);
    expect(isStepName("main")).toBe(false);
  });

  it("ask a group once, however often it is named", () => {
    expect(ids(stepsFor({ ways: ["collection"], checks: ["allergens", "allergens"], payChoices: 1 }))).toEqual(["order", "check-allergens", "details", "pay"]);
  });
});

describe("moving between steps", () => {
  it("goes to the next and the one before, and stops at each end", () => {
    expect(nextStep(full, "order")?.id).toBe("way");
    expect(nextStep(full, "check-allergens")?.id).toBe("check-g-legal");
    expect(nextStep(full, "pay")).toBeNull();
    expect(previousStep(full, "pay")?.id).toBe("method");
    expect(previousStep(full, "method")?.id).toBe("check-g-legal");
    expect(previousStep(full, "order")).toBeNull();
  });

  it("skips what this visit does not have", () => {
    expect(nextStep(short, "order")?.id).toBe("pay");
    expect(previousStep(short, "pay")?.id).toBe("order");
  });

  it("has no next or before for a name that is no step", () => {
    expect(nextStep(full, "main")).toBeNull();
    expect(previousStep(full, "main")).toBeNull();
    expect(stepNamed(full, "main")).toBeNull();
    expect(stepNamed(full, "")).toBeNull();
    expect(stepNamed(full, null)).toBeNull();
    expect(stepNamed(full, "details")).toBeNull();
    expect(stepForAddress(full, "details")?.id).toBe("method");
    expect(stepForAddress(short, "details")?.id).toBe("pay");
    expect(stepForAddress(full, "method")?.id).toBe("method");
  });

  it("says where the customer is", () => {
    expect(placeIn(full, "order")).toEqual({ number: 1, of: 6 });
    expect(placeIn(full, "check-g-legal")).toEqual({ number: 4, of: 6 });
    expect(placeIn(short, "pay")).toEqual({ number: 2, of: 2 });
    expect(placeIn(short, "way")).toEqual({ number: 1, of: 2 });
  });
});

describe("where a problem is put right", () => {
  it("is the step that asks for it", () => {
    expect(stepOfProblem(full, "price").id).toBe("order");
    expect(stepOfProblem(full, "size").id).toBe("order");
    expect(stepOfProblem(full, "minimum").id).toBe("way");
    expect(stepOfProblem(full, "address").id).toBe("way");
    expect(stepOfProblem(full, "postcode").id).toBe("way");
    expect(stepOfProblem(full, "quote").id).toBe("way");
    expect(stepOfProblem(full, "confirm:g-legal").id).toBe("check-g-legal");
    expect(stepOfProblem(full, "name").id).toBe("method");
    expect(stepOfProblem(full, "phone").id).toBe("method");
    expect(stepOfProblem(stepsFor({ ways: ["collection"], checks: [], payChoices: 1 }), "name").id).toBe("details");
  });

  it("is the last step when this visit has no such step", () => {
    expect(stepOfProblem(short, "address").id).toBe("pay");
    expect(stepOfProblem(short, "confirm:allergens").id).toBe("pay");
  });

  it("finds the earliest step with a problem", () => {
    expect(firstProblemStep(full, [])).toBeNull();
    expect(firstProblemStep(full, ["phone", "confirm:g-legal", "postcode"])?.id).toBe("way");
    expect(firstProblemStep(full, ["name", "confirm:g-legal"])?.id).toBe("check-g-legal");
    expect(firstProblemStep(full, ["name"])?.id).toBe("method");
  });
});

describe("the step shown for an address", () => {
  it("is the one named when every step before it is done", () => {
    expect(reachable(full, "pay", []).id).toBe("pay");
    expect(reachable(full, "method", ["name", "phone"]).id).toBe("method");
    expect(reachable(full, "way", ["address", "name"]).id).toBe("way");
  });

  it("is the earliest step with something left to do, when the address names a later one", () => {
    expect(reachable(full, "pay", ["name"]).id).toBe("method");
    expect(reachable(full, "pay", ["confirm:allergens", "confirm:g-legal", "name", "phone"]).id).toBe("check-allergens");
    expect(reachable(full, "method", ["price"]).id).toBe("order");
  });

  it("never sends the customer forward", () => {
    expect(reachable(full, "order", ["name"]).id).toBe("order");
    expect(reachable(full, "way", ["confirm:g-legal"]).id).toBe("way");
  });

  it("is the first step for no name, or one that is no step", () => {
    expect(reachable(full, "", []).id).toBe("order");
    expect(reachable(full, null, []).id).toBe("order");
    expect(reachable(full, "main", []).id).toBe("order");
    // An old `#details` link: name and phone are on how to pay when that step is there.
    expect(reachable(full, "details", []).id).toBe("method");
    // A check the basket no longer needs.
    expect(reachable(short, "check-allergens", []).id).toBe("order");
  });
});

describe("where a refusal from the shop sends the customer", () => {
  it("is the order for an item sold out or changed, and an order too large", () => {
    for (const code of ["sold_out", "unknown_item", "bad_options", "bad_addon", "too_large_order"]) expect(stepForError(code, full).id, code).toBe("order");
    // A table's shared cart that another guest changed, emptied or filled (DAN-136): look at the order again.
    for (const code of ["cart_changed", "cart_empty", "cart_full"]) expect(stepForError(code, full).id, code).toBe("order");
  });

  it("is how to get it for the way of ordering, the address and the delivery price", () => {
    for (const code of ["collection_off", "delivery_off", "below_minimum", "postcode", "address", "quote_expired", "uber_undeliverable", "uber_busy", "uber_unavailable"]) {
      expect(stepForError(code, full).id, code).toBe("way");
    }
  });

  it("is the allergens' own page when they were not confirmed", () => {
    expect(stepForError("allergens_unconfirmed", full, ["g-legal"]).id).toBe("check-allergens");
    // A shop that asks its own group and not allergens: the check not ticked.
    const own = stepsFor({ ways: ["collection"], checks: ["g-legal"], payChoices: 1 });
    expect(stepForError("allergens_unconfirmed", own, ["g-legal"]).id).toBe("check-g-legal");
  });

  it("is the first check not ticked when the shop does not say which, or the first check", () => {
    expect(stepForError("constraints_unconfirmed", full, ["g-legal"]).id).toBe("check-g-legal");
    expect(stepForError("constraints_unconfirmed", full, ["allergens", "g-legal"]).id).toBe("check-allergens");
    expect(stepForError("constraints_unconfirmed", full, []).id).toBe("check-allergens");
    expect(stepForError("constraints_unconfirmed", full).id).toBe("check-allergens");
  });

  it("is your details for a phone number that cannot be called", () => {
    expect(stepForError("phone", full).id).toBe("method");
    // An order with no details step: where it is sent, unless how to pay is still there to ask them.
    expect(stepForError("details_needed", short).id).toBe("pay");
    expect(stepForError("details_needed", full).id).toBe("method");
    expect(stepForError("details_needed", stepsFor({ ways: ["collection"], checks: [], payChoices: 1 })).id).toBe("details");
    // A promo code counted by phone number (DAN-67); any other refusal of a code stays where the order is sent.
    expect(stepForError("promo_needs_phone", full).id).toBe("method");
    expect(stepForError("promo_ended", full).id).toBe(full.at(-1)?.id);
  });

  it("is how to pay for the terms of payment, or the last step when there is no choice to make", () => {
    for (const code of ["pay_in_person_off", "bank_transfer_off", "card_unavailable", "payment_unavailable"]) {
      expect(stepForError(code, full).id, code).toBe("method");
      expect(stepForError(code, short).id, code).toBe("pay");
    }
  });

  it("stays on the last step for anything else, to send again", () => {
    for (const code of ["busy", "rate_limited", "unreachable", "not_taking_orders", "table_off", "invalid", "error", "something_new"]) expect(stepForError(code, full).id, code).toBe("pay");
  });

  it("stays on the last step when this visit has no step for it", () => {
    expect(stepForError("delivery_off", short).id).toBe("pay");
    expect(stepForError("allergens_unconfirmed", short).id).toBe("pay");
    expect(stepForError("constraints_unconfirmed", short, ["g-legal"]).id).toBe("pay");
  });
});
