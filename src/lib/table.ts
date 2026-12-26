"use client";

import { useSyncExternalStore } from "react";
import { apiBase, call, shopName } from "./api";
import { ApiError, unknownField } from "./api-error";
import { entryNow } from "./history-back";
import { loadErrorKey, type CopyKey } from "./i18n";
import { live } from "./live";
import { shopKey, sitePath } from "./site";
import { clearSitting } from "./sitting";
import { askForLess, cartFields, namesCartField } from "./table-cart";

/**
 * The table a guest is sitting at (RK, 8 Dec 2026, DAN-130).
 *
 * Each table's QR card opens `/t/<code>`: the site joins the table with the
 * code and the shop's Dan cloud answers with a token for this phone, the
 * table's name and its key now. The address then becomes `/?t=<table>&k=<key>`,
 * so a link or screenshot taken from it stops working once the shop gives
 * the table a new key, while the printed card keeps working. Orders at the
 * table carry the phone's token, never the table's name: a typed `?table=3`
 * orders nothing.
 *
 * The seat is the tab's own (sessionStorage), per shop, as one browser origin
 * serves every shop. The browser keeps its token too (localStorage), so that a
 * phone whose page was shut sits where it sat while its table is open (DAN-211,
 * text 60): the shop is asked before it is used again. The table is followed
 * live: once it is paid or closed the phone goes back to the first screen.
 *
 * A demo shop has no card to scan (RK, 17 Dec 2026): the cloud seats the
 * visitor at a table nobody is at (`joinDemoTable`). That seat has no key,
 * so the address stays as it is and there is no link to pass on.
 */

export type TableStatus = "open" | "paying" | "closed";

/** The table this phone joined: its token, the table's id, key and name, and how it is now. The key is empty at a table a demo seated the phone at. */
export type Seat = { token: string; tableId: string; key: string; name: string; status: TableStatus };

/**
 * Why the phone is not at a table, said on the menu: the table closed, an old
 * `?table=` link, a code or key that is not the table's now, or the cloud's
 * own refusal (`table_off`, `table_full`, `rate_limited` and the like).
 */
export type TableNotice = "closed" | "old_link" | "table_code_old" | "table_not_open" | string;

const KEY = "dan.customer.seat";
const NOTICE_KEY = "dan.customer.table-notice";
const CODE_KEY = "dan.customer.table-code";
const listeners = new Set<() => void>();
let cache: Seat | null | undefined;
let notice: TableNotice | null | undefined;
let untried: string | null | undefined;

const tell = () => {
  for (const listener of listeners) listener();
};

/** A seat as kept, or null if it is not one. */
export function seatFrom(value: unknown): Seat | null {
  if (!value || typeof value !== "object") return null;
  const seat = value as Record<string, unknown>;
  const text = (key: string, max: number) => (typeof seat[key] === "string" && seat[key].length > 0 && seat[key].length <= max ? (seat[key] as string) : null);
  const token = text("token", 128);
  const tableId = text("tableId", 64);
  // Empty at a table a demo seated the phone at: there is no link to it.
  const key = seat.key === "" ? "" : text("key", 128);
  const name = text("name", 40);
  const status = seat.status === "open" || seat.status === "paying" ? seat.status : null;
  return token && tableId && key !== null && name && status ? { token, tableId, key, name, status } : null;
}

function read(): Seat | null {
  if (cache !== undefined) return cache;
  try {
    const raw = window.sessionStorage.getItem(shopKey(KEY));
    cache = raw ? seatFrom(JSON.parse(raw)) : null;
  } catch {
    cache = null;
  }
  return cache;
}

/** The seat as it is now, for what is not a screen. */
export const heldSeat = (): Seat | null => read();

function readNotice(): TableNotice | null {
  if (notice !== undefined) return notice;
  try {
    const kept = window.sessionStorage.getItem(shopKey(NOTICE_KEY));
    notice = kept && /^[a-z_]{1,40}$/.test(kept) ? kept : null;
  } catch {
    notice = null;
  }
  return notice;
}

