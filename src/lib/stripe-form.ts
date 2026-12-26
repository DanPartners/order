import { loadStripe, type Stripe, type StripeElements, type StripeExpressCheckoutElement, type StripePaymentElement } from "@stripe/stripe-js";
import { stripeAppearance } from "./apply-theme";
import type { Locale } from "./storage";
import type { ThemeChoice } from "./theme";

/**
 * Stripe's own parts, made in one place for both pages that show them: the
 * checkout, before there is an order (DAN-242), and an order's own page, for a
 * payment left for later. Importing this loads Stripe.js, so only a shop whose
 * cards go through Stripe imports it, and only when it is needed (DAN-110).
 */
export type StripeForm = {
  stripe: Stripe;
  /** What `payment` is part of: Stripe checks all of it before a payment. */
  elements: StripeElements;
  payment: StripePaymentElement;
  /** What the wallet's buttons are part of. Their own, so that a card form left empty never holds up Apple Pay or Google Pay. */
  wallets: StripeElements;
  express: StripeExpressCheckoutElement;
};

export const stripeLocale = (locale: Locale) => (locale === "zh-Hant" ? ("zh-HK" as const) : ("en-GB" as const));

/** The phone's own wallet, Apple Pay or Google Pay (DAN-101). Stripe's other ways to pay, Link too, are in its form under it. */
export const walletButtons = (elements: StripeElements) =>
  elements.create("expressCheckout", {
    paymentMethods: { applePay: "auto", googlePay: "auto", link: "never", paypal: "never", amazonPay: "never", klarna: "never" },
    // With the word "Buy": the button places the order and pays for it, and has to say so (DAN-286).
    buttonType: { applePay: "buy", googlePay: "buy" },
    buttonTheme: { applePay: "black", googlePay: "black" },
    buttonHeight: 52,
    // Every button there is, one to a row. Stripe takes "never" only with no limit on the rows, and with one draws no button at all.
    layout: { maxColumns: 1, maxRows: 0, overflow: "never" },
  });

/** Every other way to pay the shop has on in Stripe, as Stripe draws them. A wallet is offered once, above it. */
export const paymentMethods = (elements: StripeElements) => elements.create("payment", { layout: "tabs", wallets: { applePay: "never", googlePay: "never" } });

/**
 * Stripe's form for an amount, before there is an order to pay for (DAN-242).
 * Made this way it asks Stripe at once which ways to pay the shop's account
 * accepts, so they are known before the page that shows them is opened.
 * Null where Stripe.js cannot run.
 */
export async function openStripeForm({ publishableKey, stripeAccount, amountPence, theme, locale }: { publishableKey: string; stripeAccount?: string | null; amountPence: number; theme: ThemeChoice; locale: Locale }): Promise<StripeForm | null> {
  const stripe = await loadStripe(publishableKey, stripeAccount ? { stripeAccount } : undefined);
  if (!stripe) return null;
  const options = { mode: "payment" as const, amount: amountPence, currency: "gbp", appearance: stripeAppearance(theme), locale: stripeLocale(locale) };
  const [elements, wallets] = [stripe.elements(options), stripe.elements(options)];
  return { stripe, elements, payment: paymentMethods(elements), wallets, express: walletButtons(wallets) };
}

/** Takes Stripe's parts away for good. Taken off the page already, Stripe may have destroyed one, and says so by throwing: nothing is left to do then (DAN-145). */
export function closeParts(...parts: { destroy: () => void }[]) {
  for (const part of parts) {
    try {
      part.destroy();
    } catch {
      // Already destroyed.
    }
  }
}
