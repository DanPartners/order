import type { CopyKey } from "./i18n";
import type { PayWay } from "./ordering";
import { placeRefusalKey } from "./promo";

/**
 * What a refused order says (DAN-263). Card payment out of reach says "Choose
 * another way to pay.", and where the counter is not among the ways on the
 * page there may be none that works: there the customer is told to try again or call.
 * Only for an order that was refused, so nothing was placed or charged: not
 * for a call made while a payment may be on its way.
 */
export function orderRefusalKey(code: string, payWays: readonly PayWay[], details?: Record<string, unknown>): CopyKey {
  const noCard = code === "card_unavailable" || code === "payment_unavailable";
  return noCard && !payWays.includes("at_shop") ? "errCardTryAgain" : placeRefusalKey(code, details);
}
