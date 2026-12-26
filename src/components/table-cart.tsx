"use client";

import { useEffect, useRef, useState } from "react";
import { ApiError } from "@/lib/api-error";
import { orderLabel } from "@/lib/format";
import { errorKey, useI18n } from "@/lib/i18n";
import { guestLabel, MAX_NAME, nameTableGuest, sameGuest, sayWentThrough, useOthersDid, useWentThrough, type CartSent } from "@/lib/table-cart";
import type { TableGuest } from "@/lib/types";
import { useOrderBasket } from "@/lib/use-order-basket";
import { Collapse } from "@/stageshow/kit/motion/Collapse";
import { DetailsUse } from "./details-use";
import { Button, CloseIcon, Field, IconButton, LinkButton, Notice } from "./ui";

/**
 * Who this phone is at the table (DAN-136): "You are Guest 2", and a first
 * name to go by instead, up to 20 characters, which every phone at the
 * table then shows on the lines this guest added. It sits on the bill,
 * inside the checkout's form, so it is not a form of its own: Enter saves
 * the name, and never sends the order.
 */
export function TableGuestName({ token, you }: { token: string; you: TableGuest | null }) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  if (!you) return null;
  const label = guestLabel(you, t("guestN"));

  const open = () => {
    setName(you.name);
    setFailed(null);
    setEditing(true);
  };
  const save = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    try {
      await nameTableGuest(token, name);
      setEditing(false);
    } catch (error) {
      setFailed(error instanceof ApiError ? error.code : "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-2 mb-2 tile py-2 pr-2 pl-3.5" data-testid="table-guest">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="min-w-0 flex-1 basis-28 truncate">
          {t("youAre")} <strong className="font-display" data-testid="table-guest-name">{label}</strong>
        </p>
        {editing ? null : (
          <LinkButton className="shrink-0" onClick={open} data-testid="table-guest-edit">
            {t(you.name ? "changeName" : "addYourName")}
          </LinkButton>
        )}
      </div>
      <Collapse open={editing}>
        {editing ? (
          <div className="space-y-2 pt-2 pb-1">
            <Field
              id="table-guest-name"
              label={t("yourFirstName")}
              hint={t("yourFirstNameHint")}
              value={name}
              maxLength={MAX_NAME}
              autoComplete="given-name"
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                // Inside the checkout's form: Enter saves the name, and sends nothing.
                if (event.key === "Enter") {
                  event.preventDefault();
                  void save();
                }
                if (event.key === "Escape") setEditing(false);
              }}
              error={failed ? t(errorKey(failed)) : null}
              data-testid="table-guest-input"
            />
            <DetailsUse className="pb-1" />
            <div className="flex items-center gap-2">
              <Button type="button" variant="line" className="min-h-control px-4 text-sm" disabled={busy} onClick={() => void save()} data-testid="table-guest-save">
                {t("saveName")}
              </Button>
              <LinkButton onClick={() => setEditing(false)}>
                {t("cancel")}
              </LinkButton>
            </div>
          </div>
        ) : null}
      </Collapse>
    </div>
  );
}

/** The table's last order (DAN-136): who sent it, and its number once it has one. */
export function TableSent({ sent, you, className = "" }: { sent: CartSent; you: TableGuest | null; className?: string }) {
  const { t } = useI18n();
  const who = sameGuest(sent.by, you) ? t("you") : guestLabel(sent.by, t("guestN"));
  const said = (sent.number === null ? t("cartSentBy") : t("cartSentByNumber")).replace("{name}", who).replace("{n}", sent.number === null ? "" : orderLabel(sent.number));
  return (
    <Notice tone="ok" className={className} data-testid="cart-sent">
      {said}
    </Notice>
  );
}

/**
 * At the foot of the screen at a table (DAN-136): the order another guest
 * has just sent from the shared cart, which emptied it on this phone too, so
 * the bill has left the foot of the screen. The note takes its place, so it
 * is seen wherever the guest is on the menu, until someone adds to the cart
 * again or the guest closes it. The guest who sent it follows their order
 * in "Your order" instead.
 *
 * When somebody took the last item off the cart instead, the bill goes just as
 * suddenly, and the note says that (DAN-211, text 44).
 */
export function TableSentNote() {
  const { t } = useI18n();
  const { table } = useOrderBasket();
  // The send this guest closed the note on: a later send says so again.
  const [shut, setShut] = useState<string | null>(null);
  const cart = table?.cart ?? null;
  const did = useOthersDid(table?.token ?? null);
  const [shutEmptied, setShutEmptied] = useState(0);
  // This guest's own payment, which went through as they gave it up, on a phone that cannot open its order (DAN-211, text 05).
  const paid = useWentThrough(table?.token ?? null);
  if (paid && cart?.lines.length === 0) {
    return (
      <AtTheFoot onClose={() => sayWentThrough(null)} data-testid="cart-paid-note">
        <Notice tone="ok" className="min-w-0 flex-1">
          {t("errAlreadyPaid")}
        </Notice>
      </AtTheFoot>
    );
  }
  if (did.emptied) {
    if (shutEmptied === did.changes) return null;
    return (
      <AtTheFoot onClose={() => setShutEmptied(did.changes)} data-testid="cart-emptied-note">
        <Notice tone="warn" className="min-w-0 flex-1">
          {t("tableEmptied")}
        </Notice>
      </AtTheFoot>
    );
  }
  const sent = cart?.lastSent && cart.lines.length === 0 && !sameGuest(cart.lastSent.by, cart.you) ? cart.lastSent : null;
  if (!sent || shut === sent.at) return null;
  return (
    <AtTheFoot onClose={() => setShut(sent.at)} data-testid="cart-sent-note">
      <TableSent sent={sent} you={cart?.you ?? null} className="min-w-0 flex-1" />
    </AtTheFoot>
  );
}

/** A note at the foot of the screen, where the bill was, that the guest can close. */
function AtTheFoot({ onClose, children, ...props }: { onClose: () => void; children: React.ReactNode; "data-testid": string }) {
  const { t } = useI18n();
  const note = useRef<HTMLDivElement>(null);
  // Call staff is at the foot of a phone's screen too, and stands above the note while it is there.
  useEffect(() => {
    const element = note.current;
    if (!element) return;
    const root = document.documentElement;
    const watch = new ResizeObserver(() => root.style.setProperty("--foot-note", `${element.offsetHeight}px`));
    watch.observe(element);
    return () => {
      watch.disconnect();
      root.style.removeProperty("--foot-note");
    };
  }, []);
  return (
    <div ref={note} className="foot-note rise fixed inset-x-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-20 mx-auto max-w-md" {...props}>
      <div className="flex items-center gap-2 rounded-tile bg-card p-1.5 shadow-float">
        {children}
        <IconButton label={t("close")} onClick={onClose} data-testid="cart-sent-close">
          <CloseIcon className="size-4" />
        </IconButton>
      </div>
    </div>
  );
}
