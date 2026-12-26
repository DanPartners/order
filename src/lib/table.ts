"use client";

import { useSyncExternalStore } from "react";
import { apiBase, call, shopName } from "./api";
import { ApiError } from "./api-error";
import { entryNow } from "./history-back";
import { loadErrorKey, type CopyKey } from "./i18n";
import { live } from "./live";
import { shopKey } from "./site";
import { clearSitting } from "./sitting";
import { askWithoutReason, cartFields } from "./table-cart";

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
 * Kept for this browser tab only (sessionStorage), per shop, as one browser
 * origin serves every shop. The table is followed live: once it is paid or
 * closed the phone goes back to the first screen.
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

function keepLeft(seat: Seat | null) {
  left = seat;
  keep(LEFT_KEY, seat ? JSON.stringify(seat) : null);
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

/** Sits the phone at a table, or (null) takes it away. */
export function setSeat(seat: Seat | null) {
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

/** "Not at a table? Order for collection": the seat is put down, and kept to go back to (DAN-274). */
export function leaveSeat() {
  const seat = read();
  if (!seat) return;
  keepLeft(seat);
  setSeat(null);
}

/** "Back to table 1": the same seat again. Had its table closed meanwhile, following it says so, and only a scan sits the phone down. */
export function backToLeftSeat() {
  const seat = leftSeat();
  if (seat) setSeat(seat);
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
 * key join it (or keep the seat this tab already has there); an old card's
 * `?table=` is set aside and said.
 */
export async function adoptTableFromAddress(search: string): Promise<void> {
  const found = tableInAddress(search);
  if (!found) return;
  if (found.kind === "old") {
    // A phone already at a table stays there; any other is told to scan the new code.
    if (!read()) setTableNotice("old_link");
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${withoutOldTable(window.location.search)}${window.location.hash}`);
    return;
  }
  // An entry of the history may still have the address of a table that closed under this phone (DAN-274).
  if (linkOf(found.table, found.key) === readClosedLink()) return dropClosedTableFromAddress();
  const seat = read();
  if (seat && seat.tableId === found.table && seat.key === found.key) return;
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
export type PublicTable = { name: string; status: TableStatus; callable?: unknown; calls?: unknown; you?: unknown; cart?: unknown };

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
    stop = live<{ table: PublicTable }>({
      base,
      params: { shop },
      query: `subscription Table($token: String!) { table(token: $token) { name status callable calls { kind at seenAt } ${fields} } }`,
      variables: { token },
      onData: ({ table }) => {
        if (table.status === "closed") close();
        else handlers.onData(table);
      },
      onDone: close,
      onRefused: (code) => {
        if (code === "table_closed") close();
        // A cloud from before the reason a dish came off (DAN-261) refuses the whole channel: asked once more without it.
        else if (code === "error" && fields.includes(" reason }")) {
          askWithoutReason();
          subscribe();
        }
      },
    });
  };
  subscribe();
  return () => stop();
}

/** The table as the shop says it is now, for the phone at it with `token`. */
export function seatNow(token: string, table: PublicTable) {
  const seat = read();
  if (!seat || seat.token !== token) return;
  if (table.status === "closed") return seatClosed();
  if (seat.name !== table.name || seat.status !== table.status) setSeat({ ...seat, name: table.name, status: table.status });
}

/** The table closed under the phone: it is no longer at it, and is told why. The sitting's dishes go with it. */
export function seatClosed() {
  const seat = read();
  clearSitting(seat?.token ?? null);
  if (seat?.key) keepClosedLink(linkOf(seat.tableId, seat.key));
  keepLeft(null);
  setSeat(null);
  setTableNotice("closed");
  dropClosedTableFromAddress();
}
