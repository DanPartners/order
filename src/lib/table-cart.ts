"use client";

import { useEffect, useSyncExternalStore } from "react";
import { call, loadOrder } from "./api";
import { ApiError, unknownField } from "./api-error";
import { DISH_ID, sameDish, sameWay, type DishRef, type Basket } from "./basket";
import { errorKey, type CopyKey } from "./i18n";
import type { OffReason, TakenOffItem } from "./serving";
import { shopKey } from "./site";
import type { PublicOrder, TableGuest } from "./types";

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

export type CartLine = { id: string; number: number; itemId?: string; qty: number; options: string[]; addons: string[]; by: TableGuest };

/** Who sent the table's last order, and its number (none while its card payment is still to be made). */
export type CartSent = { by: TableGuest; number: number | null; at: string };

/**
 * What the table's bill has beside its dishes (DAN-211, text 83), the same on
 * every phone: the promo code and who put it there, the ids of the optional
 * bill add-ons ticked now, those a guest ticked or took off, and a code that
 * came off by itself, with the shop's reason.
 */
export type CartExtras = {
  code: { code: string; by: TableGuest } | null;
  ticked: string[];
  set: { id: string; ticked: boolean; by: TableGuest }[];
  promoOff: { code: string; reason: string } | null;
};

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
  /**
   * A bank is still working on a card payment for this table that may yet go
   * through (DAN-211, text 05), also after `paying` is false again: every
   * phone at the table says so, so that nobody pays twice.
   */
  paymentAtBank: boolean;
  /** The numbers of this sitting's orders that the shop turned down or cancelled, smallest first (DAN-276). */
  refused: number[];
  lastSent: CartSent | null;
  /**
   * What the shop took off the cart because it is no longer served at this
   * time of day (DAN-166), for every phone at the table to say. The shop
   * keeps the list for ten minutes, or until the cart is sent.
   */
  takenOff: TakenOffItem[];
  /** None from a cloud that keeps them on no cart: each phone then has its own code and ticks. */
  extras?: CartExtras;
  you: TableGuest | null;
};

/*
/*
 * The code and the charges of the table's bill (DAN-211, text 83), the id of
 * the dish of a line (text 81) and why a dish came off (DAN-261) are newer than
 * the rest. A cloud that does not know a field refuses the whole question, so it
 * is asked again without it, and not asked for it again until the phone has left
 * the table.
 */
let asksReason = true;
let asksId = true;
let asksExtras = true;

/** What the cloud is asked for, with the table, to know the cart. */
export const cartFields = () => {
  const id = asksId ? " itemId" : "";
  return `you { number name } cart { version lines { id number${id} qty options addons by { number name } } sending { number name } paying paymentAtBank refused lastSent { by { number name } number at } takenOff { number${id} nameEn nameZh${asksReason ? " reason" : ""} }${asksExtras ? " promoCode { code by { number name } } addons addonsSet { id ticked by { number name } } promoTakenOff { code reason }" : ""} }`;
};

/** The field of the cart's lines that the cloud's refusal names, where it names one. */
const namedCartField = (message = "") => /^Unknown field "(\w+)" on type "TableCart(?:Line|TakenOff)"/.exec(message)?.[1];
export const namesCartField = (message?: string) => namedCartField(message) !== undefined;

/**
 * The cloud refused `asked` for a field it does not have. True when it is now
 * asked for less, and worth putting again. `message`: the cloud's words, where
 * the call gives them.
 */
export function askForLess(asked: string, message = ""): boolean {
  // Another question was refused meanwhile: already asked for less.
  if (cartFields() !== asked) return true;
  const named = namedCartField(message);
  if (named === "itemId") {
    if (!asksId) return false;
    asksId = false;
  }
  // A cloud without the reason is from before the code and the charges too.
  else if (asksReason && message.includes('"TableCartTakenOff"')) asksReason = asksExtras = false;
  else if (named) return false;
  else if (asksExtras) asksExtras = false;
  else if (asksReason) asksReason = false;
  else return false;
  return true;
}

/** A dish's id as the cloud gives it, or none: an older cloud, or a line from before ids whose number is nobody's. */
const dishId = (value: unknown): { itemId?: string } => (typeof value === "string" && DISH_ID.test(value) ? { itemId: value } : {});

