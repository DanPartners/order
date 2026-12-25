import type { Stripe } from "@stripe/stripe-js";

/**
 * One Stripe for a key and account, made once and kept (DAN-262): Stripe asks
 * for that, and each new one adds its own hidden frames to the page. One whose
 * script did not load is dropped, so that the next call asks for it again.
 * Stripe's script is imported as it is first needed (DAN-110).
 */
const made = new Map<string, Promise<Stripe | null>>();

export function stripeFor(publishableKey: string, stripeAccount?: string | null): Promise<Stripe | null> {
  const name = `${publishableKey} ${stripeAccount ?? ""}`;
  const kept = made.get(name);
  if (kept) return kept;
  const one = import("@stripe/stripe-js").then(({ loadStripe }) => loadStripe(publishableKey, stripeAccount ? { stripeAccount } : undefined));
  made.set(name, one);
  const drop = () => void made.delete(name);
  one.then((stripe) => (stripe ? undefined : drop()), drop);
  return one;
}
