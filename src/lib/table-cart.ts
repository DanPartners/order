"use client";

import { useSyncExternalStore } from "react";
import { call } from "./api";
import { ApiError } from "./api-error";
import type { Basket } from "./basket";
import type { TakenOffItem } from "./serving";
import type { TableGuest } from "./types";

/**
 * The table's shared cart (RK, 9 Dec 2026, DAN-136). Every phone at a table
 * orders from one cart, kept by the shop's Dan cloud with the table: each
 * phone is a guest (Guest 1, Guest 2, in the order they joined, or the first
 * name they gave), each line says who added it, and anyone at the table can
 * change any line or send the whole cart as the order. A phone's own basket
 * (`storage.ts`) is only for collection and delivery.
 *
 * The cart comes live with the table (`followTable`) and with the answer to
 * each change. Every change names the cart's version this phone saw: a cart
 * that has moved on since refuses it (`cart_changed`), so no phone undoes
 * another's change without seeing it. Changes from this phone go one at a
 * time, each at the version the one before left. Kept in memory for this
 * page only.
 */

export type CartLine = { id: string; number: number; qty: number; options: string[]; addons: string[]; by: TableGuest };

/** Who sent the table's last order, and its number (none while its card payment is still to be made). */
export type CartSent = { by: TableGuest; number: number | null; at: string };

/** The table's cart as this phone (`token`) sees it, and who this phone is there. */
export type TableCart = {
  token: string;
  version: number;
  lines: CartLine[];
  /** A guest sending the cart now: nothing changes it meanwhile. */
  sending: TableGuest | null;
  /**
   * The guest sending it is paying for it by card (DAN-145): it stays as it
   * is until they have paid (then it empties) or the payment lapses or they
   * go back to the bill (then it is as it was).
   */
  paying: boolean;
  lastSent: CartSent | null;
  /**
   * What the shop took off the cart because it is no longer served at this
   * time of day (DAN-166), for every phone at the table to say. The shop
   * keeps the list for ten minutes, or until the cart is sent.
   */
  takenOff: TakenOffItem[];
  you: TableGuest | null;
};

/** What the cloud is asked for, with the table, to know the cart. */
export const CART_FIELDS =
  "you { number name } cart { version lines { id number qty options addons by { number name } } sending { number name } paying lastSent { by { number name } number at } takenOff { number nameEn nameZh } }";

/** A guest's first name, at most, as the cloud keeps it. */
export const MAX_NAME = 20;

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const CHOICE = /^[a-z0-9_-]{1,32}$/;

function guestFrom(value: unknown): TableGuest | null {
  if (!value || typeof value !== "object") return null;
  const { number, name } = value as Record<string, unknown>;
  if (!Number.isInteger(number) || (number as number) < 1 || (number as number) > 99) return null;
  return { number: number as number, name: typeof name === "string" ? name.slice(0, MAX_NAME) : "" };
}

const choices = (value: unknown): string[] => (Array.isArray(value) ? value.filter((id): id is string => typeof id === "string" && CHOICE.test(id)).slice(0, 40) : []);

/** The cloud's answer, keeping only what this site knows. Null when it has no cart: the table is closed. */
export function readCart(token: string, table: { you?: unknown; cart?: unknown }): TableCart | null {
  const cart = table.cart;
  if (!cart || typeof cart !== "object") return null;
  const raw = cart as Record<string, unknown>;
  if (!Number.isInteger(raw.version) || (raw.version as number) < 0) return null;
  const lines = Array.isArray(raw.lines)
    ? raw.lines.flatMap((entry: unknown): CartLine[] => {
        const line = (entry ?? {}) as Record<string, unknown>;
        const by = guestFrom(line.by);
        if (typeof line.id !== "string" || !ID.test(line.id) || !by) return [];
        if (!Number.isInteger(line.number) || !Number.isInteger(line.qty) || (line.qty as number) < 1) return [];
        return [{ id: line.id, number: line.number as number, qty: line.qty as number, options: choices(line.options), addons: choices(line.addons), by }];
      })
    : [];
  const sent = raw.lastSent && typeof raw.lastSent === "object" ? (raw.lastSent as Record<string, unknown>) : null;
  const sentBy = sent ? guestFrom(sent.by) : null;
  const sending = guestFrom(raw.sending);
  const takenOff = Array.isArray(raw.takenOff)
    ? raw.takenOff.flatMap((entry: unknown): TakenOffItem[] => {
        const item = (entry ?? {}) as Record<string, unknown>;
        if (!Number.isInteger(item.number) || (item.number as number) < 1) return [];
        const nameEn = typeof item.nameEn === "string" ? item.nameEn.slice(0, 120) : "";
        return [{ number: item.number as number, nameEn, nameZh: typeof item.nameZh === "string" && item.nameZh ? item.nameZh.slice(0, 120) : nameEn }];
      })
    : [];
  return {
    token,
    version: raw.version as number,
    lines,
    sending,
    paying: sending !== null && raw.paying === true,
    lastSent: sent && sentBy ? { by: sentBy, number: Number.isInteger(sent.number) ? (sent.number as number) : null, at: typeof sent.at === "string" ? sent.at : "" } : null,
    takenOff,
    you: guestFrom(table.you),
  };
}

/** The cart's lines as basket lines, each with its id and who added it, for the bill. */
export function basketOf(cart: TableCart): Basket {
  return cart.lines.map((line) => ({ number: line.number, qty: line.qty, options: [...line.options], addons: [...line.addons], id: line.id, by: line.by }));
}

/** What a guest is called at the table: the name they gave, or "Guest 2". `guestN` is the words for the second, with `{n}`. */
export function guestLabel(guest: TableGuest, guestN: string): string {
  return guest.name.trim() || guestN.replace("{n}", String(guest.number));
}