const REASONS: Record<string, OffReason> = { NOT_SERVED: "not_served", SOLD_OUT: "sold_out", OFF_MENU: "off_menu", CHANGED: "changed" };

/** A reason this site does not know says no more than that the dish cannot be had. None at all: an older cloud. */
const reasonFrom = (value: unknown): { reason?: OffReason } => (typeof value === "string" ? { reason: REASONS[value] ?? "off_menu" } : {});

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

const ADDON = /^[A-Za-z0-9_-]{1,64}$/;

function extrasFrom(raw: Record<string, unknown>): { extras?: CartExtras } {
  // Not answered: a cloud from before, or one asked without them.
  if (!Array.isArray(raw.addons)) return {};
  const object = (value: unknown) => (value && typeof value === "object" ? (value as Record<string, unknown>) : null);
  const promo = object(raw.promoCode);
  const by = guestFrom(promo?.by);
  const off = object(raw.promoTakenOff);
  return {
    extras: {
      code: promo && by && typeof promo.code === "string" ? { code: promo.code.slice(0, 20), by } : null,
      ticked: raw.addons.filter((id): id is string => typeof id === "string" && ADDON.test(id)),
      set: (Array.isArray(raw.addonsSet) ? raw.addonsSet : []).flatMap((entry: unknown) => {
        const one = object(entry);
        const who = guestFrom(one?.by);
        return one && who && typeof one.id === "string" && ADDON.test(one.id) ? [{ id: one.id, ticked: one.ticked === true, by: who }] : [];
      }),
      promoOff: off && typeof off.code === "string" && typeof off.reason === "string" ? { code: off.code.slice(0, 20), reason: off.reason } : null,
    },
  };
}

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
        return [{ id: line.id, number: line.number as number, ...dishId(line.itemId), qty: line.qty as number, options: choices(line.options), addons: choices(line.addons), by }];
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
        return [{ number: item.number as number, ...dishId(item.itemId), nameEn, nameZh: typeof item.nameZh === "string" && item.nameZh ? item.nameZh.slice(0, 120) : nameEn, ...reasonFrom(item.reason) }];
      })
    : [];
  return {
    token,
    version: raw.version as number,
    lines,
    sending,
    paying: sending !== null && raw.paying === true,
    paymentAtBank: raw.paymentAtBank === true,
    // An answer from before the shop's cloud had the list has none.
    refused: Array.isArray(raw.refused) ? raw.refused.filter((number): number is number => Number.isInteger(number) && (number as number) > 0) : [],
    lastSent: sent && sentBy ? { by: sentBy, number: Number.isInteger(sent.number) ? (sent.number as number) : null, at: typeof sent.at === "string" ? sent.at : "" } : null,
    takenOff,
    ...extrasFrom(raw),
    you: guestFrom(table.you),
  };
}

/** The cart's lines as basket lines, each with its id and who added it, for the bill. */
export function basketOf(cart: TableCart): Basket {
  return cart.lines.map((line) => ({ number: line.number, ...(line.itemId ? { itemId: line.itemId } : {}), qty: line.qty, options: [...line.options], addons: [...line.addons], id: line.id, by: line.by }));
}

/** What a guest is called at the table: the name they gave, or "Guest 2". `guestN` is the words for the second, with `{n}`. */
export function guestLabel(guest: TableGuest, guestN: string): string {
  return guest.name.trim() || guestN.replace("{n}", String(guest.number));
}

/** Whether two guests are one: the same place at the table. */
export const sameGuest = (a: TableGuest | null | undefined, b: TableGuest | null | undefined) => Boolean(a && b && a.number === b.number);

/** Which refused orders this phone has read of, for one sitting: kept for this tab, as the seat is (DAN-276). */
const READ_KEY = "dan.customer.refused-read";
type Read = { table: string; numbers: number[] };
const NONE_READ: number[] = [];
let readNote: Read | null | undefined;

const listeners = new Set<() => void>();
let held: TableCart | null = null;
/**
 * A change to the table's cart that did not take, to be said (DAN-279). Every one is a new one (`id`), so that the same
 * failure is said again the next time. `add`: the dish that was to be added.
 */
