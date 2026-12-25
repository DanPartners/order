import type { CopyKey } from "./i18n";
import type { PublicOrder } from "./types";

/**
 * An order that was sent and never heard back about, once the shop has been
 * asked about it (DAN-211, text 76). `found`: its answer, null where no such
 * order is there.
 */
export type Found = { token: string; order: PublicOrder } | null;

/** A card order not yet paid is not with the shop: nothing was taken for it, and it lapses by itself. */
const withShop = (order: PublicOrder) => !(order.status === "awaiting_payment" && !order.bankTransfer);

/**
 * `nothing`: the shop does not have it, and a press sends the bill as it now
 * stands. `open`: its page. `ask`: the customer says whether the changed bill
 * goes too. `changed`: the bill has something else on it now. A table's order
 * opens either way, as it did before (DAN-257).
 */
export function whatNow(found: Found, changed: boolean): "nothing" | "open" | "ask" {
  if (!found || !withShop(found.order)) return "nothing";
  return changed && found.order.fulfilment !== "eat_in" ? "ask" : "open";
}

/** What says the shop has the first order: a guest at a table is not sent to the telephone. */
export const alreadyKey = (order: PublicOrder): CopyKey => (order.fulfilment === "eat_in" ? "sentAlreadyTable" : "sentAlready");
