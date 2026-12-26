"use client";

import { useEffect, useRef } from "react";
import { primaryName } from "@/lib/format";
import { errorKey, useI18n, type CopyKey } from "@/lib/i18n";
import { tableWords } from "@/lib/table";
import { dropCartProblem, useCartProblem } from "@/lib/table-cart";
import { useExit } from "@/lib/use-exit";
import { CloseIcon, IconButton, Notice } from "./ui";

/** The sentence for an add that did not take, where it has one of its own. */
function addWords(code: string): CopyKey | null {
  if (code === "unreachable" || code === "error") return "notAdded";
  if (code === "bad_options" || code === "bad_addon") return "notOnOrder";
  if (code === "sold_out") return "takenOffSoldOut";
  return code === "unknown_item" || code === "bad_item" ? "takenOffGone" : null;
}

/** As long as the note stays. */
const STAYS_MS = 4500;

/**
 * A change to the table's cart that did not take, at the foot of the screen with or without a bill (DAN-279): a dish that
 * was not added, by name, or the shop's reason for a refusal. One note: a newer one takes its place.
 */
export function CartProblemNote() {
  const { t, locale } = useI18n();
  const problem = useCartProblem();
  const { shown, leaving } = useExit(problem, problem ? String(problem.id) : "", 200);
  const note = useRef<HTMLDivElement>(null);
  const id = problem?.id;
  useEffect(() => {
    if (id === undefined) return;
    const timer = window.setTimeout(() => dropCartProblem(id), STAYS_MS);
    return () => window.clearTimeout(timer);
  }, [id]);
  // Call staff is at the foot of a phone's screen too, and stands above the note while it is there.
  const up = Boolean(shown);
  useEffect(() => {
    const element = note.current;
    if (!element) return;
    const root = document.documentElement;
    const watch = new ResizeObserver(() => root.style.setProperty("--cart-note", `${element.offsetHeight}px`));
    watch.observe(element);
    return () => {
      watch.disconnect();
      root.style.removeProperty("--cart-note");
    };
  }, [up]);
  if (!shown) return null;
  const { code, add } = shown;
  // A dish that was to be added is named: the shop did not answer, or it is not the dish it was (DAN-279).
  const dish = add ? primaryName(add.nameEn, add.nameZh, locale) : "";
  const named = add ? addWords(code) : null;
  const words =
    add && named
      ? t(named).replace("{dish}", () => dish).replace("{which}", () => `${add.number} ${dish}`)
      : t(code === "cart_changed" ? "cartChangedRetry" : tableWords(errorKey(code), true));
  return (
    <div ref={note} data-line={shown.line || undefined} data-leaving={leaving || undefined} inert={leaving || undefined} className="cart-note rise fixed inset-x-4 z-[46] mx-auto max-w-md">
      <div className="flex items-center gap-2 rounded-tile bg-card p-1.5 shadow-float">
        {/* A new element for each, so a screen reader hears it once each time. */}
        <Notice key={shown.id} tone="alert" className="min-w-0 flex-1" data-testid="cart-problem">
          {words}
        </Notice>
        <IconButton label={t("close")} onClick={() => dropCartProblem(shown.id)} data-testid="cart-problem-close">
          <CloseIcon className="size-4" />
        </IconButton>
      </div>
    </div>
  );
}
