import { describe, expect, it } from "vitest";
import { paymentStand } from "./payment-stand";

const refusal = { type: "card_error", message: "Your card was declined." };

describe("what stands on an order's page where the money is asked for (DAN-262)", () => {
  it("is no form while the bank is still working", () => {
    expect(paymentStand({ status: "processing" })).toBe("working");
    // Even with an earlier try's refusal still on the payment.
    expect(paymentStand({ status: "processing", last_payment_error: refusal })).toBe("working");
  });

  it("is no form once it is paid", () => {
    expect(paymentStand({ status: "succeeded" })).toBe("checking");
    expect(paymentStand({ status: "requires_capture" })).toBe("checking");
  });

  it("is the form under the words for a refused payment", () => {
    expect(paymentStand({ status: "requires_payment_method", last_payment_error: refusal })).toBe("refused");
  });

  it("is the form alone where nobody has tried yet, or there is more to do", () => {
    expect(paymentStand({ status: "requires_payment_method" })).toBe("form");
    expect(paymentStand({ status: "requires_payment_method", last_payment_error: null })).toBe("form");
    for (const status of ["requires_action", "requires_confirmation", "a_status_of_next_year"]) {
      expect(paymentStand({ status, last_payment_error: refusal }), status).toBe("form");
    }
  });

  it("is what the page showed before for a payment that was cancelled", () => {
    expect(paymentStand({ status: "canceled", last_payment_error: refusal })).toBe("form");
  });

  it("is the form, as before, where Stripe did not answer", () => {
    expect(paymentStand(null)).toBe("form");
  });
});
