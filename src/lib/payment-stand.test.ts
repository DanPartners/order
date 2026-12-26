import { describe, expect, it } from "vitest";
import { bankWord, doubted, paymentStand } from "./payment-stand";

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

// The shop's own word on the bank, `paymentAtBank`: true, false only where Stripe was asked for that answer, null not known.
describe("what stands on an order's page once the shop has said whether the bank has the payment (DAN-262)", () => {
  const open = { status: "requires_payment_method" };
  const refused = { status: "requires_payment_method", last_payment_error: refusal };

  it("is no form while the shop says the bank has it, whatever Stripe told the page", () => {
    for (const intent of [null, open, refused]) {
      expect(paymentStand(intent, true, false, true), intent?.status).toBe("working");
      expect(paymentStand(intent, false, false, true), intent?.status).toBe("working");
    }
    expect(paymentStand(null, true, true, true)).toBe("working");
  });

  it("is checked, not the bank's, once Stripe has told the page it is paid", () => {
    expect(paymentStand({ status: "succeeded" }, true, false, true)).toBe("checking");
    expect(paymentStand({ status: "succeeded" }, false, false, false)).toBe("checking");
  });

  it("keeps what the page's own question said of the bank while the page can still ask", () => {
    expect(paymentStand({ status: "processing" }, true, false, false)).toBe("working");
  });

  it("goes by the shop's no once the page can ask no more", () => {
    expect(paymentStand({ status: "processing" }, false, false, false)).toBe("no_card");
    expect(paymentStand(null, false, true, false)).toBe("no_card");
  });

  it("goes by the shop's no after a fault that Stripe has not answered: a way to pay is still needed", () => {
    expect(paymentStand(null, true, true, false)).toBe("refused");
  });

  it("changes nothing with a no where nothing was claimed", () => {
    expect(paymentStand(null, true, false, false)).toBe("form");
    expect(paymentStand(open, true, false, false)).toBe("form");
    expect(paymentStand(refused, true, false, false)).toBe("refused");
    expect(paymentStand(null, false, false, false)).toBe("no_card");
  });
});

describe("the shop's word on the bank as the page keeps it (DAN-262)", () => {
  it("is not wiped by an answer that says nothing", () => {
    for (const said of [true, false, null]) {
      expect(bankWord(said, null), String(said)).toBe(said);
      expect(bankWord(said, undefined), String(said)).toBe(said);
    }
    expect(bankWord(false, true)).toBe(true);
    expect(bankWord(true, false)).toBe(false);
    expect(bankWord(null, false)).toBe(false);
  });

  it("loses a no, and only a no, once the money may have moved since", () => {
    expect(doubted(false)).toBe(null);
    expect(doubted(true)).toBe(true);
    expect(doubted(null)).toBe(null);
  });
});
