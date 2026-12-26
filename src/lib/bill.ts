import { formatDateTime, formatPence, gap, labelled, lawName, orderLabel, primaryName, signedPence } from "./format";
import type { CopyKey } from "./i18n";
import { promoRate } from "./promo";
import { sellerWords } from "./seller";
import type { KeptAllergens, OnlineWay, PricedLine, PublicOrder, Shop } from "./types";

/**
 * A customer's bill (RK, 30 Nov 2026, DAN-66), as the order page shows it,
 * as the saved image draws it and as the shop emails it. Two parts. The bill
 * itself, always: the shop, the order, what was ordered and what it comes to.
 * Still to pay at the counter, it says it is not paid yet; any other unpaid,
 * that it is not proof of payment (DAN-293). Payment details for an order paid
 * online through Dan, with the way it was paid (DAN-244), and since DAN-118 for one the shop marked Paid
 * at the shop, so paying at the counter reads as paying online does. A bank
 * transfer has no such part.
 *
 * It gives the allergens again (DAN-308), as the law asks where food is
 * ordered at a distance: under each item what the shop kept with the order,
 * and once under the total whom to ask.
 *
 * Saved, it is the copy a customer can keep (DAN-313), so it says what the
 * email that confirms an order says: how it is paid, who sells (DAN-312), and
 * that fresh food cannot be cancelled once the shop has accepted it. The way
 * back to the order's page is left out: a picture is easily passed on, and
 * whoever has that link sees the customer's details.
 */
export type BillRow = {
  label: string;
  notes: string[];
  amount: string;
  /** The allergens the shop kept with an item. `ask`: some are not given. Null where it kept none: it sells no food, or the order is not sent yet. */
  allergens?: { words: string; ask: boolean } | null;
};

export type BillModel = {
  shopName: string;
  /** The shop's address, town and phone: the lines it has. */
  shopLines: string[];
  title: string;
  /** "Order #0012", or just "Order" before the shop has numbered it. */
  order: string;
  when: string;
  /** How it is received: "Collection", "Delivering to ...", "Eat in · Table 7". */
  how: string;
  cancelled: string | null;
  rows: BillRow[];
  totalLabel: string;
  total: string;
  /** Whom to ask, where the shop has not given some allergens, or has none to declare for an item. */
  advice: string | null;
  /** Said only while the order is unpaid: how it is to be paid, where the shop or its driver takes the money. Null once it is paid. */
  notProof: string | null;
  /** Paid by bank transfer, which has no payment part. */
  paidBy: string | null;
  /** That fresh food cannot be cancelled once it is accepted, while the order stands. Null for a shop of goods, and a demo. */
  noCancelling: string | null;
  /** Who sells. Null until the owner has said, and for a demo. */
  seller: string | null;
  payment: { title: string; method: string; amountLabel: string; amount: string; refunded: string | null } | null;
};

/** Paid online through Dan, by card or another way. */
export function paidOnline(order: Pick<PublicOrder, "payment">): boolean {
  return order.payment.method === "card" && order.payment.status === "paid";
}

/** How the bill says an order was paid online, and refunded (DAN-244): only one paid by card says card. */
const PAID_ONLINE: Record<OnlineWay, { paid: CopyKey; refunded: CopyKey }> = {
  card: { paid: "billPaidCard", refunded: "billRefunded" },
  pay_by_bank: { paid: "billPaidBankApp", refunded: "billRefundedOnline" },
  link: { paid: "billPaidOnline", refunded: "billRefundedOnline" },
  other: { paid: "billPaidOnline", refunded: "billRefundedOnline" },
};

/** Paid at the counter, and marked Paid by the shop (DAN-118). */
export function paidAtShop(order: Pick<PublicOrder, "payment">): boolean {
  return order.payment.method === "at_shop" && order.payment.status === "paid";
}

/**
 * A bank transfer that ran out of time, or that the shop marked not received
 * (DAN-272): the order was not made, the customer may have paid all the same,
 * and a late Paid still makes it. An unpaid card order that ran out is over.
 */
export function transferNotMade(order: Pick<PublicOrder, "payment" | "status">): boolean {
  return (order.status === "expired" || order.status === "rejected") && order.payment.method === "bank_transfer";
}

export type BillNext = "wait" | "lapse" | "stamp" | "page";

const BILL_NEXT: Record<PublicOrder["status"], BillNext> = {
  awaiting_payment: "wait",
  new: "stamp",
  preparing: "stamp",
  ready: "stamp",
  completed: "page",
  cancelled: "page",
  rejected: "page",
  expired: "lapse",
};

