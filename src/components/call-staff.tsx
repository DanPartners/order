"use client";

import { BellRing, Check } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ApiError } from "@/lib/api-error";
import { callOffKey, callStaff, shownCalls, unanswered, unansweredAt, useTableCalls, waiting, type CallKind, type TableCall } from "@/lib/calls";
import { errorKey, useI18n, type CopyKey } from "@/lib/i18n";
import { seatClosed } from "@/lib/table";
import { prefersStill } from "@/lib/use-media";
import { useOver } from "@/lib/use-over";
import { Collapse } from "@/stageshow/kit/motion/Collapse";
import { Roll } from "@/stageshow/kit/motion/Roll";
import { States } from "@/stageshow/kit/motion/States";
import { Spinner } from "@/stageshow/kit/parts/Spinner";
import { Button, CloseIcon, IconButton, Notice } from "./ui";

/** What a guest taps, and how a call reads under the button. */
const CHOICE: Record<CallKind, CopyKey> = { water: "callWater", cutlery: "callCutlery", napkins: "callNapkins", come_over: "callComeOver", bill: "callBill" };
const SAID: Record<CallKind, CopyKey> = { ...CHOICE, bill: "callBillShort" };

/**
 * Call staff (RK, 8 Dec 2026, DAN-132): for a phone at a table whose shop
 * takes calls (Dan Pro). The button opens a sheet with what the shop offers;
 * each call then reads "Sent" until staff tap Seen on the floor plan, and
 * "Staff have seen it" for ten minutes after. Nothing to type. A call nobody
 * has seen after five minutes puts one line under them: ask a member of staff
 * (DAN-211, text 54). An open sheet is the guest's to close: with nothing left
 * to call for, it says so (DAN-211, text 26).
 */
