"use client";

import { useState } from "react";
import { ApiError } from "@/lib/api-error";
import { orderLabel } from "@/lib/format";
import { errorKey, useI18n } from "@/lib/i18n";
import { guestLabel, MAX_NAME, nameTableGuest, sameGuest, type CartSent } from "@/lib/table-cart";
import type { TableGuest } from "@/lib/types";
import { useOrderBasket } from "@/lib/use-order-basket";
import { Collapse } from "@/stageshow/kit/motion/Collapse";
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
    <div className="mt-3 rounded-card border border-dashed border-slip-ink/25 px-3 py-2" data-testid="table-guest">
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 truncate type-hint">
          {t("youAre")} <strong className="font-display" data-testid="table-guest-name">{label}</strong>
        </p>
        {editing ? null : (
          <LinkButton className="shrink-0 text-sm" onClick={open} data-testid="table-guest-edit">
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
            <div className="flex items-center gap-2">
              <Button type="button" variant="line" className="min-h-control px-4 text-sm" disabled={busy} onClick={() => void save()} data-testid="table-guest-save">
                {t("saveName")}
              </Button>
              <LinkButton className="text-sm" onClick={() => setEditing(false)}>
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
 */
export function TableSentNote() {
  const { t } = useI18n();
  const { table } = useOrderBasket();
  // The send this guest closed the note on: a later send says so again.
  const [shut, setShut] = useState<string | null>(null);
  const cart = table?.cart ?? null;
  const sent = cart?.lastSent && cart.lines.length === 0 && !sameGuest(cart.lastSent.by, cart.you) ? cart.lastSent : null;
  if (!sent || shut === sent.at) return null;
  return (
    <div className="rise fixed inset-x-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-20 mx-auto max-w-md" data-testid="cart-sent-note">
      <div className="flex items-center gap-2 rounded-card border border-rule bg-card p-2 shadow-lg">
        <TableSent sent={sent} you={cart?.you ?? null} className="min-w-0 flex-1" />
        <IconButton label={t("close")} onClick={() => setShut(sent.at)} data-testid="cart-sent-close">
          <CloseIcon className="size-4" />
        </IconButton>
      </div>
    </div>
  );
}
