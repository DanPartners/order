import { describe, expect, it } from "vitest";
import { firstProblemStep, partForError, partsFor, placeOf, reachable, stepNamed, stepOf, stepOfProblem, STEPS, type Problem } from "./checkout-steps";
import { isStepName } from "./use-checkout-step";

// A shop with collection and delivery, delivery chosen, asking allergens and its own age limit.
const full = partsFor({ ways: ["collection", "delivery"], way: "delivery", checks: 2, free: false, details: true });
// A table's order where nothing is confirmed: it may go without the details (DAN-165).
const short = partsFor({ ways: ["eat_in"], way: "eat_in", checks: 0, free: false, details: false });

describe("the two pages of a checkout (DAN-218)", () => {
  it("are the order, then paying for it, always", () => {
    expect(STEPS).toEqual(["order", "pay"]);
    expect(placeOf("order")).toEqual({ number: 1, of: 2 });
    expect(placeOf("pay")).toEqual({ number: 2, of: 2 });
  });

  it("are each a name the address may hold, so the bill stays up on a phone on both (DAN-165)", () => {
    for (const step of STEPS) {
      expect(stepNamed(step), step).toBe(step);
      expect(isStepName(step), step).toBe(true);
    }
    // Not the page's content, nor a word every object has.
    for (const name of ["", "main", "constructor"]) expect(isStepName(name), name).toBe(false);
  });

  it("answer to the names of the longer checkout before (DAN-76), each at the page that asks it now", () => {
    for (const name of ["way", "check-allergens", "check-g-legal"]) expect(stepNamed(name), name).toBe("order");
    for (const name of ["method", "details"]) expect(stepNamed(name), name).toBe("pay");
  });
});

describe("what the pages ask", () => {
  it("is how to get it and the checks with the order, then the address, how to pay and the details", () => {
    // How to pay comes before the details (RK, 17 Dec 2026, DAN-165): the way to pay says whether they are needed.
    expect(full).toEqual(["items", "way", "checks", "address", "method", "details", "send"]);
    expect(full.filter((part) => stepOf(part) === "order")).toEqual(["items", "way", "checks"]);
    expect(full.filter((part) => stepOf(part) === "pay")).toEqual(["address", "method", "details", "send"]);
  });

  it("leaves out how to get it where there is no choice, and the address where nothing is delivered", () => {
    expect(partsFor({ ways: ["collection"], way: "collection", checks: 1, free: false, details: true })).toEqual(["items", "checks", "method", "details", "send"]);
    expect(partsFor({ ways: ["collection", "delivery"], way: "collection", checks: 1, free: false, details: true })).toEqual(["items", "way", "checks", "method", "details", "send"]);
    // Delivery alone is no choice, but it has an address to ask for.
    expect(partsFor({ ways: ["delivery"], way: "delivery", checks: 0, free: false, details: true })).toEqual(["items", "address", "method", "details", "send"]);
  });

  it("leaves out how to pay when there is nothing to pay, and the details where the order may go without them (DAN-67, DAN-165)", () => {
    expect(short).toEqual(["items", "method", "send"]);
    expect(partsFor({ ways: ["collection"], way: "collection", checks: 1, free: true, details: false })).toEqual(["items", "checks", "send"]);
  });
});

describe("where a problem is put right", () => {
  it("is the order for what is on it and what is confirmed, and paying for the address and the details", () => {
    for (const problem of ["price", "size", "minimum", "confirm:allergens", "confirm:g-legal"] as Problem[]) expect(stepOfProblem(problem), problem).toBe("order");
    for (const problem of ["address", "postcode", "quote", "name", "phone"] as Problem[]) expect(stepOfProblem(problem), problem).toBe("pay");
  });

  it("is the order first, when both pages have one", () => {
    expect(firstProblemStep([])).toBeNull();
    expect(firstProblemStep(["phone", "confirm:g-legal", "postcode"])).toBe("order");
    expect(firstProblemStep(["name", "postcode"])).toBe("pay");
  });
});

describe("the page shown for an address", () => {
  it("is paying when it is asked for and the order has nothing left to do", () => {
    expect(reachable("pay", [])).toBe("pay");
    expect(reachable("pay", ["address", "name", "phone"])).toBe("pay");
  });

  it("is the order while it has something left: a box not ticked is never passed", () => {
    expect(reachable("pay", ["confirm:allergens"])).toBe("order");
    expect(reachable("pay", ["price"])).toBe("order");
    expect(reachable("pay", ["minimum", "name"])).toBe("order");
  });

  it("is the order for no name, or one that is no page, and never sends the customer forward", () => {
    for (const wanted of ["order", "", null, undefined, "main", "details", "check-allergens"]) expect(reachable(wanted, []), String(wanted)).toBe("order");
  });
});

describe("where a refusal from the shop is said", () => {
  it("is at the items for one sold out or changed, and an order too large", () => {
    // `not_served`: no longer served at this time of day (DAN-166). `cart_`: a table's cart another guest changed (DAN-136).
    for (const code of ["sold_out", "not_served", "unknown_item", "bad_options", "bad_addon", "too_large_order", "cart_changed", "cart_empty", "cart_full"]) {
      expect(partForError(code, full), code).toBe("items");
      expect(partForError(code, short), code).toBe("items");
    }
  });

  it("is at how to get it for a way switched off and an order under the delivery minimum", () => {
    for (const code of ["collection_off", "delivery_off", "below_minimum"]) expect(partForError(code, full), code).toBe("way");
    // Delivery alone has no choice to change: more is added to the order.
    expect(partForError("below_minimum", partsFor({ ways: ["delivery"], way: "delivery", checks: 0, free: false, details: true }))).toBe("items");
  });

  it("is at the checks for one not confirmed", () => {
    for (const code of ["allergens_unconfirmed", "constraints_unconfirmed"]) expect(partForError(code, full), code).toBe("checks");
  });

  it("is at the address for where it goes and what bringing it costs", () => {
    for (const code of ["postcode", "address", "quote_expired", "uber_undeliverable", "uber_busy", "uber_unavailable", "uber_account", "uber_shop_details"]) {
      expect(partForError(code, full), code).toBe("address");
    }
  });

  it("is at how to pay for a way the shop no longer takes", () => {
    for (const code of ["pay_in_person_off", "bank_transfer_off", "card_unavailable", "payment_unavailable"]) {
      expect(partForError(code, full), code).toBe("method");
      expect(partForError(code, short), code).toBe("method");
    }
  });

  it("is at the details when they are needed after all, and for a phone a courier cannot call", () => {
    for (const code of ["details_needed", "promo_needs_phone", "phone"]) expect(partForError(code, full), code).toBe("details");
    // Where a courier's price is asked for, the phone number is with the address.
    expect(partForError("phone", full, true)).toBe("address");
  });

  it("is by the button for anything else, to send again", () => {
    for (const code of ["busy", "rate_limited", "unreachable", "not_taking_orders", "table_off", "promo_ended", "invalid", "error", "something_new"]) expect(partForError(code, full), code).toBe("send");
  });

  it("is by the button when this visit is not asked for it", () => {
    for (const code of ["delivery_off", "allergens_unconfirmed", "constraints_unconfirmed", "postcode", "details_needed", "phone"]) expect(partForError(code, short), code).toBe("send");
  });
});
