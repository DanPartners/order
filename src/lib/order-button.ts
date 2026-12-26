import type { CopyKey } from "./i18n";
import type { Way } from "./ordering";
import type { PayWith } from "./types";

/**
 * The words on the button that places an order (DAN-286): that pressing it
 * means paying, how much, and how. "Place order" alone is for an order with
 * nothing to pay, and every longer one but the card's begins with it, so a
 * sentence can name the button by those two words. `payFirst`: the shop starts
 * the order once it is paid (`paidBeforeStart`), which is every order but a
 * table's where the owner has tables pay at the end.
 */
export function orderButton({ payWith, way, free, payFirst }: { payWith: PayWith | null; way: Way | null; free: boolean; payFirst: boolean }): CopyKey {
  if (free || payWith === null) return "send";
  if (payWith === "card") return "payNowSum";
  if (payWith === "bank_transfer") return "sendPayBank";
  if (way === "delivery") return "sendPayCash";
  return payFirst ? "sendPayCounter" : "sendPayLeaving";
}

/** Words with their sum in them, or without it while it is not known: "Pay £7.00 now", "Pay now". */
export function withSum(words: string, sum: string | null): string {
  return words.replace("{amount}", sum ?? "").replace(/ {2,}/g, " ").trim();
}