/** Whether two guests are one: the same place at the table. */
export const sameGuest = (a: TableGuest | null | undefined, b: TableGuest | null | undefined) => Boolean(a && b && a.number === b.number);

const listeners = new Set<() => void>();
let held: TableCart | null = null;
let problem: { code: string; id: number } | null = null;

const tell = () => {
  for (const listener of listeners) listener();
};

/**
 * The table as the shop says it is now (from its live channel, or a change's
 * answer). An answer older than the cart already held is left: answers can
 * cross on the way. A name given changes no version, so the same version is
 * taken again.
 */
export function setTableCart(token: string, table: { you?: unknown; cart?: unknown }) {
  const next = readCart(token, table);
  if (!next) return;
  if (held && held.token === token && next.version < held.version) return;
  held = next;
  tell();
}

/** Forgets the table's cart: the phone has left the table. */
export function clearTableCart() {
  if (!held && !problem) return;
  held = null;
  problem = null;
  tell();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The cart of the table this phone is at (`token`), or null until the shop has said. */
export function useTableCart(token: string | null): TableCart | null {
  const now = useSyncExternalStore(subscribe, () => held, () => null);
  return token && now?.token === token ? now : null;
}

/** Why the last change from this phone did not take: a code the cloud sent. Each is a new one (`id`), said for a moment. */
export function useCartProblem(): { code: string; id: number } | null {
  return useSyncExternalStore(subscribe, () => problem, () => null);
}

export function sayCartProblem(code: string | null) {
  problem = code ? { code, id: (problem?.id ?? 0) + 1 } : null;
  tell();
}

// One change at a time from this phone, each at the version the one before left.
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work, work);
  queue = run.catch(() => undefined);
  return run;
}

const TABLE = `query Table($token: String!) { table(token: $token) { status ${CART_FIELDS} } }`;
const ADD = `mutation Add($token: String!, $version: Int!, $line: CreateOrderLine!) { addToTableCart(token: $token, version: $version, line: $line) { ${CART_FIELDS} } }`;
const SET = `mutation Set($token: String!, $version: Int!, $lineId: String!, $qty: Int!) { setTableCartLine(token: $token, version: $version, lineId: $lineId, qty: $qty) { ${CART_FIELDS} } }`;
const NAME = `mutation Name($token: String!, $name: String!) { nameTableGuest(token: $token, name: $name) { ${CART_FIELDS} } }`;
const CANCEL = `mutation Back($token: String!) { cancelTablePayment(token: $token) { ${CART_FIELDS} } }`;

type Answer = { you?: unknown; cart?: unknown };

/** The cart as the shop has it now. */
async function refresh(token: string): Promise<number> {
  const data = await call<{ table: Answer | null }>(TABLE, { token });
  if (data.table) setTableCart(token, data.table);
  return versionFor(token);
}

const versionFor = (token: string) => (held && held.token === token ? held.version : 0);

/**
 * Adds to the table's cart: a dish, how it is taken, how many. Adding never
 * undoes anyone's change, so a cart that moved on meanwhile is read again
 * and the same add is made once more, on top of it.
 */
export function addToTableCart(token: string, line: { number: number; options: string[]; addons: string[] }, qty: number): Promise<void> {
  return inTurn(async () => {
    const send = async (version: number) => {
      const data = await call<{ addToTableCart: Answer }>(ADD, { token, version, line: { number: line.number, qty, options: line.options, addons: line.addons } });
      setTableCart(token, data.addToTableCart);
    };
    const version = held && held.token === token ? held.version : await refresh(token);
    try {
      await send(version);
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== "cart_changed") throw error;
      await send(await refresh(token));
    }
  });
}

/**
 * Sets how many of a line, anyone's (0 takes it off). A cart that moved on
 * meanwhile refuses it (`cart_changed`): the phone shows the cart as it is
 * now, for the guest to look again.
 */
export function setTableCartLine(token: string, lineId: string, qty: number): Promise<void> {
  return inTurn(async () => {
    try {
      const data = await call<{ setTableCartLine: Answer }>(SET, { token, version: versionFor(token), lineId, qty });
      setTableCart(token, data.setTableCartLine);
    } catch (error) {
      if (error instanceof ApiError && error.code === "cart_changed") await refresh(token).catch(() => undefined);
      throw error;
    }
  });
}

/** The first name this phone's guest goes by at the table; empty to be "Guest 2" again. */
export function nameTableGuest(token: string, name: string): Promise<void> {
  return inTurn(async () => {
    const data = await call<{ nameTableGuest: Answer }>(NAME, { token, name: name.trim().slice(0, MAX_NAME) });
    setTableCart(token, data.nameTableGuest);
  });
}

/**
 * This phone gives up paying for the table's cart by card and goes back to
 * the bill (DAN-145): the shop cancels the payment, and the cart is as it
 * was on every phone. Refused (an `ApiError`) with `not_paying` when the
 * payment has ended already, `already_paid` when it went through, or
 * `payment_unavailable` when it could not be stopped just now: nothing
 * changed, try again.
 */
export function cancelTablePayment(token: string): Promise<void> {
  return inTurn(async () => {
    const data = await call<{ cancelTablePayment: Answer }>(CANCEL, { token });
    setTableCart(token, data.cancelTablePayment);
  });
}

/** Reads the cart again: after a send that was refused, say. */
export function reloadTableCart(token: string): Promise<void> {
  return inTurn(() => refresh(token)).then(() => undefined);
}

/** A key of this phone's own for one send of the cart: 32 hex digits. The same key again makes no second order. */
export function newSendKey(random: (bytes: Uint8Array) => Uint8Array = (bytes) => crypto.getRandomValues(bytes)): string {
  return [...random(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