/** `line`: from a + or - of a line, which an open bill says under the dish itself (DAN-211, text 60). */
export type CartProblem = { id: number; code: string; line?: boolean; add?: { key: string; number: number; nameEn: string; nameZh: string } };
let problem: CartProblem | null = null;
let problems = 0;

/** A dish taken one way: what an add puts on the cart. */
export type AddLine = { number: number; itemId?: string; options: string[]; addons: string[] };
export const addKey = (line: AddLine) => [line.itemId ?? `#${line.number}`, [...line.options].sort().join(","), [...line.addons].sort().join(",")].join("|");

/** How many of these this phone's own guest has on the cart. */
const mineOf = (line: AddLine) =>
  (held?.lines ?? []).filter((each) => sameGuest(each.by, held?.you) && sameDish(each, line) && sameWay(each.options, line.options) && sameWay(each.addons, line.addons)).reduce((sum, each) => sum + each.qty, 0);

/** An add with no answer: `from` were on the cart when it went. */
type Doubt = { token: string; line: AddLine; from: number; qty: number };
const landed = (doubt: Doubt) => held?.token === doubt.token && mineOf(doubt.line) >= doubt.from + doubt.qty;
/** Those not on the cart when it was read since: each may still arrive (DAN-279). */
const doubts = new Map<string, Doubt>();

/** An add that has arrived after all is no longer said to have failed. */
function settle() {
  for (const [key, doubt] of doubts) {
    if (!landed(doubt)) continue;
    doubts.delete(key);
    if (problem?.add?.key === key) problem = null;
  }
}

/** The changes still on their way, by what was pressed: its button waits, and takes no second press (DAN-279). */
const out = new Map<string, number>();
const NONE_OUT: ReadonlySet<string> = new Set();
let waiting = NONE_OUT;

function count(key: string, by: number) {
  const next = (out.get(key) ?? 0) + by;
  if (next > 0) out.set(key, next);
  else out.delete(key);
  waiting = new Set(out.keys());
  tell();
}

/** The adds (`addKey`) and the lines (their ids) with a change on its way. */
export const useCartWaiting = () => useSyncExternalStore(subscribe, () => waiting, () => NONE_OUT);

/** An answer that never came, or that was not the shop's: what was asked may have been done. */
const unanswered = (error: unknown) => !(error instanceof ApiError) || error.code === "unreachable" || error.code === "error";
/** How long the cart is waited for after an add with no answer, before the dish is called not added. */
const LOOK_MS = 4_000;
/** The table this phone gave a payment up at and found it had gone through, not knowing its order (DAN-211, text 05). */
let wentThrough: string | null = null;

const tell = () => {
  for (const listener of listeners) listener();
};

/**
 * What somebody else at the table did to the cart (DAN-211, text 44), for the
 * guest who is paying for it to be told. The cloud says what the cart is and
 * not who changed it, so a change is another guest's when its version is none
 * that this phone's own changes were answered with. The news of a change of
 * its own can come live before its answer does: until that, it is not judged.
 *
 * `changes`: how many there were. `before`: what was on the cart before the
 * last (`cartSays`). `emptied`: they took the last of it off, and nothing has
 * been put on since. A cart that was sent, and dishes that the shop itself
 * took off as their hours ended (DAN-166), have words of their own.
 */
export type OthersDid = { changes: number; before: string; emptied: boolean };
const NOTHING_DONE: OthersDid = { changes: 0, before: "", emptied: false };
let others: OthersDid = NOTHING_DONE;
/** The versions this phone's own changes made; how many of those are on their way; and what came in meanwhile. */
const own = new Set<number>();
let asking = 0;
let unjudged: { was: TableCart; next: TableCart }[] = [];

/** What is on a cart, in one line: the same for the same dishes, taken the same way, whatever numbers they have now, with the same code and charges. */
export const cartSays = (cart: TableCart) => {
  const dishes = cart.lines.map(({ id, number, itemId, qty, options, addons }) => [id, itemId ?? number, qty, options, addons]);
  return JSON.stringify(cart.extras ? [...dishes, [cart.extras.code?.code ?? "", cart.extras.ticked]] : dishes);
};