/** Refusals that may pass: the same table is worth another try. */
const MAY_PASS = ["table_not_open", "rate_limited", "unreachable", "error"];

function keepNotice(value: TableNotice | null, code: string | null) {
  notice = value;
  untried = value && MAY_PASS.includes(value) ? code : null;
  try {
    if (untried) window.sessionStorage.setItem(shopKey(CODE_KEY), untried);
    else window.sessionStorage.removeItem(shopKey(CODE_KEY));
    if (value) window.sessionStorage.setItem(shopKey(NOTICE_KEY), value);
    else window.sessionStorage.removeItem(shopKey(NOTICE_KEY));
  } catch {
    // Kept in memory for this visit.
  }
}

const KEPT_KEY = "dan.customer.seat-kept";
/** The tables this tab's phone left, or was moved from. An older link to one does not sit it there again: a scan does. */
const GONE_KEY = "dan.customer.tables-left";

const tableIds = (value: unknown): string[] => (Array.isArray(value) ? value.filter((id): id is string => typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id)).slice(-10) : []);

function goneHere(): string[] {
  try {
    return tableIds(JSON.parse(window.sessionStorage.getItem(shopKey(GONE_KEY)) ?? "[]"));
  } catch {
    return [];
  }
}

function keepGone(tables: string[]) {
  try {
    if (tables.length > 0) window.sessionStorage.setItem(shopKey(GONE_KEY), JSON.stringify(tables.slice(-10)));
    else window.sessionStorage.removeItem(shopKey(GONE_KEY));
  } catch {
    // Not remembered without storage.
  }
}

const noteGone = (tableId: string) => keepGone([...goneHere().filter((id) => id !== tableId), tableId]);

/** How long the browser keeps a seat from when it was first taken. No meal is longer, and a table left open by mistake is not sat at from home the next day. */
export const KEPT_MS = 12 * 60 * 60 * 1000;

/**
 * What the browser keeps of a seat: the phone's token there, the table, and
 * the code of the card it sits by, and the tables its party was moved from.
 * Not the table's key: the shop gives that again to the token while the table
 * is open.
 */
export type KeptSeat = { token: string; tableId: string; name: string; code: string | null; left: string[]; at: number };

/** A kept seat, or null if it is not one or is too old. */
export function keptFrom(value: unknown, now: number): KeptSeat | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const seat = seatFrom({ token: raw.token, tableId: raw.tableId, name: raw.name, key: "", status: "open" });
  if (!seat || typeof raw.at !== "number" || !(now - raw.at < KEPT_MS)) return null;
  return { token: seat.token, tableId: seat.tableId, name: seat.name, code: typeof raw.code === "string" ? tableCode(raw.code) : null, left: tableIds(raw.left), at: raw.at };
}

function writeKept(kept: KeptSeat | null) {
  try {
    if (kept) window.localStorage.setItem(shopKey(KEPT_KEY), JSON.stringify(kept));
    else window.localStorage.removeItem(shopKey(KEPT_KEY));
  } catch {
    // The seat is the tab's alone then, as before.
  }
}

function keptSeat(): KeptSeat | null {
  try {
    const raw = window.localStorage.getItem(shopKey(KEPT_KEY));
    const kept = raw ? keptFrom(JSON.parse(raw), Date.now()) : null;
    if (raw && !kept) writeKept(null);
    return kept;
  } catch {
    return null;
  }
}

/** Keeps a seat this phone has just taken. A demo's has no card and no key, and is not kept. */
function keepSeat(seat: Seat) {
  if (!seat.key) return;
  const was = keptSeat();
  const same = was?.token === seat.token ? was : null;
  const left = (same?.left ?? []).filter((id) => id !== seat.tableId);
  writeKept({ token: seat.token, tableId: seat.tableId, name: seat.name, code: same?.code ?? null, left, at: same?.at ?? Date.now() });
}

