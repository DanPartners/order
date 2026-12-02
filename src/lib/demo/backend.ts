import { ApiError } from "../api-error";
import { ALLERGENS_GROUP } from "../constraints";
import type { Menu, MenuItem, OrderLineInput, PlaceOrderInput, PricedLine, PublicOrder, Quote } from "../types";

/**
 * A demo shop's stand-in for the shop's customer API (DAN-100), one for each
 * demo shop with its own menu and storage (DAN-104). It answers the same
 * questions in the same shapes (`quote`, `placeOrder`, `order`) from this
 * browser's own storage: nothing is sent anywhere, no card is charged and no
 * order reaches a shop.
 *
 * A demo order moves on by itself, worked out from when it reached the shop
 * rather than from timers, so a reload, another tab or a phone left in a
 * pocket all see the same stage:
 *
 * - card: waiting for the demo payment, then paid;
 * - received, for a few seconds;
 * - being prepared, with an estimated wait counting down;
 * - ready, which it stays (collecting it is the shop's to mark).
 *
 * Demo time runs fast: the estimate says 8 minutes, and 8 minutes pass in 40
 * seconds. `clockFor` gives the order page that faster clock.
 */

/** How much faster than real time the demo's wait passes. */
export const DEMO_SPEED = 12;
/** How long an order waits as received before it is being prepared, in real milliseconds. */
export const RECEIVED_MS = 3_500;
/** The wait the demo promises once preparing starts, in demo minutes. */
export const WAIT_MINUTES = 8;
/** Real milliseconds from reaching the shop to ready. */
export const READY_MS = RECEIVED_MS + (WAIT_MINUTES * 60_000) / DEMO_SPEED;
/** An unpaid card order lapses after this, as a real one does. */
const PAY_WITHIN_MS = 30 * 60_000;
/** Orders ahead of a new one while it is received. */
const AHEAD = 2;

export type DemoOrder = {
  token: string;
  number: number | null;
  /** Real milliseconds. */
  placedAt: number;
  paidAt: number | null;
  /** When the shop had it: on placing, or for a card once paid. Skipping ahead moves it earlier. */
  startAt: number | null;
  payWith: "card" | "at_shop";
  customerName: string;
  notes: string;
  lines: PricedLine[];
  totalPence: number;
};

type State = { orders: Record<string, DemoOrder>; lastNumber: number };

export type DemoStore = { read(): string | null; write(value: string | null): void };

const empty = (): State => ({ orders: {}, lastNumber: 0 });

