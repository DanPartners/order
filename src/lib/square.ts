import { resolveTheme, specOf } from "./theme";
import type { ThemeChoice } from "./theme";
import type { PublicOrder } from "./types";

/*
 * Square's Web Payments SDK, as much of it as this site uses (DAN-98,
 * DAN-243). Square asks for its script to come from its own address.
 */
export type SquareToken = { status: string; token?: string };
type Verification = {
  amount: string;
  currencyCode: "GBP";
  intent: "CHARGE";
  customerInitiated: boolean;
  sellerKeyedIn: boolean;
  billingContact: { givenName?: string; familyName?: string; phone?: string; countryCode: "GB" };
};
export type SquareCard = { attach: (target: HTMLElement) => Promise<void>; addEventListener?: (event: "cardBrandChanged", heard: () => void) => void; tokenize: (details: Verification) => Promise<SquareToken>; destroy: () => Promise<unknown> };
export type SquareWallet = { tokenize: () => Promise<SquareToken>; destroy: () => Promise<unknown> };
type GooglePay = SquareWallet & { attach: (target: HTMLElement, options: { buttonColor: "black"; buttonSizeMode: "fill"; buttonType: "short" }) => Promise<void> };
type SquareRequest = { countryCode: "GB"; currencyCode: "GBP"; total: { amount: string; label: string } };
export type SquarePayments = {
  card: (options: { style: Record<string, Record<string, string>> }) => Promise<SquareCard>;
  paymentRequest: (request: SquareRequest) => unknown;
  applePay: (request: unknown) => Promise<SquareWallet>;
  googlePay: (request: unknown) => Promise<GooglePay>;
};
type SquareSdk = { payments: (applicationId: string, locationId: string) => SquarePayments };

declare global {
  interface Window {
    Square?: SquareSdk;
  }
}

let loading: Promise<SquareSdk> | null = null;

/** Square's script, loaded once per visit, and tried again if it could not be. */
export function loadSquare(environment: string | null | undefined): Promise<SquareSdk> {
  if (window.Square) return Promise.resolve(window.Square);
  loading ??= new Promise<SquareSdk>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = environment === "production" ? "https://web.squarecdn.com/v1/square.js" : "https://sandbox.web.squarecdn.com/v1/square.js";
    const failed = () => {
      loading = null;
      script.remove();
      reject(new Error("Square's script did not load."));
    };
    script.onload = () => (window.Square ? resolve(window.Square) : failed());
    script.onerror = failed;
    document.head.appendChild(script);
  });
  return loading;
}

/** "12.50": pounds, as Square's form wants them. */
export function poundsText(pence: number): string {
  return (pence / 100).toFixed(2);
}

/**
 * What the customer's bank is told when it checks them (Strong Customer
 * Authentication). Square needs it with the card, or a UK bank may refuse.
 */
export function verificationFor(order: Pick<PublicOrder, "totalPence" | "customerName" | "phone">): Verification {
  const [givenName, ...rest] = order.customerName.trim().split(/\s+/).filter(Boolean);
  const familyName = rest.join(" ");
  const phone = order.phone.trim();
  return {
    amount: poundsText(order.totalPence),
    currencyCode: "GBP",
    intent: "CHARGE",
    customerInitiated: true,
    sellerKeyedIn: false,
    billingContact: { ...(givenName ? { givenName } : {}), ...(familyName ? { familyName } : {}), ...(phone ? { phone } : {}), countryCode: "GB" },
  };
}

/** Square's card form in the shop's colours, with the corners of the site's own text boxes. */
export function squareCardStyle(choice: ThemeChoice): Record<string, Record<string, string>> {
  const { page } = resolveTheme(specOf(choice));
  return {
    input: { backgroundColor: page["paper-raised"], color: page.ink, fontSize: "16px" },
    "input::placeholder": { color: page["ink-soft"] },
    "input.is-error": { color: page["accent-ink"] },
    ".input-container": { borderColor: page["ink-soft"], borderRadius: "10px" },
    ".input-container.is-focus": { borderColor: page.accent },
    ".input-container.is-error": { borderColor: page["accent-ink"] },
    ".message-text": { color: page["ink-soft"] },
    ".message-icon": { color: page["ink-soft"] },
    ".message-text.is-error": { color: page["accent-ink"] },
    ".message-icon.is-error": { color: page["accent-ink"] },
  };
}

/**
 * What to do when the cloud did not say an order is paid (DAN-243):
 * - `again`: the card was not charged, and the customer may try again.
 * - `wait`: it may have been charged. The customer must not pay again; the
 *   cloud is finding out from Square, and the order says how it went.
 * - `off`: the shop takes no card just now.
 */
export function afterRefusal(code: string): "again" | "wait" | "off" {
  if (code === "card_declined" || code === "payment_failed" || code === "rate_limited") return "again";
  if (code === "card_unavailable" || code === "payment_unavailable") return "off";
  return "wait";
}
