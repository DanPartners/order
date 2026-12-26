/** What Stripe says of an order's payment, as far as the order's page reads it. */
export type Intent = { status: string; last_payment_error?: unknown };

/**
 * What stands on an order's own page where the money is asked for (DAN-262):
 * `form`, Stripe's form; `refused`, the form under the words for a payment that
 * did not go through; `working`, no form while the bank is still on it;
 * `checking`, no form for a payment that is made and not yet known to the shop;
 * `unsure`, no form after a fault of the line, until Stripe has answered;
 * `no_card`, no form at a shop that cannot take a card just now.
 */
export type PaymentStand = "form" | "refused" | "working" | "checking" | "unsure" | "no_card";

/**
 * `intent`: the payment as Stripe answered, or null where it did not. `canPay`:
 * the shop can take a card. Money Stripe has said is with the bank, or taken,
 * comes first: nothing then says that nothing was charged. `faulted`: a try made
 * on this page met a fault that is not the card's or the form's, so it may have
 * taken the money. Until Stripe answers nothing is offered; where it then says
 * the payment still needs a way to pay, nothing came of that try.
 *
 * `bank`: the shop's own word (`paymentAtBank`), as `bankWord` and `doubted`
 * keep it. True: no form, whatever the page heard. False: the bank does not
 * have it, which counts only where the page has no answer of its own: it cannot
 * ask any more, or a fault is not answered.
 */
export function paymentStand(intent: Intent | null, canPay: boolean, faulted = false, bank: boolean | null = null): PaymentStand {
  if (intent?.status === "succeeded" || intent?.status === "requires_capture") return "checking";
  if (bank === true) return "working";
  // What Stripe said with the key the page had is of the past once there is no key.
  if (intent?.status === "processing" && (canPay || bank !== false)) return "working";
  if (faulted && !intent) {
    if (bank !== false) return "unsure";
    return canPay ? "refused" : "no_card";
  }
  if (!canPay) return "no_card";
  if (intent?.status === "requires_payment_method" && (intent.last_payment_error || faulted)) return "refused";
  return "form";
}

/** The shop's word on the bank, with what it has just said: nothing said wipes nothing (DAN-262). */
export const bankWord = (was: boolean | null, heard: boolean | null | undefined): boolean | null => heard ?? was;

/** A try to pay, a fault, or Stripe saying the bank has it: a "no" heard before then says nothing any more (DAN-262). */
export const doubted = (was: boolean | null): boolean | null => (was === false ? null : was);

