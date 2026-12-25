import { formatDateTime, formatTime, primaryName } from "./format";
import type { CopyKey } from "./i18n";
import type { PublicOrder } from "./types";

/*
 * What a customer is told about money once it has been paid (DAN-273): what
 * goes back for a cancelled order, and what the shop changed since. Every
 * sentence is chosen here, by the way the order was paid. The cloud does the
 * sums: `paidPence` is what the shop holds, `giveBack` what goes back.
 */

/**
 * An order made before this reads as it did (25 December 2026, 00:00 in
 * London): the cloud now says what goes back for orders cancelled long ago
 * too, and that money went back at the time.
 */
export const GIVE_BACK_SINCE = Date.parse("2026-12-25T00:00:00Z");

/** One sentence about money going back. `pence`: what stands where it says {sum}, null where it names none. */
export type MoneyLine = { kind: "refund" | "transfer" | "counter"; key: CopyKey; pence: number | null };

/** How far a refund to what was paid with has got: asked, still on its way, made. */
type Stage = "asked" | "pending" | "refunded";
const TO_CARD: Record<Stage, CopyKey> = { asked: "refundingSumCard", pending: "refundHeldSumCard", refunded: "refundedSumCard" };
const TO_ONLINE: Record<Stage, CopyKey> = { asked: "refundingSum", pending: "refundHeldSum", refunded: "refundedSum" };

function stageOf(refund: string | null | undefined): Stage {
  return refund === "refunded" || refund === "pending" ? refund : "asked";
}

/** As the page said it before the cloud said what goes back: an online payment's refund alone, in full. */
function asBefore(order: PublicOrder): MoneyLine[] {
  if (order.payment.method !== "card") return [];
  const key: CopyKey = order.refund === "refunded" ? "refundRefunded" : order.refund === "failed" ? "refundFailed" : order.refund === "pending" ? "refundHeld" : "refundPending";
  return [{ kind: "refund", key, pence: null }];
}

/** The sentences under a cancelled or turned-down order that was paid. None for any other order. */
export function moneyBack(order: PublicOrder): MoneyLine[] {
  if (order.status !== "cancelled" || order.payment.status !== "paid") return [];
  if (Date.parse(order.createdAt) < GIVE_BACK_SINCE) return asBefore(order);
  const back = order.giveBack;
  // The cloud sends none once nothing is left, and then holds nothing either: no money is on its way. With money
  // still held it is a demo's pretend card, or a cloud that does not say.
  if (!back) return order.paidPence === 0 ? [] : asBefore(order);
  const lines: MoneyLine[] = [];
  if (back.paymentPence > 0) {
    if (order.payment.method === "bank_transfer") lines.push({ kind: "transfer", key: "giveBackTransfer", pence: back.paymentPence });
    else if (order.refund === "failed") lines.push({ kind: "refund", key: "refundFailed", pence: null });
    else {
      // One from before the way was kept was paid by card.
      const keys = (order.payment.onlineWay ?? "card") === "card" ? TO_CARD : TO_ONLINE;
      lines.push({ kind: "refund", key: keys[stageOf(order.refund)], pence: back.paymentPence });
    }
  }
  if (back.counterPence > 0) lines.push({ kind: "counter", key: "giveBackCounter", pence: back.counterPence });
  return lines;
}

export type ToldChange = NonNullable<PublicOrder["changes"]>[number];

export type ShopChanges = {
  changes: ToldChange[];
  paidPence: number;
  totalPence: number;
  /** The line about the sum, while the total and what was paid differ. Gone once the shop has pressed Settled. */
  due: { key: "changeDueBack" | "changeToPay"; pence: number } | null;
};

/** What the shop changed since the order was paid. Null when there is nothing to tell, and once it is called off. */
export function shopChanges(order: PublicOrder): ShopChanges | null {
  const { changes, paidPence, totalPence, status, payment } = order;
  if (payment.status !== "paid" || status === "cancelled" || status === "rejected" || status === "expired") return null;
  if (!changes?.length || paidPence == null) return null;
  const difference = totalPence - paidPence;
  return {
    changes,
    paidPence,
    totalPence,
    due: difference === 0 ? null : { key: difference < 0 ? "changeDueBack" : "changeToPay", pence: Math.abs(difference) },
  };
}

/** Puts the values where a sentence names them, once each: what was typed is never read as a name itself. */
export function fill(sentence: string, values: Record<string, string>): string {
  return sentence.replace(/\{(\w+)\}/g, (mark, name: string) => values[name] ?? mark);
}

/** The page's own words for the details a shop can change. */
const FIELDS: Record<string, CopyKey> = {
  customerName: "name",
  phone: "phone",
  address: "deliveryAddress",
  notes: "notes",
  table: "table",
  addons: "changeBillAddons",
};

/** One change, a line for each thing: the items, then the details. */
export function changeWords(change: ToldChange, locale: string, t: (key: CopyKey) => string): string[] {
  const items = change.lines.map((line) => {
    const named = primaryName(line.nameEn, line.nameZh, locale);
    const name = !line.detail ? named : locale === "zh-Hant" ? `${named}（${line.detail}）` : `${named} (${line.detail})`;
    if (line.beforeQty === 0) return fill(t("changeAdded"), { qty: String(line.afterQty), name });
    if (line.afterQty === 0) return fill(t("changeRemoved"), { qty: String(line.beforeQty), name });
    return fill(t("changeQty"), { name, before: String(line.beforeQty), after: String(line.afterQty) });
  });
  const details = change.changes.flatMap(({ field, before, after }) => {
    if (!Object.hasOwn(FIELDS, field)) return [];
    const template = !before ? "changeFieldAdded" : !after ? "changeFieldRemoved" : "changeFieldChanged";
    return [fill(t(template), { label: t(FIELDS[field]), before, after })];
  });
  return [...items, ...details];
}

const londonDay = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", dateStyle: "short" });

/** The time of a change as the page writes times, with its date when that was not today in London. */
export function changedWhen(at: string, locale: string, now: number): string {
  return londonDay.format(Date.parse(at)) === londonDay.format(now) ? formatTime(at, locale) : formatDateTime(at, locale);
}