/** What the shop says of the kept seat now. Never brings back one that was given up. */
function updateKept(token: string, patch: { tableId?: string; name?: string; code?: string | null }) {
  const kept = keptSeat();
  if (kept?.token !== token) return;
  const tableId = patch.tableId ?? kept.tableId;
  const left = tableId === kept.tableId ? kept.left : [...kept.left, kept.tableId].filter((id) => id !== tableId);
  writeKept({ ...kept, tableId, name: patch.name ?? kept.name, code: patch.code ?? kept.code, left });
}

/** Forgets the kept seat: the one with this token, or whichever it is. */
function forgetKept(token?: string) {
  if (!token || keptSeat()?.token === token) writeKept(null);
}

/** The link of a sitting that closed under this phone: it does not sit the phone down again, only a scan does (DAN-274). */
const CLOSED_KEY = "dan.customer.table-closed";
/** The seat "Not at a table?" put down, to go back to (DAN-274). */
const LEFT_KEY = "dan.customer.seat-left";

let closedLink: string | null | undefined;
let left: Seat | null | undefined;

const linkOf = (table: string, key: string) => `${table}.${key}`;

function keep(name: string, value: string | null) {
  try {
    if (value) window.sessionStorage.setItem(shopKey(name), value);
    else window.sessionStorage.removeItem(shopKey(name));
  } catch {
    // Kept in memory for this visit.
  }
}

function kept(name: string): string | null {
  try {
    return window.sessionStorage.getItem(shopKey(name));
  } catch {
    return null;
  }
}

function keepClosedLink(link: string | null) {
  closedLink = link;
  keep(CLOSED_KEY, link);
}

function readClosedLink(): string | null {
  if (closedLink === undefined) closedLink = kept(CLOSED_KEY);
  return closedLink;
}

function keepLeft(seat: Seat | null, browsers: KeptSeat | null = null) {
  left = seat;
  keep(LEFT_KEY, seat ? JSON.stringify({ ...seat, browsers }) : null);
}

/** What the browser had kept of the seat that was put down: its card, and when it was first taken. */
function leftKept(token: string): KeptSeat | null {
  try {
    const was = keptFrom((JSON.parse(kept(LEFT_KEY) ?? "null") as { browsers?: unknown } | null)?.browsers, Date.now());
    return was?.token === token ? was : null;
  } catch {
    return null;
  }
}

/** The seat "Not at a table?" put down, while the phone is at none. */
export function leftSeat(): Seat | null {
  if (left === undefined) {
    try {
      const raw = kept(LEFT_KEY);
      left = raw ? seatFrom(JSON.parse(raw)) : null;
    } catch {
      left = null;
    }
  }
  return left;
}

/** Sits the phone at a table, or (null) takes it out of this tab's seat. */
export function setSeat(seat: Seat | null) {
  writeSeat(seat);
  if (!cache) return;
  const at = cache.tableId;
  keepGone(goneHere().filter((id) => id !== at));
  keepSeat(cache);
}

function writeSeat(seat: Seat | null) {
  cache = seat && seat.status !== "closed" ? seat : null;
  try {
    if (cache) window.sessionStorage.setItem(shopKey(KEY), JSON.stringify(cache));
    else window.sessionStorage.removeItem(shopKey(KEY));
  } catch {
    // Kept in memory for this visit.
  }
  if (cache) {
    keepNotice(null, null);
    keepLeft(null);
    keepClosedLink(null);
  }
  tell();
}

/**
 * Says why the phone is not at a table, or (null) stops saying it. Kept for
 * this tab, like the seat. `code`: the card that was scanned, kept with a
 * refusal that may pass, so that "Try again" has the table to try (DAN-260).
 */
export function setTableNotice(value: TableNotice | null, code: string | null = null) {
  keepNotice(value, code);
  tell();
}

/**
 * Where "Try again" beside the notice can try the table again: the address of
 * the card that was scanned, the link that is in the address already, or null
 * where another try would not help or has nothing to try.
 */
