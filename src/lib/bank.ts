/**
 * The bank transfer card (RK, 17 Dec 2026, DAN-163): what each row copies.
 * A banking app's sort code field takes six digits, and its amount field a
 * number, so the sort code loses its dashes and the amount its £. The rest
 * copies exactly as shown.
 */

export type BankField = "name" | "sortCode" | "account" | "amount" | "reference";

export type BankDetails = { accountName: string; sortCode: string; accountNumber: string; reference: string; amountPence: number };

export function bankCopyText(field: BankField, details: BankDetails): string {
  switch (field) {
    case "name":
      return details.accountName;
    case "sortCode":
      return details.sortCode.replace(/\D/g, "");
    case "account":
      return details.accountNumber;
    case "amount":
      return (details.amountPence / 100).toFixed(2);
    case "reference":
      return details.reference;
  }
}

/**
 * Whether the shop changed its account after this order was sent (DAN-211, text 46), so that the customer may have read
 * another. Not for one sent after the change, nor where the cloud does not say when.
 */
export function bankChanged(order: { createdAt: string; bankTransfer?: { changedAt?: string | null } | null }): boolean {
  const at = order.bankTransfer?.changedAt;
  return Boolean(at) && Date.parse(at!) > Date.parse(order.createdAt);
}

/**
 * Puts the text on the clipboard. False when the browser has no clipboard
 * or refuses (an older browser, a page not in focus): the card then selects
 * the value for the customer to copy themselves.
 */
export async function copyToClipboard(text: string, clipboard: Pick<Clipboard, "writeText"> | undefined): Promise<boolean> {
  if (!clipboard) return false;
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
