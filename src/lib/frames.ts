/**
 * Which pages this site may show inside its own, and send a form to: part of
 * its content security policy (`src/proxy.ts`).
 *
 * Stripe keeps a bank's check inside its own frame, and Link, its fast
 * checkout, comes from an address of its own (DAN-242). Square's script opens the
 * bank's page itself, in a frame on this page with a form sent to it, and any
 * bank may be behind a card (DAN-243). The site does not know yet which shop
 * it is for when it sends the policy, so the policy allows any secure page,
 * and a shop that does not take cards on Square narrows it to Stripe's as
 * soon as it has loaded (`onlyStripeFrames`). What scripts may run is not
 * widened by any of this.
 */
export const STRIPE_FRAMES = "https://js.stripe.com https://*.js.stripe.com https://hooks.stripe.com https://link.com https://*.link.com";

let narrowed = false;

/** From now on, on this page: frames from Stripe alone, and forms to this site alone. A page's policy can only ever get narrower. */
export function onlyStripeFrames() {
  if (narrowed || typeof document === "undefined") return;
  narrowed = true;
  const meta = document.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = `frame-src ${STRIPE_FRAMES}; form-action 'self'`;
  document.head.appendChild(meta);
}
