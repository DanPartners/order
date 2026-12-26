"use client";

import { useSyncExternalStore } from "react";
import { call } from "./api";

/**
 * Calls from a table (RK, 8 Dec 2026, DAN-132). A guest at a table, on Dan
 * Pro, taps Call staff for water, cutlery, napkins, someone to come over, or
 * the bill. Staff see it on the floor plan and tap Seen; the phone shows it
 * was seen. Asking for the bill only tells staff: the table keeps ordering
 * until staff print it. What can be called for comes from the shop's Dan
 * cloud with the table, live, and is kept in memory for this page only.
 */

export const CALL_KINDS = ["water", "cutlery", "napkins", "come_over", "bill"] as const;
export type CallKind = (typeof CALL_KINDS)[number];

/** The latest call of a kind from this table's phones, and when staff saw it. */
export type TableCall = { kind: CallKind; at: string; seenAt: string | null };

/** What the table can call for now, and its calls, for the phone with `token`. */
export type TableCalls = { token: string; callable: CallKind[]; calls: TableCall[] };

/** How long a call staff have seen still says so on the phone. */
export const SEEN_SHOWN_MS = 10 * 60_000;

/** How long a call waits unseen before the phone says to ask a person (DAN-211, text 54). */
export const UNANSWERED_MS = 5 * 60_000;

const listeners = new Set<() => void>();
let held: TableCalls | null = null;

const isKind = (value: unknown): value is CallKind => typeof value === "string" && (CALL_KINDS as readonly string[]).includes(value);

/** The cloud's answer, keeping only what this site knows. */
export function readCalls(token: string, table: { callable?: unknown; calls?: unknown }): TableCalls {
  const callable = Array.isArray(table.callable) ? table.callable.filter(isKind) : [];
  const calls = Array.isArray(table.calls)
    ? table.calls.flatMap((entry: unknown) => {
        const value = (entry ?? {}) as Record<string, unknown>;
        if (!isKind(value.kind) || typeof value.at !== "string") return [];
        return [{ kind: value.kind, at: value.at, seenAt: typeof value.seenAt === "string" ? value.seenAt : null }];
      })
    : [];
  return { token, callable, calls };
}

/** The table as the shop says it is now (from its live channel, or a call's answer). */
export function setTableCalls(token: string, table: { callable?: unknown; calls?: unknown }) {
  held = readCalls(token, table);
  for (const listener of listeners) listener();
}

/** Forgets the table's calls: the phone has left it. */
export function clearTableCalls() {
  if (!held) return;
  held = null;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The calls of the table this phone is at (`token`), or null until the shop has said. */
export function useTableCalls(token: string | null): TableCalls | null {
  const now = useSyncExternalStore(subscribe, () => held, () => null);
  return token && now?.token === token ? now : null;
}

const CALL = "mutation Call($token: String!, $kind: TableCallKind!) { callStaff(token: $token, kind: $kind) { callable calls { kind at seenAt } } }";

/** Calls staff for `kind` from the table. A call of that kind already waiting adds nothing. */
export async function callStaff(token: string, kind: CallKind): Promise<void> {
  const data = await call<{ callStaff: { callable: unknown; calls: unknown } }>(CALL, { token, kind });
  setTableCalls(token, data.callStaff);
}

/** Whether a call of `kind` is waiting for staff. */
export function waiting(calls: TableCall[], kind: CallKind): boolean {
  return calls.some((entry) => entry.kind === kind && entry.seenAt === null);
}

/** The calls to show under the button: waiting ones, and ones seen in the last ten minutes, in Dan's order. */
export function shownCalls(calls: TableCall[], now: number): TableCall[] {
  return CALL_KINDS.flatMap((kind) => calls.filter((entry) => entry.kind === kind)).filter((entry) => entry.seenAt === null || now - Date.parse(entry.seenAt) < SEEN_SHOWN_MS);
}

/** When the call that has waited longest has, or will have, gone unanswered; null while none is waiting. */
export function unansweredAt(calls: TableCall[]): number | null {
  const sent = calls.flatMap((entry) => (entry.seenAt === null ? [Date.parse(entry.at)] : [])).filter((at) => !Number.isNaN(at));
  return sent.length > 0 ? Math.min(...sent) + UNANSWERED_MS : null;
}

/** Whether a call has waited five minutes with nobody marking it as seen (DAN-211, text 54). */
export function unanswered(calls: TableCall[], now: number): boolean {
  const at = unansweredAt(calls);
  return at !== null && now >= at;
}

/**
 * What to say of a call the shop refused as off (`calls_off`), by what the table can still call for. The cloud says the
 * same of one call switched off as of all of them: its live list tells the two apart (DAN-211, text 26).
 */
export function callOffKey(refused: CallKind, callable: CallKind[]): "errCallOff" | "errCallsOff" {
  return callable.some((kind) => kind !== refused) ? "errCallOff" : "errCallsOff";
}
