"use client";

import { useI18n } from "@/lib/i18n";
import { closeMissedNote, useMissedNote, withNote } from "@/lib/missed-note";
import { CloseIcon, IconButton, Notice } from "./ui";

/** On the order's page: the guest's note that did not go with it, in red, until it is closed (DAN-211, text 76). */
export function MissedNote({ token }: { token: string }) {
  const { t } = useI18n();
  const note = useMissedNote(token);
  if (note === null) return null;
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
