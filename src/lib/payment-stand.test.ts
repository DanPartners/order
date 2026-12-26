import { describe, expect, it } from "vitest";
import { paymentStand } from "./payment-stand";

const refusal = { type: "card_error", message: "Your card was declined." };

describe("what stands on an order's page where the money is asked for (DAN-262)", () => {
  it("is no form while the bank is still working", () => {
    expect(paymentStand({ status: "processing" }, true)).toBe("working");
    // Even with an earlier try's refusal still on the payment.
    expect(paymentStand({ status: "processing", last_payment_error: refusal }, true)).toBe("working");
  });

  it("is no form once it is paid", () => {
    expect(paymentStand({ status: "succeeded" }, true)).toBe("checking");
    expect(paymentStand({ status: "requires_capture" }, true)).toBe("checking");
  });

  it("is the form under the words for a refused payment", () => {
    expect(paymentStand({ status: "requires_payment_method", last_payment_error: refusal }, true)).toBe("refused");
  });

  it("is the form alone where nobody has tried yet, or there is more to do", () => {
    expect(paymentStand({ status: "requires_payment_method" }, true)).toBe("form");
    expect(paymentStand({ status: "requires_payment_method", last_payment_error: null }, true)).toBe("form");
    for (const status of ["requires_action", "requires_confirmation", "a_status_of_next_year"]) {
      expect(paymentStand({ status, last_payment_error: refusal }, true), status).toBe("form");
    }
  });

  it("is what the page showed before for a payment that was cancelled", () => {
    expect(paymentStand({ status: "canceled", last_payment_error: refusal }, true)).toBe("form");
  });

  it("is the form, as before, where Stripe did not answer", () => {
    expect(paymentStand(null, true)).toBe("form");
  });

  it("is no form at a shop that cannot take a card, with words instead", () => {
    expect(paymentStand(null, false)).toBe("no_card");
    expect(paymentStand({ status: "requires_payment_method" }, false)).toBe("no_card");
    expect(paymentStand({ status: "requires_payment_method", last_payment_error: refusal }, false)).toBe("no_card");
  });

  // "Nothing was charged" never stands over money Stripe has said is on its way or taken.
  it("still says the bank is working, or the payment is checked, where the shop has stopped taking cards since", () => {
    expect(paymentStand({ status: "processing" }, false)).toBe("working");
    expect(paymentStand({ status: "succeeded" }, false)).toBe("checking");
  });

  // A try made here met a fault that is not the card's: it may have taken the money.
  it("is no form after a fault of the line, until Stripe has answered", () => {
    expect(paymentStand(null, true, true)).toBe("unsure");
    // Nor do words that say nothing was charged, or that it cannot be charged.
    expect(paymentStand(null, false, true)).toBe("unsure");
  });

  it("then says what Stripe answers: the bank, made, a way to pay still needed, or the form alone", () => {
    expect(paymentStand({ status: "processing" }, true, true)).toBe("working");
    expect(paymentStand({ status: "succeeded" }, true, true)).toBe("checking");
    expect(paymentStand({ status: "requires_capture" }, true, true)).toBe("checking");
    expect(paymentStand({ status: "requires_payment_method" }, true, true)).toBe("refused");
    expect(paymentStand({ status: "requires_payment_method", last_payment_error: refusal }, true, true)).toBe("refused");
    for (const status of ["requires_action", "requires_confirmation", "canceled"]) expect(paymentStand({ status }, true, true), status).toBe("form");
  });
});
