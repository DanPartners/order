"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ApiError } from "@/lib/api-error";
import { orderLabel } from "@/lib/format";
import { errorKey, useI18n } from "@/lib/i18n";
import { tableWords } from "@/lib/table";
import { closeRefused, guestLabel, MAX_NAME, nameTableGuest, refusedToTell, sameGuest, sayWentThrough, sentToSay, useOthersDid, useRefusedRead, useWentThrough, type CartSent } from "@/lib/table-cart";
import type { TableGuest } from "@/lib/types";
import { useExit } from "@/lib/use-exit";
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
  const tile = useRef<HTMLDivElement>(null);
  if (!you) return null;
  const label = guestLabel(you, t("guestN"));

  const open = () => {
    setName(you.name);
    setFailed(null);
    // Drawn before the tap is over, so that a phone brings its keyboard up.
    flushSync(() => setEditing(true));
    tile.current?.querySelector<HTMLElement>("#table-guest-name")?.focus();
  };
  /** The field has gone, and the button it opened from has the keyboard again. */
  const shut = () => {
    flushSync(() => setEditing(false));
    tile.current?.querySelector<HTMLElement>("[data-testid=table-guest-edit]")?.focus({ preventScroll: true });
  };
  const save = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    try {
      await nameTableGuest(token, name);
      shut();
    } catch (error) {
      setFailed(error instanceof ApiError ? error.code : "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={tile} className="mt-2 mb-2 tile py-2 pr-2 pl-3.5" data-testid="table-guest">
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
              enterKeyHint="done"
              onChange={(event) => {
                setName(event.target.value);
                setFailed(null);
              }}
              onKeyDown={(event) => {
                // Inside the checkout's form: Enter saves the name, and sends nothing.
                if (event.key === "Enter") {
                  event.preventDefault();
                  void save();
                }
                // The name alone is put away: the bill hears nothing of it.
                if (event.key === "Escape") {
                  event.stopPropagation();
                  shut();
                }
              }}
              error={failed ? t(tableWords(errorKey(failed), true)) : null}
              data-testid="table-guest-input"
            />
            <DetailsUse className="pb-1" />
            <div className="flex items-center gap-2">
              <Button type="button" variant="line" className="min-h-control px-4 text-sm" busy={busy} working={t("billSaving")} onClick={() => void save()} data-testid="table-guest-save">
                {t("saveName")}
              </Button>
              <LinkButton onClick={shut}>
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
  const paid = Boolean(useWentThrough(table?.token ?? null)) && cart?.lines.length === 0;
  const sent = cart ? sentToSay(cart) : null;
  const last = cart && sent && cart.lines.length === 0 && !sameGuest(sent.by, cart.you) ? sent : null;
  // What there is to say, kept while its note leaves.
  const now: { paid: true } | { emptied: number } | { sent: NonNullable<typeof last> } | null = paid ? { paid: true } : did.emptied ? (shutEmptied === did.changes ? null : { emptied: did.changes }) : last && shut !== last.at ? { sent: last } : null;
  const { shown, leaving } = useExit(now, now === null ? "" : "paid" in now ? "paid" : "sent" in now ? `sent ${now.sent.at}` : `emptied ${now.emptied}`, 200);
  if (!shown) return null;
  if ("paid" in shown) {
    return (
      <AtTheFoot leaving={leaving} onClose={() => sayWentThrough(null)} data-testid="cart-paid-note">
        <Notice tone="ok" className="min-w-0 flex-1">
          {t("errAlreadyPaid")}
        </Notice>
      </AtTheFoot>
    );
  }
  if ("emptied" in shown) {
    return (
      <AtTheFoot leaving={leaving} onClose={() => setShutEmptied(shown.emptied)} data-testid="cart-emptied-note">
        <Notice tone="warn" className="min-w-0 flex-1">
          {t("tableEmptied")}
        </Notice>
      </AtTheFoot>
    );
  }
  return (
    <AtTheFoot leaving={leaving} onClose={() => setShut(shown.sent.at)} data-testid="cart-sent-note">
      <TableSent sent={shown.sent} you={cart?.you ?? null} className="min-w-0 flex-1" />
    </AtTheFoot>
  );
}

/**
 * The orders of this sitting that the shop turned down or cancelled, said on
 * every phone at the table until the guest closes the note (DAN-276): also one
 * that closed the note about the sending, and with new dishes on the bill. On
 * the bill it is in the bill's own flow. `float`: over the menu on a phone,
 * while the bill is down.
 */
export function TableRefusedNote({ float = false, className = "" }: { float?: boolean; className?: string }) {
  const { t } = useI18n();
  const { table } = useOrderBasket();
  const numbers = refusedToTell(table?.cart ?? null, useRefusedRead(table?.token ?? null));
  // Kept while its note leaves.
  const { shown, leaving } = useExit(numbers.length > 0 ? numbers : null, numbers.join(","), float ? 200 : 600);
  if (!shown) return null;
  const note = (
    <div className={`flex items-start gap-2 ${float ? "rounded-tile bg-card p-1.5 shadow-float" : className}`} inert={leaving || undefined} data-testid="table-refused-note">
      <Notice tone="alert" className="min-w-0 flex-1" data-testid="table-refused">
        {shown.map((number) => (
          <span key={number} className="block">
            {t("tableRefused").replace("{n}", orderLabel(number))}
          </span>
        ))}
      </Notice>
      <IconButton label={t("close")} onClick={() => table && closeRefused(table.token, shown)} data-testid="table-refused-close">
        <CloseIcon className="size-4" />
      </IconButton>
    </div>
  );
  if (!float) return <Collapse open={!leaving}>{note}</Collapse>;
  return (
    <div data-leaving={leaving || undefined} className="rise">
      {note}
    </div>
  );
}

/** A note at the foot of the screen, where the bill was, that the guest can close. */
function AtTheFoot({ leaving, onClose, children, ...props }: { leaving: boolean; onClose: () => void; children: React.ReactNode; "data-testid": string }) {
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
    <div ref={note} data-leaving={leaving || undefined} inert={leaving || undefined} className="foot-note rise fixed inset-x-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-20 mx-auto max-w-md" {...props}>
      <div className="flex items-center gap-2 rounded-tile bg-card p-1.5 shadow-float">
        {children}
        <IconButton label={t("close")} onClick={onClose} data-testid="cart-sent-close">
          <CloseIcon className="size-4" />
        </IconButton>
      </div>
    </div>
  );
}
