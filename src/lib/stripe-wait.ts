/** A form of Stripe's that has not come after this long has failed, and the page says so (DAN-262). */
export const FORM_WAIT_MS = 15_000;

/**
 * Asks again for a script of Stripe's that never answered. Its loader keeps
 * one request at a time and waits on its tag for as long as that hangs, and the
 * browser gives a second tag of the same address the same waiting request. So
 * it is asked for under an address of its own, and the loader's tag is told how
 * that went.
 */
export function askForStripeScriptAgain() {
  if ((window as { Stripe?: unknown }).Stripe) return;
  const waited = document.querySelector<HTMLScriptElement>('script[src^="https://js.stripe.com/"]');
  if (!waited) return;
  const again = document.createElement("script");
  again.src = `${waited.src.split("?")[0]}?again=${Date.now()}`;
  again.onload = () => void waited.dispatchEvent(new Event("load"));
  again.onerror = () => void waited.dispatchEvent(new Event("error"));
  document.head.appendChild(again);
}
