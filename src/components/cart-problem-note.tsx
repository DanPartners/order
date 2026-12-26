"use client";

import { useEffect, useRef } from "react";
import { primaryName } from "@/lib/format";
import { errorKey, useI18n } from "@/lib/i18n";
import { dropCartProblem, useCartProblem } from "@/lib/table-cart";
import { useExit } from "@/lib/use-exit";
import { CloseIcon, IconButton, Notice } from "./ui";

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
  const words =
    add && (code === "unreachable" || code === "error")
      ? t("notAdded").replace("{dish}", primaryName(add.nameEn, add.nameZh, locale))
      : t(code === "cart_changed" ? "cartChangedRetry" : errorKey(code));
  return (
    <div ref={note} data-leaving={leaving || undefined} inert={leaving || undefined} className="cart-note rise fixed inset-x-4 z-[46] mx-auto max-w-md">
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