export function CallStaff({ token, dock = false }: { token: string; dock?: boolean }) {
  const { t } = useI18n();
  const calls = useTableCalls(token);
  const [open, setOpen] = useState(false);
  const [clock, setClock] = useState(() => Date.now());
  // A seen call stops showing after ten minutes, by itself.
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  // The line comes at the five-minute mark itself, not at the next half minute.
  const due = calls ? unansweredAt(calls.calls) : null;
  useEffect(() => {
    if (due === null) return;
    const timer = window.setTimeout(() => setClock(Math.max(Date.now(), due)), Math.max(0, due - Date.now()));
    return () => window.clearTimeout(timer);
  }, [due]);
  if (!calls) return null;
  const shown = shownCalls(calls.calls, clock);
  // Not while the sheet is open: it would go with the button, and come back by itself when calls are switched on again.
  if (calls.callable.length === 0 && shown.length === 0 && !open) return null;
  const button =
    calls.callable.length > 0 ? (
      <Button variant="line" onClick={() => setOpen(true)} data-testid="call-staff-open">
        <BellRing aria-hidden className="size-5" />
        {t("callStaff")}
      </Button>
    ) : null;
  const late = unanswered(calls.calls, clock);
  const status = (
    <div className={`min-w-0 ${dock && shown.length > 0 ? "rounded-tile bg-card px-4 py-2.5 shadow-float" : ""}`}>
      <div role="status" aria-live="polite">
        {shown.length > 0 ? (
          <ul className="flex flex-wrap gap-x-4 gap-y-1 type-hint" data-testid="call-staff-calls">
            {shown.map((entry) => (
              <li key={entry.kind} className={`flex items-center gap-1.5 transition-colors duration-300 ${entry.seenAt ? "text-ok" : "text-ink"}`} data-testid="call-staff-call" data-kind={entry.kind} data-seen={entry.seenAt ? "true" : "false"}>
                <States value={entry.seenAt ? "seen" : "sent"} states={{ sent: <span aria-hidden className="live-dot text-warn" />, seen: <Check aria-hidden className="size-4" /> }} />
                {/* Said whole to a screen reader, and once: while the words change, the old and the new are both on the page (DAN-303). */}
                <span className="sr-only">
                  {t(SAID[entry.kind])} · {t(entry.seenAt ? "callSeen" : "callSent")}
                </span>
                <span aria-hidden>
                  {t(SAID[entry.kind])} · <Roll variant="fade">{t(entry.seenAt ? "callSeen" : "callSent")}</Roll>
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {/* A region of its own, there before the line: it is read out once, and not again with every change to the calls. */}
      <div role="status" data-testid="call-unanswered-region">
        {late ? (
          <p className="mt-1.5 type-hint text-ink" data-testid="call-unanswered">
            {t("callUnanswered")}
          </p>
        ) : null}
      </div>
    </div>
  );
  return (
    <div className={dock ? "call-dock" : "mb-4 flex flex-wrap items-center gap-x-4 gap-y-2"} data-testid="call-staff" data-dock={dock ? "bottom" : "inline"} data-late={late ? "" : undefined}>
      {dock ? status : null}
      {button}
      {dock ? null : status}
      {open ? <CallSheet token={token} callable={calls.callable} calls={calls.calls} onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

/** The choices, as big buttons; the bill on its own at the foot. It closes once the call has gone. */
function CallSheet({ token, callable, calls, onClose }: { token: string; callable: CallKind[]; calls: TableCall[]; onClose: () => void }) {
  const { t } = useI18n();
  const titleId = useId();
  const [leaving, setLeaving] = useState(false);
  const [busy, setBusy] = useState<CallKind | null>(null);
  // A call refused as off is kept by its kind, and worded as the sheet is drawn: the live list may come after the refusal.
  const [failed, setFailed] = useState<{ key: CopyKey } | { off: CallKind } | null>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const told = useRef(onClose);
  useEffect(() => {
    told.current = onClose;
  }, [onClose]);

  useOver(sheet, true, () => document.querySelector<HTMLElement>('[data-testid="call-staff-open"]'));
  useEffect(() => {
    first.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") setLeaving(true);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  // Gone: the time its way out takes, then the button is told.
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => told.current(), prefersStill() ? 0 : 280);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  const ask = async (kind: CallKind) => {
    if (busy !== null) return;
    setBusy(kind);
    setFailed(null);
    try {
      await callStaff(token, kind);
      // It goes on turning as the sheet goes away: its words do not come back for a moment first.
      setLeaving(true);
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "error";
      // The table closed under the phone: it is no longer at it.
      if (code === "table_closed" || code === "table_code_old") {
        seatClosed();
        return;
      }
      setFailed(code === "calls_off" ? { off: kind } : { key: code === "rate_limited" ? "errCallsLimited" : errorKey(code) });
      setBusy(null);
    }
  };

  // Nothing left to call for (the owner switched calls off): the line under the title says so, and a refusal from a tap
  // made meanwhile has nothing left to say, now or when the choices return.
  const none = callable.length === 0;
  if (none && failed) setFailed(null);
  // The choices take the keyboard with them when they go: it moves to the cross, so it does not drop to the page behind.
  const head = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (none) head.current?.querySelector("button")?.focus();
  }, [none]);

  const small = callable.filter((kind) => kind !== "bill");
  const bill = callable.includes("bill");
  return createPortal(
    <div ref={sheet} className="fixed inset-0 z-[80]" role="dialog" aria-modal="true" aria-labelledby={titleId} data-leaving={leaving ? "" : undefined} inert={leaving ? true : undefined} data-testid="call-sheet">
      <div className="call-dim absolute inset-0 bg-black/45" onClick={() => setLeaving(true)} />
      <div className="call-sheet absolute inset-x-0 bottom-0 mx-auto max-w-[30rem] rounded-t-panel bg-card px-5 pt-5 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] shadow-float sm:bottom-6 sm:rounded-panel">
        <div ref={head} className="flex items-center justify-between gap-3">
          <h2 id={titleId} className="type-section">
            {t("callStaffTitle")}
          </h2>
          <IconButton label={t("close")} onClick={() => setLeaving(true)} data-testid="call-sheet-close">
            <CloseIcon />
          </IconButton>
        </div>
        {/* A region that was there before the sentence changed, so the change is read out. */}
        <p role="status" className="mt-1 type-hint text-ink-soft">
          {t(none ? "errCallsOff" : "callStaffHint")}
        </p>
        {small.length > 0 ? (
          <div className="mt-4 grid grid-cols-2 gap-2">
            {small.map((kind, at) => {
              const sent = waiting(calls, kind);
              return (
                <button
                  key={kind}
                  ref={at === 0 ? first : undefined}
                  type="button"
                  className="press [--press:0.98] flex min-h-[4.5rem] cursor-pointer flex-col items-center justify-center gap-0.5 tile px-3 text-center font-display text-[1.0625rem] leading-tight transition-colors duration-150 hover:bg-tint-3 disabled:cursor-not-allowed disabled:bg-tint-1 disabled:text-ink-soft"
                  // The one that was pressed turns while it is sent; the others wait for it.
                  disabled={(busy !== null && busy !== kind) || sent}
                  aria-busy={busy === kind || undefined}
                  aria-disabled={busy === kind || undefined}
                  onClick={() => void ask(kind)}
                  data-testid="call-choice"
                  data-kind={kind}
                >
                  <States
                    value={busy === kind && !sent ? "busy" : "idle"}
                    states={{
                      idle: (
                        <span className="flex flex-col items-center gap-0.5">
                          {t(CHOICE[kind])}
                          {sent ? <span className="font-sans text-sm text-ink-soft">{t("callSent")}</span> : null}
                        </span>
                      ),
                      busy: (
                        <>
                          <Spinner size={20} />
                          <span className="sr-only">{t("sending")}</span>
                        </>
                      ),
                    }}
                  />
                </button>
              );
            })}
          </div>
        ) : null}
        {bill ? (
          <div className="mt-4">
            <Button
              variant="accent"
              className="w-full"
              ref={small.length === 0 ? first : undefined}
              busy={busy === "bill" && !waiting(calls, "bill")}
              working={t("sending")}
              disabled={(busy !== null && busy !== "bill") || waiting(calls, "bill")}
              onClick={() => void ask("bill")}
              data-testid="call-choice"
              data-kind="bill"
            >
              {t("callBill")}
              {waiting(calls, "bill") ? <span className="font-sans text-sm">· {t("callSent")}</span> : null}
            </Button>
            <p className="mt-2 type-hint text-ink-soft">{t("callBillHint")}</p>
          </div>
        ) : null}
        <Collapse open={failed !== null}>
          {failed ? (
            <Notice tone="alert" className="mt-3" data-testid="call-failed">
              {t("off" in failed ? callOffKey(failed.off, callable) : failed.key)}
            </Notice>
          ) : null}
        </Collapse>
      </div>
    </div>,
    document.body,
  );
}