/**
 * What the bill that waits for a payment does once it hears how the order
 * stands (DAN-276). The PAID stamp is only for an order paid and still on its
 * way. One the shop turned down or cancelled (`cancelled`), finished, or has
 * not received the transfer for (`rejected`) opens its own page, which says
 * so, with no stamp. One whose time to pay ran out stays on the bill.
 */
export function billNext(order: Pick<PublicOrder, "status">): BillNext {
  return BILL_NEXT[order.status];
}

/**
 * Still to pay at the counter (DAN-118): sent to pay in person and not yet
 * marked Paid, collected or eaten in. Not once it is over, but for a table's:
 * served, it is still to pay before the guests leave (DAN-239). A delivery to
 * pay in cash, from before cash on delivery was switched off, is not this.
 */
export function toPayAtCounter(order: Pick<PublicOrder, "payment" | "status" | "fulfilment">): boolean {
  const open = order.status === "new" || order.status === "preparing" || order.status === "ready" || (order.status === "completed" && order.fulfilment === "eat_in");
  return open && order.fulfilment !== "delivery" && order.payment.method === "at_shop" && order.payment.status === "due";
}

type Words = (key: CopyKey) => string;

/** What an unpaid order's bill says of paying. A table pays as its shop has it, so its bill names no place. */
function unpaidKey(order: PublicOrder): CopyKey {
  if (toPayAtCounter(order)) return order.fulfilment === "eat_in" ? "billNotPaid" : "billPayCounter";
  const open = order.status === "new" || order.status === "preparing" || order.status === "ready";
  return open && order.fulfilment === "delivery" && order.payment.method === "at_shop" ? "billPayDriver" : "billNotProof";
}

/** Called off, or never made: nothing is left of it to cancel. */
const isOff = (order: PublicOrder) => order.status === "cancelled" || order.status === "rejected" || order.status === "expired";

/**
 * What is said of an item's allergens, in the words of the bill Dan emails: those listed, then what is not given, by name.
 * An item with nothing at all filled in does not repeat its own.
 */
function allergensOnBill(line: Pick<PricedLine, "nameEn" | "nameZh" | "allergens">, locale: string, t: Words): BillRow["allergens"] {
  if (!line.allergens) return null;
  const { listed, notGivenFor } = line.allergens;
  const zh = locale === "zh-Hant";
  const said = listed.length > 0 ? [listed.map((each) => lawName(each, locale)).join(zh ? "、" : ", ")] : [];
  const itself = listed.length === 0 && notGivenFor.length === 1 && notGivenFor[0].nameEn === line.nameEn && notGivenFor[0].nameZh === line.nameZh;
  if (itself) said.push(t("keptNotGiven"));
  else if (notGivenFor.length > 0) {
    const names = notGivenFor.map((each) => primaryName(each.nameEn, each.nameZh, locale));
    said.push(t("keptNotGivenFor").replace("{names}", zh ? `「${names.join("」、「")}」` : names.join(", ")));
  }
  return { words: labelled(t("allergens"), said.length > 0 ? said.join(zh ? "。" : ". ") : t("keptNone"), locale), ask: notGivenFor.length > 0 };
}

/** Whom to ask about them, once for the whole order: a member of staff at a table, or the shop. Nothing where all are listed. */
function adviceOnBill(kept: KeptAllergens[], phone: string, atTable: boolean, locale: string, t: Words): string | null {
  const someNotGiven = kept.some((each) => each.notGivenFor.length > 0);
  const someNone = kept.some((each) => each.listed.length === 0 && each.notGivenFor.length === 0);
  if (!someNotGiven && !someNone) return null;
  const ask = someNotGiven ? t(atTable ? "askBeforeEatingTable" : "askBeforeEating") : t(atTable ? "askAboutTracesTable" : "askAboutTraces");
  // The number stays whole.
  return `${ask.replace("{phone}", phone.trim().replaceAll(" ", "\u00a0"))}${someNotGiven && someNone ? `${gap(locale)}${t("askTracesToo")}` : ""}`;
}

/**
 * What a bill lists, as the shop worked it out: each item, then the shop's charges and discounts, the promo code and the
 * delivery fee, so the rows add up to the total. The same on the bill as above the button that places the order (DAN-286).
 */