function judge({ was, next }: { was: TableCart; next: TableCart }) {
  let theirs = false;
  for (let version = was.version + 1; version <= next.version; version += 1) theirs ||= !own.has(version);
  if (!theirs || cartSays(was) === cartSays(next) || next.lastSent?.at !== was.lastSent?.at || next.takenOff.length > was.takenOff.length) return;
  // A code the shop took off is nobody's change: the bill says it in its own words (DAN-211, text 83).
  if (next.extras?.promoOff && !was.extras?.promoOff) return;
  others = { changes: others.changes + 1, before: cartSays(was), emptied: next.lines.length === 0 && was.lines.length > 0 };
}

/**
 * The table as the shop says it is now (from its live channel, or a change's
 * answer). An answer older than the cart already held is left: answers can
 * cross on the way. A name given changes no version, so the same version is
 * taken again. `mine`: it answers a change this phone made.
 */
export function setTableCart(token: string, table: { you?: unknown; cart?: unknown }, mine = false) {
  const next = readCart(token, table);
  if (!next) return;
  if (mine) own.add(next.version);
  const was = held && held.token === token ? held : null;
  if (was && next.version < was.version) return;
  held = next;
  settle();
  // Said until it is closed, or somebody adds to the cart again.
  if (wentThrough === token && was && next.version > was.version && next.lines.length > 0) wentThrough = null;
  if (was && !mine) {
    if (asking > 0) unjudged.push({ was, next });
    else judge({ was, next });
  }
  if (others.emptied && next.lines.length > 0) others = { ...others, emptied: false };
  tell();
}

/** Makes one change of this phone's, and once it is answered says whose the ones were that came in meanwhile. */
async function changing<T>(work: () => Promise<T>): Promise<T> {
  asking += 1;
  try {
    return await work();
  } catch (error) {
    // No answer: this phone's own change may be among them, and nobody else is blamed for it.
    if (!(error instanceof ApiError) || error.code === "unreachable" || error.code === "error") unjudged = [];
    throw error;
  } finally {
    asking -= 1;
    if (asking === 0 && unjudged.length > 0) {
      unjudged.forEach(judge);
      unjudged = [];
      if (others.emptied && held && held.lines.length > 0) others = { ...others, emptied: false };
      tell();
    }
  }
}

/**
 * The dish to say a send of `sent` failed for (DAN-261). A reading of the table takes a sold-out dish off the cart as soon
 * as it can, and one that came before the send arrived leaves the shop nothing to name: the cart has only moved on. Given
 * where that has left the cart with nothing; null otherwise, as the bill is then still up and says so itself.
 */
export function soldOutUnder(token: string, sent: Basket): DishRef | null {
  if (held?.token !== token || held.lines.length > 0) return null;
  const gone = held.takenOff.find((item) => item.reason === "sold_out" && sent.some((line) => sameDish(line, item)));
  return gone ? { number: gone.number, ...(gone.itemId ? { itemId: gone.itemId } : {}) } : null;
}

/*
 * The + and - on the bill that the shop has not answered yet, by line (DAN-211,
 * text 60). `ask`: the last number asked for, which the next tap counts on
 * from. `has`: what the line holds as far as this phone's own changes go; if it
 * holds anything else when a tap's turn comes, somebody else was first.
 */
type Taps = { ask: number; has: number; waiting: number };
const taps = new Map<string, Taps>();

/** Why a line's last change did not take, by line, said under its dish until it is tapped again. */
let lineProblems: Readonly<Record<string, string>> = {};
const NO_PROBLEMS: Readonly<Record<string, string>> = {};

function sayLineProblem(lineId: string, code: string | null) {
  if (code === null && !lineProblems[lineId]) return;
  const next = { ...lineProblems };
  if (code) next[lineId] = code;
  else delete next[lineId];
  lineProblems = next;
  tell();
}

export const heldLineProblems = () => lineProblems;

/** What was said of a dish that is off the bill goes once the bill is changed again. */
function dropGoneProblems(token: string) {
  for (const id of Object.keys(lineProblems)) if (!qtyOf(token, id)) sayLineProblem(id, null);
}