/** A demo order's code: 32 hex characters, like a real one, so the order page takes it. */
function newToken(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export class DemoBackend {
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly menu: Menu,
    private readonly store: DemoStore,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private load(): State {
    try {
      const raw = this.store.read();
      if (!raw) return empty();
      const value = JSON.parse(raw) as Partial<State>;
      return { orders: value.orders && typeof value.orders === "object" ? value.orders : {}, lastNumber: Number(value.lastNumber) || 0 };
    } catch {
      return empty();
    }
  }

  private save(state: State) {
    try {
      this.store.write(JSON.stringify(state));
    } catch {
      // Storage full or missing: the demo still answers for this visit.
    }
    this.tell();
  }

  /** Something changed (a payment, a skip, another tab): followers look again. */
  tell() {
    for (const listener of this.listeners) listener();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Each line priced as the shop would: the item, with the choices named (or the first of each "choose one"). */
  private price(lines: OrderLineInput[]): Quote {
    if (!Array.isArray(lines) || lines.length === 0) throw new ApiError("empty_order", "The order is empty.");
    const priced = lines.map((line): PricedLine => {
      const item = this.menu.items.find((entry) => entry.number === line.number);
      if (!item) throw new ApiError("unknown_item", "That item is not on the menu.");
      if (item.soldOut) throw new ApiError("sold_out", "That item has sold out.");
      const qty = Math.trunc(line.qty);
      if (!(qty >= 1 && qty <= 20)) throw new ApiError("error", "That quantity is not allowed.");
      const choices = chosen(item, line.options ?? []);
      if (!choices) throw new ApiError("bad_options", "Those choices do not fit the item.");
      if ((line.addons ?? []).length > 0) throw new ApiError("bad_addon", "That extra is not offered.");
      const unit = item.pricePence + choices.reduce((sum, choice) => sum + choice.pricePence, 0);
      return {
        number: item.number,
        nameEn: item.nameEn,
        nameZh: item.nameZh,
        qty,
        unitPricePence: unit,
        totalPence: unit * qty,
        options: choices.map((choice) => ({ choiceId: choice.id, nameEn: choice.nameEn, nameZh: choice.nameZh, pricePence: choice.pricePence })),
        addons: [],
      };
    });
    return { lines: priced, addons: [], totalPence: priced.reduce((sum, line) => sum + (line.totalPence ?? 0), 0) };
  }

  quote(input: { lines: OrderLineInput[] }): Quote {
    return this.price(input.lines);
  }

  /** Placing a demo order: checked as the shop checks it, then kept in this browser. */
  placeOrder(input: PlaceOrderInput): { token: string; order: PublicOrder } {
    const quoted = this.price(input.lines);
    if (input.table) throw new ApiError("table_off", "This shop does not take orders from tables.");
    if (input.fulfilment === "delivery") throw new ApiError("delivery_off", "This shop does not deliver.");
    if (input.payWith === "bank_transfer") throw new ApiError("bank_transfer_off", "This shop does not take bank transfers.");
    if (input.payWith !== "card" && input.payWith !== "at_shop") throw new ApiError("error", "Choose how to pay.");
    if (!input.allergensConfirmed) throw new ApiError("allergens_unconfirmed", "Confirm the allergens.");
    if (input.confirmed && !input.confirmed.includes(ALLERGENS_GROUP)) throw new ApiError("constraints_unconfirmed", "Confirm the allergens.");
    if (!input.customerName.trim()) throw new ApiError("error", "Enter a name.");
    const digits = input.phone.replace(/\D/g, "");
    if (digits.length < 7 || digits.length > 15) throw new ApiError("error", "Enter a phone number.");
    const state = this.load();
    const at = this.now();
    const inPerson = input.payWith === "at_shop";
    const order: DemoOrder = {
      token: newToken(),
      // Paid in person, it is numbered at once; by card, once paid.
      number: inPerson ? ++state.lastNumber : null,
      placedAt: at,
      paidAt: null,
      startAt: inPerson ? at : null,
      payWith: input.payWith,
      customerName: input.customerName.trim().slice(0, 60),
      notes: input.notes.trim().slice(0, 200),
      lines: quoted.lines,
      totalPence: quoted.totalPence,
    };
    state.orders[order.token] = order;
    this.save(state);
    return { token: order.token, order: this.toPublic(order) };
  }

  /** The demo card step: paid at once, numbered, and with the shop. Nothing is charged. */
  pay(token: string): PublicOrder {
    const state = this.load();
    const order = state.orders[token];
    if (!order) throw new ApiError("not_found", "No order for this link.");
    if (order.payWith === "card" && order.paidAt === null && this.statusOf(order) === "awaiting_payment") {
      const at = this.now();
      order.paidAt = at;
      order.startAt = at;
      order.number = ++state.lastNumber;
      this.save(state);
    }
    return this.toPublic(order);
  }

  /** On to the next stage now: received to being prepared, being prepared to ready. */
  skip(token: string): PublicOrder {
    const state = this.load();
    const order = state.orders[token];
    if (!order) throw new ApiError("not_found", "No order for this link.");
    if (order.startAt !== null) {
      const elapsed = this.now() - order.startAt;
      const target = elapsed < RECEIVED_MS ? RECEIVED_MS : READY_MS;
      if (elapsed < target) {
        order.startAt = this.now() - target;
        this.save(state);
      }
    }
    return this.toPublic(order);
  }

  order(token: string): PublicOrder {
    const order = this.load().orders[token];
    if (!order) throw new ApiError("not_found", "No order for this link.");
    return this.toPublic(order);
  }

  has(token: string): boolean {
    return Boolean(this.load().orders[token]);
  }

  /** Every demo order forgotten, and the numbers start again. */
  reset() {
    this.store.write(null);
    this.tell();
  }

  statusOf(order: DemoOrder): PublicOrder["status"] {
    const now = this.now();
    if (order.startAt === null) return now - order.placedAt > PAY_WITHIN_MS ? "expired" : "awaiting_payment";
    const elapsed = now - order.startAt;
    if (elapsed < RECEIVED_MS) return "new";
    if (elapsed < READY_MS) return "preparing";
    return "ready";
  }

  /**
   * The demo's clock for one order: real time until it reaches the shop, then
   * DEMO_SPEED times faster, so the estimate counts down as the order moves on.
   */
  clockFor(token: string): () => number {
    return () => {
      const now = this.now();
      const startAt = this.load().orders[token]?.startAt ?? null;
      return startAt === null || now < startAt ? now : startAt + (now - startAt) * DEMO_SPEED;
    };
  }

  /** The order as the shop's API shows it to its customer. */
  toPublic(order: DemoOrder): PublicOrder {
    const status = this.statusOf(order);
    const paid = order.payWith === "card" && order.paidAt !== null;
    const waiting = order.startAt !== null && (status === "new" || status === "preparing");
    return {
      number: order.number,
      status,
      createdAt: new Date(order.placedAt).toISOString(),
      customerName: order.customerName,
      notes: order.notes,
      fulfilment: "collection",
      table: null,
      address: "",
      deliveryFeePence: null,
      deliveryBy: null,
      bankTransfer: null,
      lines: order.lines,
      addons: [],
      totalPence: order.totalPence,
      payment: { method: order.payWith, status: paid ? "paid" : "due" },
      paidPence: paid ? order.totalPence : null,
      clientSecret: status === "awaiting_payment" ? `demo_${order.token}` : null,
      payBy: order.payWith === "card" && !paid ? new Date(order.placedAt + PAY_WITHIN_MS).toISOString() : null,
      courier: null,
      refund: null,
      // On the demo's clock: received counts as demo time too, then the promised 8 minutes.
      wait:
        waiting && order.startAt !== null
          ? { readyBy: new Date(order.startAt + RECEIVED_MS * DEMO_SPEED + WAIT_MINUTES * 60_000).toISOString(), ahead: status === "new" ? AHEAD : 0 }
          : null,
    };
  }
}

/** The choices named for an item, or the first of each "choose one" group; null when they do not fit it. */
function chosen(item: MenuItem, ids: string[]) {
  const groups = item.options ?? [];
  if (ids.some((id) => !groups.some((group) => group.choices.some((choice) => choice.id === id)))) return null;
  const taken = [];
  for (const group of groups) {
    const picked = group.choices.filter((choice) => ids.includes(choice.id));
    if (group.kind === "one" && picked.length > 1) return null;
    taken.push(...(group.kind === "one" && picked.length === 0 ? group.choices.slice(0, 1) : picked));
  }
  return taken;
}