export function tableToTry(value: TableNotice, search: string): { card: string } | "link" | null {
  if (!MAY_PASS.includes(value)) return null;
  if (untried === undefined) {
    try {
      untried = tableCode(window.sessionStorage.getItem(shopKey(CODE_KEY)));
    } catch {
      untried = null;
    }
  }
  if (untried) return { card: `/t/${untried}` };
  return tableInAddress(search)?.kind === "link" ? "link" : null;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSeat(): Seat | null {
  return useSyncExternalStore(subscribe, () => (typeof window === "undefined" ? null : read()), () => null);
}

/** The table's name while the phone is at one. */
export function useTable(): string | null {
  return useSeat()?.name ?? null;
}

export function useTableNotice(): TableNotice | null {
  return useSyncExternalStore(subscribe, () => (typeof window === "undefined" ? null : readNotice()), () => null);
}

export function useLeftSeat(): Seat | null {
  return useSyncExternalStore(subscribe, () => (typeof window === "undefined" ? null : leftSeat()), () => null);
}

/**
 * Whether the phone is at no table because the one it was at closed (DAN-274). `before`: a table did close under this
 * phone and it has not sat down since, so a card it scanned after, and the shop refused, leaves it as it was.
 */
export const closedUnder = (notice: TableNotice | null, seated: boolean, before = false): boolean =>
  !seated && notice !== null && (before || notice === "closed" || notice === "table_closed");

/** The same, of this phone as it is now. */
export const closedNow = (): boolean => closedUnder(readNotice(), read() !== null, readClosedLink() !== null);

export function useTableClosed(): boolean {
  return useSyncExternalStore(subscribe, () => (typeof window === "undefined" ? false : closedNow()), () => false);
}

/**
 * A table's guest is in the shop: where the words would have them telephone it, or order later, they are told to ask a
 * member of staff (DAN-274). Dan closes a shop with no dashboard open, and its tables stay taken (DAN-275).
 */
export function tableWords(key: CopyKey, atTable: boolean): CopyKey {
  if (atTable && key === "notTakingOrders") return "notTakingOrdersTable";
  if (atTable && key === "shopClosedNow") return "shopClosedNowTable";
  return key;
}

/**
 * The line a notice shows. A demo has no code to scan (RK, 17 Dec 2026): a
 * demo's table that closed says so, and points at the button below where the
 * menu offers one (`offered`). Any other shop, and any other notice, keeps
 * its own line.
 */
export function tableNoticeCopy(value: TableNotice, demo: boolean, offered: boolean): CopyKey {
  // A card was scanned while the shop takes no orders, and the guest went to look at the menu (DAN-211, text 60).
  if (value === "shop_not_open") return "tableScanWhenOpen";
  const key = tableWords(loadErrorKey(value), true);
  if (!demo || key !== "tableClosed") return key;
  return offered ? "demoTableClosedSit" : "demoTableClosed";
}

/**
 * How long a phone waits before it asks again whether staff have opened its
 * table, `waitedMs` after it began to: 30 seconds for the first ten minutes,
 * then a minute, and never longer, so that it gets in soon after (DAN-260).
 */
export const nextTableTry = (waitedMs: number): number => (waitedMs < 10 * 60_000 ? 30_000 : 60_000);

/** Why the page a card opened has not sat the phone down yet, and may (DAN-211, text 60). */
export type SeatWait = "staff" | "failed" | "busy" | "closed";

/**
 * How long until it asks again by itself, after `tries` answers of one kind
 * over `waitedMs`. A shop that could not be reached: after 5 seconds, 15 more,
 * then every 30. Too many asking from this Wi-Fi: once a minute. Staff to open
 * the table, or the shop to take orders: as `nextTableTry`.
 */
export function nextSeatTry(why: SeatWait, tries: number, waitedMs: number): number {
  if (why === "busy") return 60_000;
  if (why === "failed") return [5_000, 15_000][tries - 1] ?? 30_000;
  return nextTableTry(waitedMs);
}

/** A table's code as printed on its card: 8 letters and digits. */
export function tableCode(value: string | null | undefined): string | null {
  const tidy = (value ?? "").trim().toLowerCase();
  return /^[a-z0-9]{6,16}$/.test(tidy) ? tidy : null;
}

type Joined = { token: string; tableId: string; name: string; key: string; status: TableStatus };

const JOIN = "mutation Join($code: String, $table: String, $key: String) { joinTable(code: $code, table: $table, key: $key) { token tableId name key status } }";

/** Joins a table with its card's code, or with a link's table and key. */
export async function joinTable(entry: { code: string } | { table: string; key: string }): Promise<Seat> {
  const data = await call<{ joinTable: Joined }>(JOIN, entry);
  const joined = data.joinTable;
  const seat = seatFrom({ ...joined });
  if (!seat) throw new ApiError("error", "The shop could not do that.");
  return seat;
}

const JOIN_DEMO = "mutation JoinDemo { joinDemoTable { token tableId name key status } }";

/**
 * Sits the phone at a table of a demo shop that nobody is at (RK, 17 Dec
 * 2026). The cloud refuses any shop that is not a demo, and says when every
 * table is taken (`demo_tables_full`).
 */
export async function joinDemoTable(): Promise<Seat> {
  const data = await call<{ joinDemoTable: Joined }>(JOIN_DEMO);
  const seat = seatFrom({ ...data.joinDemoTable });
  if (!seat) throw new ApiError("error", "The shop could not do that.");
  return seat;
}

/** The address a joined table's page is at: `/?t=<table>&k=<key>`. */
export function seatAddress(seat: Pick<Seat, "tableId" | "key">): string {
  return `/?${new URLSearchParams({ t: seat.tableId, k: seat.key }).toString()}`;
}

/**
 * What the address says about a table: a link the site made (`t` and `k`), an
 * old card's `?table=`, or nothing.
 */
export function tableInAddress(search: string): { kind: "link"; table: string; key: string } | { kind: "old" } | null {
  const params = new URLSearchParams(search);
  const table = params.get("t")?.trim() ?? "";
  const key = params.get("k")?.trim() ?? "";
  if (/^[A-Za-z0-9_-]{1,64}$/.test(table) && /^[A-Za-z0-9]{16,128}$/.test(key)) return { kind: "link", table, key };
  return params.has("table") ? { kind: "old" } : null;
}

/** The address without an old card's `table`, the rest as given. */
export function withoutOldTable(search: string): string {
  const params = new URLSearchParams(search);
  params.delete("table");
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}

/** Fields of a table that are newer than the rest (DAN-211, text 52): where it is, and its key and card code now. */
let asksWhere = true;
const whereFields = () => (asksWhere ? " tableId key code" : "");

type Now = { name: string; status: TableStatus; tableId?: string; key?: string | null; code?: string | null };

/** The shop, asked about a seat by its token: the table as it is now, "gone" once it is closed or not known, or null where it cannot be asked. */
async function askSeat(token: string): Promise<Now | "gone" | null> {
  const ask = () => call<{ table: Now | null }>(`query Seat($token: String!) { table(token: $token) { name status${whereFields()} } }`, { token });
  try {
    let data;
    try {
      data = await ask();
    } catch (error) {
      if (!asksWhere || !unknownField(error)) throw error;
      asksWhere = false;
      data = await ask();
    }
    return data.table && data.table.status !== "closed" ? data.table : "gone";
  } catch (error) {
    return error instanceof ApiError && error.code === "table_closed" ? "gone" : null;
  }
}

/** The seat of a token, as the shop's answer has it. What an older cloud does not say stays as it was kept. */
const seatWith = (was: { token: string; tableId: string; key?: string }, now: Now): Seat | null =>
  seatFrom({ token: was.token, tableId: now.tableId ?? was.tableId, key: now.key ?? was.key ?? "", name: now.name, status: now.status });

/**
 * What a scanned card sits the phone at (DAN-211, text 60): the seat it has
 * there already, asked of the shop first, or a new one. A seat whose table has
 * closed is forgotten. One at another table than the card's stands until the
 * new one is taken. Where the shop cannot be asked, nothing is forgotten and
 * nothing joined.
 */
export async function seatAtCard(code: string): Promise<Seat> {
  const tab = read();
  const kept = keptSeat();
  const had = [tab ? { ...tab, code: kept?.token === tab.token ? kept.code : null } : null, kept && kept.token !== tab?.token ? { ...kept, key: "" } : null];
  for (const was of had) {
    if (!was) continue;
    const now = await askSeat(was.token);
    if (now === null) throw new ApiError("unreachable", "The shop could not be reached.");
    if (now === "gone") {
      clearSitting(was.token);
      forgetKept(was.token);
      if (read()?.token === was.token) writeSeat(null);
      continue;
    }
    if ((now.code !== undefined ? now.code : was.code) !== code) continue;
    const seat = seatWith(was, now);
    if (!seat) continue;
    // Moved there, and this is the first the phone hears of it.
    if (seat.tableId !== was.tableId) {
      noteGone(was.tableId);
      updateKept(was.token, { tableId: seat.tableId, name: seat.name, code });
    }
    return seat;
  }
  return joinTable({ code });
}

/** Keeps the card a seat was taken with. */
export const keepCard = (token: string, code: string) => updateKept(token, { code });

/**
 * A page opened in a new tab, or after it was shut, by a phone that has a seat
 * (DAN-211, text 60): the shop is asked, and it sits there again while the
 * table is open. A table closed meanwhile is forgotten without a word. Where
 * the shop cannot be asked the phone sits, and following the table will tell.
 */
export async function restoreSeat(): Promise<void> {
  // A tab that put its seat down stays with collection, whatever another tab kept since.
  if (read() || leftSeat()) return;
  const kept = keptSeat();
  if (!kept) return;
  const now = await askSeat(kept.token);
  // Seated, or given up, while the shop was asked.
  if (read() || keptSeat()?.token !== kept.token) return;
  if (now === "gone") return forgetKept(kept.token);
  const seat = seatWith(kept, now ?? { name: kept.name, status: "open" });
  if (!seat) return;
  const moved = seat.tableId !== kept.tableId;
  if (moved) {
    noteGone(kept.tableId);
    updateKept(kept.token, { tableId: seat.tableId, name: seat.name, code: now?.code });
  }
  setSeat(seat);
  if (moved) sayMoved(seat.name);
}

/** Takes the table out of the page's address, with only what the site keeps in the history's entry, so that the framework hears of the new one. */
function setTableInAddress(seat: Pick<Seat, "tableId" | "key"> | null) {
  if (typeof window === "undefined") return;
  const params = new URLSearchParams(window.location.search);
  if (seat) {
    params.set("t", seat.tableId);
    params.set("k", seat.key);
  } else {
    params.delete("t");
    params.delete("k");
  }
  const rest = params.toString();
  window.history.replaceState(entryNow(), "", `${window.location.pathname}${rest ? `?${rest}` : ""}${window.location.hash}`);
}

/**
 * Back at an older entry of the history, whose address is of a table the phone
 * was moved from: the address takes the table it is at (DAN-211, text 52).
 */
export function mendAddress() {
  const found = tableInAddress(window.location.search);
  const seat = read();
  if (found?.kind !== "link" || !seat?.key || found.table === seat.tableId) return;
  if (goneHere().includes(found.table) || keptSeat()?.left.includes(found.table)) setTableInAddress(seat);
}

/**
 * The seat given up (DAN-211, text 60): the browser forgets it, and the table
 * leaves the address, so that a reload does not sit the phone down again.
 */
export function dropSeat() {
  const seat = read();
  if (seat) noteGone(seat.tableId);
  forgetKept();
  if (typeof window !== "undefined" && tableInAddress(window.location.search)?.kind === "link") setTableInAddress(null);
  setSeat(null);
}

/** "Not at a table? Order for collection": the seat is given up, and this tab can go back to it (DAN-274). */
export function leaveSeat() {
  const seat = read();
  if (seat) keepLeft(seat, keptSeat());
  dropSeat();
}

/** "Back to table 1": the same seat again. Had its table closed meanwhile, following it says so, and only a scan sits the phone down. */
export function backToLeftSeat() {
  const seat = leftSeat();
  if (!seat) return;
  const was = leftKept(seat.token);
  if (was) writeKept(was);
  setSeat(seat);
}

let movedTo: string | null = null;

/** The party was moved to the table named so (DAN-211, text 52), or, with null, the guest has read that. */
export function sayMoved(name: string | null) {
  movedTo = name;
  tell();
}

export function useMovedTo(): string | null {
  return useSyncExternalStore(subscribe, () => movedTo, () => null);
}

/**
 * Takes a closed table's number and key out of the page's address (DAN-274), so that loading the page again does not
 * sit the phone down there.
 */
export function dropClosedTableFromAddress() {
  const found = tableInAddress(window.location.search);
  if (found?.kind !== "link" || linkOf(found.table, found.key) !== readClosedLink()) return;
  const params = new URLSearchParams(window.location.search);
  params.delete("t");
  params.delete("k");
  const rest = params.toString();
  // With only what the site keeps in the entry: the framework then hears of the new address, and does not put the old one back.
  window.history.replaceState(entryNow(), "", `${window.location.pathname}${rest ? `?${rest}` : ""}${window.location.hash}`);
}

/**
 * Takes the table from the address when the menu opens: a link's table and
 * key join it (or keep the seat this phone already has there); an old card's
 * `?table=` is set aside and said. With no table in the address, a phone that
 * has a seat sits there again.
 */
export async function adoptTableFromAddress(search: string): Promise<void> {
  const found = tableInAddress(search);
  if (!found) return restoreSeat();
  if (found.kind === "old") {
    await restoreSeat();
    // A phone already at a table stays there; any other is told to scan the new code.
    if (!read()) setTableNotice("old_link");
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${withoutOldTable(window.location.search)}${window.location.hash}`);
    return;
  }
  // An entry of the history may still have the address of a table that closed under this phone (DAN-274).
  if (linkOf(found.table, found.key) === readClosedLink()) return dropClosedTableFromAddress();
  const seat = read();
  if (seat && seat.tableId === found.table && (seat.key === found.key || !seat.key)) return;
  // A link of the table this browser has a seat at, or of one it left or was moved from (an older entry of the
  // history, say): the seat it has, and never a new guest at the table behind it (DAN-211, texts 60 and 52).
  const kept = keptSeat();
  const gone = goneHere().includes(found.table) || Boolean(kept?.left.includes(found.table));
  if (gone || (!seat && kept?.tableId === found.table)) {
    await restoreSeat();
    const at = read();
    // Its table closed while the page was shut: as one that closed under the phone, only a scan sits it down (DAN-274).
    if (!at && !gone && !keptSeat()) {
      keepClosedLink(linkOf(found.table, found.key));
      setTableNotice("closed");
      return dropClosedTableFromAddress();
    }
    if (at?.key) return setTableInAddress(at);
    if (at || gone) return gone ? setTableInAddress(null) : undefined;
  }
  try {
    setSeat(await joinTable({ table: found.table, key: found.key }));
  } catch (error) {
    setSeat(null);
    setTableNotice(error instanceof ApiError ? error.code : "error");
  }
}

/**
 * The table as the shop says it is now, for the phone that joined it, with
 * what it can call staff for (DAN-132, see `calls.ts`), who the phone is
 * there and the table's shared cart (DAN-136, see `table-cart.ts`).
 */
export type PublicTable = { name: string; status: TableStatus; tableId?: string; key?: string | null; code?: string | null; callable?: unknown; calls?: unknown; you?: unknown; cart?: unknown };

/**
 * Follows the phone's table over the shop's live channel: its name, whether
 * it is open, paying or closed, its calls to staff, and its shared cart.
 * `onClosed` once it
 * has closed (paid, closed by staff, moved, or a new key), or the shop no
 * longer knows the phone. Returns a function that stops following.
 */
export function followTable(token: string, handlers: { onData: (table: PublicTable) => void; onClosed: () => void }): () => void {
  const shop = shopName();
  const base = apiBase();
  if (!base || !shop) return () => undefined;
  let ended = false;
  const close = () => {
    if (ended) return;
    ended = true;
    handlers.onClosed();
  };
  let stop = () => {};
  const subscribe = () => {
    const fields = cartFields();
    const where = whereFields();
    stop = live<{ table: PublicTable }>({
      base,
      params: { shop },
      query: `subscription Table($token: String!) { table(token: $token) { name status${where} callable calls { kind at seenAt } ${fields} } }`,
      variables: { token },
      onData: ({ table }) => {
        if (table.status === "closed") close();
        else handlers.onData(table);
      },
      onDone: close,
      onRefused: (code, message) => {
        if (code === "table_closed") close();
        // A cloud from before a newer field refuses the whole channel: asked once more for less. A field of the cart that it
        // names (DAN-261; DAN-211, text 81) goes by itself. Else the newest first: the code and the charges (text 83), then
        // where the table is (text 52), then why a dish came off (DAN-261).
        // Words that are about something else change nothing that is asked.
        else if (code !== "error" || (message !== undefined && !message.startsWith("Unknown field"))) return;
        else if (where && !namesCartField(message) && !fields.includes(" addonsSet ")) {
          asksWhere = false;
          subscribe();
        } else if (askForLess(fields, message)) subscribe();
      },
    });
  };
  subscribe();
  return () => stop();
}

/**
 * The table as the shop says it is now, for the phone at it with `token`. A
 * table id that is not the seat's means the shop has moved the party (DAN-211,
 * text 52): the seat and the address take the new table, and the guest is told.
 * This is the shop's answer to the phone's own token, and nothing else moves it.
 */
export function seatNow(token: string, table: PublicTable) {
  const seat = read();
  if (!seat || seat.token !== token) return;
  if (table.status === "closed") return seatClosed();
  const tableId = table.tableId ?? seat.tableId;
  const moved = tableId !== seat.tableId;
  // The old table's key is nothing at the new one.
  const key = table.key ?? (moved ? "" : seat.key);
  if (moved || seat.key !== key || seat.name !== table.name || seat.status !== table.status) writeSeat(seatFrom({ token, tableId, key, name: table.name, status: table.status }) ?? seat);
  updateKept(token, { tableId, name: table.name, code: table.code });
  if (!moved) return;
  noteGone(seat.tableId);
  keepGone(goneHere().filter((id) => id !== tableId));
  sayMoved(table.name);
  if (typeof window === "undefined" || !key) return;
  // In the address, so that a reload stays here: on the menu, or wherever the old table stands in it.
  const home = window.location.pathname.replace(/\/$/, "") === sitePath("/").replace(/\/$/, "");
  if (home || tableInAddress(window.location.search)?.kind === "link") setTableInAddress({ tableId, key });
}

/** The table closed under the phone: it is no longer at it, and is told why. The sitting's dishes go with it. */
export function seatClosed() {
  const seat = read();
  clearSitting(seat?.token ?? null);
  if (seat) forgetKept(seat.token);
  // A seat taken while the shop could not be asked has no key yet: the address has the one it was sat down by.
  const found = seat && typeof window !== "undefined" ? tableInAddress(window.location.search) : null;
  const key = seat?.key || (found?.kind === "link" && found.table === seat?.tableId ? found.key : "");
  if (seat && key) keepClosedLink(linkOf(seat.tableId, key));
  keepLeft(null);
  movedTo = null;
  setSeat(null);
  setTableNotice("closed");
  dropClosedTableFromAddress();
}