export function useLineProblems(): Readonly<Record<string, string>> {
  return useSyncExternalStore(subscribe, () => lineProblems, () => NO_PROBLEMS);
}

const qtyOf = (token: string, lineId: string) => (held?.token === token ? held.lines.find((line) => line.id === lineId)?.qty ?? 0 : 0);

/** Forgets the table's cart: the phone has left the table. */
export function clearTableCart() {
  asksReason = true;
  asksId = true;
  asksExtras = true;
  taps.clear();
  lineProblems = NO_PROBLEMS;
  doubts.clear();
  out.clear();
  waiting = NONE_OUT;
  if (!held && !problem && !wentThrough) return;
  held = null;
  problem = null;
  wentThrough = null;
  others = NOTHING_DONE;
  own.clear();
  unjudged = [];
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

export const othersDid = (token: string | null): OthersDid => (token && held?.token === token ? others : NOTHING_DONE);

function keptRead(): Read | null {
  if (readNote !== undefined) return readNote;
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(shopKey(READ_KEY)) ?? "null") as Read | null;
    readNote = kept && typeof kept.table === "string" && Array.isArray(kept.numbers) ? kept : null;
  } catch {
    readNote = null;
  }
  return readNote;
}

/** The refused orders this phone has closed the note on, at the table it is at (`token`). */
export function refusedRead(token: string | null): number[] {
  const kept = keptRead();
  return token && kept?.table === token ? kept.numbers : NONE_READ;
}

/** The guest has read that these were not taken: they are not said again on this phone. */
export function closeRefused(token: string, numbers: number[]) {
  readNote = { table: token, numbers: [...new Set([...refusedRead(token), ...numbers])] };
  try {
    window.sessionStorage.setItem(shopKey(READ_KEY), JSON.stringify(readNote));
  } catch {
    // Kept in memory for this visit.
  }
  tell();
}

export function useRefusedRead(token: string | null): number[] {
  return useSyncExternalStore(subscribe, () => refusedRead(token), () => NONE_READ);
}

/** The refused orders this phone has still to say. */
export const refusedToTell = (cart: TableCart | null, read: number[]): number[] => cart?.refused.filter((number) => !read.includes(number)) ?? [];

/** The last sending as the note may still tell it: not for an order the shop has since refused (DAN-276). */
export function sentToSay(cart: TableCart): CartSent | null {
  const sent = cart.lastSent;
  return sent && !(sent.number !== null && cart.refused.includes(sent.number)) ? sent : null;
}

/** What somebody else at the table did to its cart, as it happens. */
export function useOthersDid(token: string | null): OthersDid {
  return useSyncExternalStore(subscribe, () => othersDid(token), () => NOTHING_DONE);
}

/** Why the last change from this phone did not take: a code the cloud sent. */
export function useCartProblem(): CartProblem | null {
  return useSyncExternalStore(subscribe, () => problem, () => null);
}

export const cartProblem = () => problem;

export function sayCartProblem(code: string, add?: CartProblem["add"], line?: boolean) {
  problem = { code, id: ++problems, ...(add ? { add } : {}), ...(line ? { line } : {}) };
  tell();
}

/** The note is closed, or has had its time (`id`); or what it was about is being tried again (`key`). */
export function dropCartProblem(which: number | string) {
  if (!problem || (typeof which === "number" ? problem.id !== which : problem.add?.key !== which)) return;
  problem = null;
  tell();
}

/** A payment given up at this table had gone through (`token`), or, with null, the guest has read that. */
export function sayWentThrough(token: string | null) {
  wentThrough = token;
  tell();
}

export const wentThroughAt = (token: string | null) => Boolean(token) && wentThrough === token;

export function useWentThrough(token: string | null): boolean {
  return useSyncExternalStore(subscribe, () => wentThroughAt(token), () => false);
}

// One change at a time from this phone, each at the version the one before left.
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const change = () => changing(work);
  const run = queue.then(change, change);
  queue = run.catch(() => undefined);
  return run;
}

