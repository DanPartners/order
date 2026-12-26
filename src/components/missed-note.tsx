"use client";

import { useEffect } from "react";
import { useI18n } from "@/lib/i18n";
import { closeMissedNote, useMissedNote, withNote } from "@/lib/missed-note";
import { isOver } from "@/lib/placed";
import type { PublicOrder } from "@/lib/types";
import { CloseIcon, IconButton, Notice } from "./ui";

/**
 * On the order's page: the guest's note that did not go with it, in red, until
 * it is closed (DAN-211, text 76). Not while a card order waits for its
 * payment, as it has not gone to the shop; and once the order is over there is
 * nobody to tell, so the note is taken off the phone.
 */
export function MissedNote({ token, order }: { token: string; order: PublicOrder }) {
  const { t } = useI18n();
  const note = useMissedNote(token);
  const over = isOver(order.status);
  useEffect(() => {
    if (over) closeMissedNote(token);
  }, [over, token]);
  if (note === null || over || (order.status === "awaiting_payment" && !order.bankTransfer)) return null;
  return (
    <div className="flex items-start gap-2 pb-4" data-testid="missed-note">
      <Notice tone="alert" className="min-w-0 flex-1 break-words">
        {withNote(t("noteDidNotGo"), note)}
      </Notice>
      <IconButton label={t("close")} onClick={() => closeMissedNote(token)} data-testid="missed-note-close">
        <CloseIcon className="size-4" />
      </IconButton>
    </div>
  );
}
