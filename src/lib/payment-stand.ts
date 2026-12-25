/** What Stripe says of an order's payment, as far as the order's page reads it. */
export type Intent = { status: string; last_payment_error?: unknown };

/**
 * What stands on an order's own page where the money is asked for (DAN-262):
 * `form`, Stripe's form; `refused`, the form under the words for a payment that
 * did not go through; `working`, no form while the bank is still on it;
 * `checking`, no form for a payment that is made and not yet known to the shop;
 * `no_card`, no form at a shop that cannot take a card just now.
 */
export type PaymentStand = "form" | "refused" | "working" | "checking" | "no_card";

/**
 * `intent`: the payment as Stripe answered, or null where it did not. `canPay`:
 * the shop can take a card. Money Stripe has said is with the bank, or taken,
 * comes first: nothing then says that nothing was charged.
 */
export function paymentStand(intent: Intent | null, canPay: boolean): PaymentStand {
  if (intent?.status === "processing") return "working";
  if (intent?.status === "succeeded" || intent?.status === "requires_capture") return "checking";
  if (!canPay) return "no_card";
  if (intent?.status === "requires_payment_method" && intent.last_payment_error) return "refused";
  return "form";
}