const TABLE = () => `query Table($token: String!) { table(token: $token) { status ${cartFields()} } }`;
const ADD = () => `mutation Add($token: String!, $version: Int!, $line: CreateOrderLine!) { addToTableCart(token: $token, version: $version, line: $line) { ${cartFields()} } }`;
const SET = () => `mutation Set($token: String!, $version: Int!, $lineId: String!, $qty: Int!) { setTableCartLine(token: $token, version: $version, lineId: $lineId, qty: $qty) { ${cartFields()} } }`;
const NAME = () => `mutation Name($token: String!, $name: String!) { nameTableGuest(token: $token, name: $name) { ${cartFields()} } }`;
const EXTRAS = () => `mutation Extras($token: String!, $version: Int!, $addons: [String!], $promoCode: String) { setTableCartExtras(token: $token, version: $version, addons: $addons, promoCode: $promoCode) { ${cartFields()} } }`;
const CANCEL = () => `mutation Back($token: String!) { cancelTablePayment(token: $token) { ${cartFields()} } }`;

/** Puts a question about the cart. One refused for a newer field did nothing, so it is safe to put again. */
async function ask<T>(query: () => string, variables: Record<string, unknown>, limitMs?: number): Promise<T> {
  for (;;) {
    const asked = cartFields();
    try {
      return await (limitMs === undefined ? call<T>(query(), variables) : call<T>(query(), variables, { limitMs }));
    } catch (error) {
      if (!(error instanceof ApiError) || !unknownField(error) || !askForLess(asked, error.message)) throw error;
    }
  }
}

type Answer = { you?: unknown; cart?: unknown };

/** The cart as the shop has it now. `limitMs`: how long it is waited for, where that is not as long as any question. */
async function refresh(token: string, limitMs?: number): Promise<number> {
  const data = await ask<{ table: Answer | null }>(TABLE, { token }, limitMs);
  if (data.table) setTableCart(token, data.table);
  return versionFor(token);
}

const versionFor = (token: string) => (held && held.token === token ? held.version : 0);

/**
 * Adds to the table's cart: a dish, how it is taken, how many. Adding never
 * undoes anyone's change, so a cart that moved on meanwhile is read again
 * and the same add is made once more, on top of it.
 *
 * With no answer the cart is read before the dish is called not added, and
 * read again before the same dish is sent again: one press answered late is
 * never two dishes (DAN-279).
 */
export function addToTableCart(token: string, line: AddLine, qty: number): Promise<void> {
  const key = addKey(line);
  const before = doubts.get(key);
  const earlier = before?.token === token ? before : null;
  count(key, 1);
  return inTurn(async () => {
    const send = async (version: number) => {
      const before = [...taps.keys()].map((id) => [id, qtyOf(token, id)] as const);
      const data = await ask<{ addToTableCart: Answer }>(ADD, { token, version, line: { number: line.number, ...(line.itemId ? { itemId: line.itemId } : {}), qty, options: line.options, addons: line.addons } });
      setTableCart(token, data.addToTableCart, true);
      dropGoneProblems(token);
      // What this phone added to a line it is still counting is counted too.
      for (const [id, had] of before) {
        const tap = taps.get(id);
        const more = qtyOf(token, id) - had;
        if (tap) {
          tap.ask += more;
          tap.has += more;
        }
      }
    };
    if (earlier) {
      await refresh(token);
      if (landed(earlier)) return;
      doubts.delete(key);
    }
    const version = held && held.token === token ? held.version : await refresh(token);
    let from = mineOf(line);
    try {
      try {
        await send(version);
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== "cart_changed") throw error;
        const now = await refresh(token);
        if (earlier && landed(earlier)) return;
        from = mineOf(line);
        await send(now);
      }
    } catch (error) {
      if (!unanswered(error)) throw error;
      const attempt = { token, line, from, qty };
      await refresh(token, LOOK_MS).catch(() => undefined);
      if (landed(attempt)) return;
      doubts.set(key, attempt);
      throw error;
    }
  }).finally(() => count(key, -1));
}

/**
 * Sets how many of a line, anyone's (0 takes it off). A cart that moved on
 * meanwhile refuses it (`cart_changed`): the phone shows the cart as it is
 * now, for the guest to look again.
 */
export function setTableCartLine(token: string, lineId: string, qty: number): Promise<void> {
  return inTurn(() => sendLine(token, lineId, qty));
}