export function billRows(billed: Pick<PublicOrder, "lines" | "addons" | "promo" | "deliveryFeePence">, locale: string, t: Words): BillRow[] {
  const name = (en: string, zh: string) => primaryName(en, zh, locale);
  const rows: BillRow[] = billed.lines.map((line) => ({
    label: `${line.qty}\u00a0×\u00a0${name(line.nameEn, line.nameZh)}`,
    notes: [
      ...(line.options ?? []).map((option) => name(option.nameEn, option.nameZh)),
      ...(line.addons ?? []).map((addon) => `+ ${name(addon.nameEn, addon.nameZh)} ${signedPence(addon.amountPence)}`),
    ],
    // An older cloud does not say what the line comes to: the items alone.
    amount: formatPence(line.totalPence ?? line.unitPricePence * line.qty),
    allergens: allergensOnBill(line, locale, t),
  }));
  for (const addon of billed.addons ?? []) rows.push({ label: name(addon.nameEn, addon.nameZh), notes: [], amount: signedPence(addon.amountPence) });
  // The promo code, after the shop's charges and discounts, off the food only (DAN-67).
  if (billed.promo) rows.push({ label: `${t("promoLine").replace("{code}", billed.promo.code)} ${promoRate(billed.promo)}`.trim(), notes: [], amount: signedPence(billed.promo.amountPence) });
  if (billed.deliveryFeePence) rows.push({ label: t("deliveryFee"), notes: [], amount: formatPence(billed.deliveryFeePence) });
  return rows;
}

/** `food`: the shop sells food (`useSellsFood`). */
export function billModel(shop: Pick<Shop, "name" | "nameZh" | "address" | "city" | "phone" | "seller" | "demo">, order: PublicOrder, locale: string, t: Words, food = false): BillModel {
  const name = (en: string, zh: string) => primaryName(en, zh, locale);
  const how =
    order.fulfilment === "delivery"
      ? `${t("deliveringTo")} ${order.address ?? ""}`.trim()
      : order.fulfilment === "eat_in"
        ? `${t("eatInAt")} ${order.table ?? ""}`.trim()
        : t("wayCollection");
  // One from before the way was kept was paid by card.
  const online = PAID_ONLINE[order.payment.onlineWay ?? "card"] ?? PAID_ONLINE.other;
  return {
    shopName: name(shop.name, shop.nameZh),
    shopLines: [shop.address, shop.city, shop.phone].filter((line) => line.trim() !== ""),
    title: t("billTitle"),
    order: order.number != null ? `${t("billOrder")} ${orderLabel(order.number)}` : t("billOrder"),
    when: formatDateTime(order.createdAt, locale),
    how,
    cancelled: order.status === "cancelled" ? t("billCancelled") : null,
    rows: billRows(order, locale, t),
    totalLabel: t("total"),
    total: formatPence(order.totalPence),
    advice: adviceOnBill(order.lines.flatMap((line) => line.allergens ?? []), shop.phone, order.fulfilment === "eat_in", locale, t),
    // Only while unpaid: once paid, the slip does not say it is not proof of payment (DAN-293).
    notProof: order.payment.status === "paid" ? null : t(unpaidKey(order)),
    paidBy: order.payment.method === "bank_transfer" && order.payment.status === "paid" ? t("billPaidTransfer") : null,
    noCancelling: food && !shop.demo && !isOff(order) ? t("freshFood") : null,
    seller: shop.seller ? sellerWords(shop.seller, shop, locale, t) : null,
    payment: order.payment.free && !((order.paidPence ?? 0) > 0)
      ? // A code took it to £0 (DAN-67): nothing was paid, and the bill says it was free. Money held for one since is
        // money the shop took by hand (DAN-273), so it reads as paid at the shop.
        { title: t("billPayment"), method: t("freeOrder"), amountLabel: t("billAmountPaid"), amount: formatPence(0), refunded: null }
      : paidOnline(order) || paidAtShop(order)
        ? {
            title: t("billPayment"),
            method: t(paidOnline(order) ? online.paid : "billPaidAtShop"),
            amountLabel: t("billAmountPaid"),
            amount: formatPence(order.paidPence ?? order.totalPence),
            refunded: order.refund === "refunded" ? t(online.refunded) : null,
          }
        : null,
  };
}

/**
 * What the bill's head says of the order's number once the order is placed (DAN-211, text 78): the number, that it is
 * "awaited" because the payment is (a card order before the stamp PAID, a bank transfer), or null, nothing: paid or
 * free, with no number to hand. `stamped`: the bill has its stamp PAID, whatever the order said when it was placed.
 */
export function numberOnBill(order: Pick<PublicOrder, "number" | "status" | "payment">, stamped: boolean): number | "awaited" | null {
  if (order.number != null) return order.number;
  return order.status === "awaiting_payment" && order.payment.status !== "paid" && !order.payment.free && !stamped ? "awaited" : null;
}

/** The saved image's name: "golden-dragon-bill-0012.png", numbered as the bill is. Plain letters only, so every phone takes it. */
export function billFileName(shopName: string, number: number | null): string {
  const slug = shopName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `${slug || "shop"}-bill${number != null ? `-${String(number).padStart(4, "0")}` : ""}.png`;
}