async function sendLine(token: string, lineId: string, qty: number): Promise<void> {
  try {
    const data = await ask<{ setTableCartLine: Answer }>(SET, { token, version: versionFor(token), lineId, qty });
    setTableCart(token, data.setTableCartLine, true);
  } catch (error) {
    if (error instanceof ApiError && error.code === "cart_changed") await refresh(token).catch(() => undefined);
    throw error;
  }
}

/** What is said under a dish whose + or - did not take, from the code the shop gave. */
export const lineProblemCopy = (code: string): CopyKey =>
  code === "cart_changed" ? "cartChangedRetry" : code === "unreachable" || code === "error" ? "lineNotChanged" : errorKey(code);

/**
 * One tap on + (`by` 1) or - (-1) beside a line that shows `shown` (DAN-211,
 * text 60). It counts on from the last number asked for, so two taps before the
 * first answer make two. A tap that is refused drops those still waiting on its
 * line, says why under the dish, and the count starts again from the shop's
 * number. Nothing is repeated by itself. Once a line's last one is asked off,
 * a further tap on it has nothing to count.
 */
export function tapTableCartLine(token: string, lineId: string, by: number, shown: number, most: number): Promise<void> {
  let line = taps.get(lineId);
  const from = line ? line.ask : shown;
  const qty = Math.min(most, Math.max(0, from + by));
  if ((line && line.ask === 0) || qty === from) return Promise.resolve();
  if (!line) {
    line = { ask: shown, has: shown, waiting: 0 };
    taps.set(lineId, line);
  }
  const mine = line;
  mine.ask = qty;
  mine.waiting += 1;
  // One more or one fewer than the line holds when this tap's turn comes, whatever an add has put on it by then.
  const step = qty - from;
  sayLineProblem(lineId, null);
  dropGoneProblems(token);
  return inTurn(async () => {
    let asked: number | null = null;
    // Dropped with the one before it, or the phone has left the table.
    if (taps.get(lineId) !== mine) return;
    try {
      // Somebody else was first: theirs is not undone unseen, as for a single tap.
      if (qtyOf(token, lineId) !== mine.has) throw new ApiError("cart_changed", "Someone at your table changed the order.");
      asked = Math.min(most, Math.max(0, mine.has + step));
      await sendLine(token, lineId, asked);
      mine.has = asked;
      mine.waiting -= 1;
      if (mine.waiting === 0) taps.delete(lineId);
    } catch (error) {
      taps.delete(lineId);
      const code = error instanceof ApiError ? error.code : "error";
      sayLineProblem(lineId, code);
      // What the shop has now, for the count to start from. It may have taken the change and only its answer was lost:
      // then nothing is said of it.
      if (code === "unreachable" || code === "error") {
        void reloadTableCart(token).then(
          () => {
            if (asked !== null && qtyOf(token, lineId) === asked) sayLineProblem(lineId, null);
          },
          () => undefined,
        );
      }
      throw error;
    }
  });
}

/**
 * Sets the code or the ticked charges of the table's bill, for every phone
 * there (DAN-211, text 83). `addons`: all the optional ones to be ticked.
 * `promoCode`: empty takes it off. What is left out stays. A code the shop
 * refuses is not kept. A cart that moved on refuses it, as for a line.
 */
export function setTableCartExtras(token: string, change: { addons?: string[]; promoCode?: string }): Promise<void> {
  return inTurn(async () => {
    try {
      const data = await ask<{ setTableCartExtras: Answer }>(EXTRAS, { token, version: versionFor(token), ...change });
      setTableCart(token, data.setTableCartExtras, true);
    } catch (error) {
      if (error instanceof ApiError && error.code === "cart_changed") await refresh(token).catch(() => undefined);
      throw error;
    }
  });
}

/** The first name this phone's guest goes by at the table; empty to be "Guest 2" again. */
export function nameTableGuest(token: string, name: string): Promise<void> {
  return inTurn(async () => {
    const data = await ask<{ nameTableGuest: Answer }>(NAME, { token, name: name.trim().slice(0, MAX_NAME) });
    setTableCart(token, data.nameTableGuest, true);
  });
}

/**
 * This phone gives up paying for the table's cart by card and goes back to
 * the bill (DAN-145): the shop cancels the payment, and the cart is as it
 * was on every phone. Refused (an `ApiError`) with `not_paying` when the
 * payment has ended already, `already_paid` when it went through,
 * `payment_processing` while the bank is still working on it, or
 * `payment_unavailable` when it could not be stopped just now. In the last two
 * nothing changed: try again.
 */
export function cancelTablePayment(token: string): Promise<void> {
  return inTurn(async () => {
    const data = await ask<{ cancelTablePayment: Answer }>(CANCEL, { token });
    setTableCart(token, data.cancelTablePayment, true);
  });
}

/**
 * Which of two things a guest reads when their payment could not be given up
 * (DAN-211, text 05): `bank` when the bank is still working on it, so it may
 * go through yet and they must not pay again, and `failed` for anything else,
 * which they can simply try again.
 */
export function whyNotStopped(error: unknown): "bank" | "failed" {
  return error instanceof ApiError && error.code === "payment_processing" ? "bank" : "failed";
}

/**
 * What giving a table's payment up came to: the cart is back; the time to pay
 * had run out; the payment had gone through, with its order where that could
 * be read; the table is closed, or has a new code (DAN-274); or nothing was
 * given up, and why. `ended`: no payment waits.
 */
export type TableGaveUp =
  | { kind: "back" }
  | { kind: "lapsed" }
  | { kind: "paid"; order: PublicOrder | null }
  | { kind: "closed" }
  | { kind: "kept"; why: "bank" | "failed"; ended: boolean };

/**
 * Gives the table's waiting payment up, for both places that offer it
 * (DAN-211, texts 05 and 26). `order`: the waiting order's code, where this
 * phone knows it. Refused, the cart is read again, as the live channel may
 * be down.
 */
export async function giveUpTablePayment(table: string, order: string | null): Promise<TableGaveUp> {
  // The cart as this phone knew it when the button was pressed.
  const before = held?.token === table ? held : null;
  try {
    await cancelTablePayment(table);
    return { kind: "back" };
  } catch (error) {
    const reread = reloadTableCart(table).catch(() => undefined);
    const code = error instanceof ApiError ? error.code : "error";
    if (code === "table_closed" || code === "table_code_old") return { kind: "closed" };
    const ended = code === "already_paid" || code === "not_paying";
    const now = ended && order ? await loadOrder(order).catch(() => null) : null;
    if (now?.status === "expired") return { kind: "lapsed" };
    if (code === "already_paid" || (now && now.status !== "awaiting_payment")) return { kind: "paid", order: now };
    // The shop may have heard of the payment before this press, and then says only that none waits. Where the order is not
    // known or not read, the cart tells: a paid one is sent, by this guest, since this phone last saw it. A lapsed one is not.
    if (code === "not_paying" && !now) {
      await reread;
      const sent = held?.token === table ? held.lastSent : null;
      if (before && sent && sameGuest(sent.by, held?.you) && sent.at !== before.lastSent?.at) return { kind: "paid", order: null };
    }
    // Let go with its bank still at work, the cart waits no more: the order does, and pressing again cannot stop it.
    const atBank = code === "not_paying" && held?.token === table && held.paymentAtBank;
    return { kind: "kept", why: atBank ? "bank" : whyNotStopped(error), ended };
  }
}

/** While the shop says a bank is still working, the cart is read again this often. */
export const BANK_AGAIN_MS = 30_000;

/**
 * The line on the bill that a bank is still working goes with the shop's word.
 * That comes on the live channel, and with the channel down nothing else would
 * bring it, so the cart is asked for while the line is up (DAN-211, text 05).
 */
export function useAskWhileAtBank(token: string | null, atBank: boolean) {
  useEffect(() => {
    if (!token || !atBank) return;
    const again = window.setInterval(() => {
      if (document.visibilityState !== "hidden") void reloadTableCart(token).catch(() => undefined);
    }, BANK_AGAIN_MS);
    return () => window.clearInterval(again);
  }, [token, atBank]);
}

/** Reads the cart again: after a send that was refused, say. */
export function reloadTableCart(token: string): Promise<void> {
  return inTurn(() => refresh(token)).then(() => undefined);
}
