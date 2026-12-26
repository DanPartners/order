"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useState, type RefObject } from "react";
import { boxesBelowWords } from "@/lib/boxes-below";
import { useI18n } from "@/lib/i18n";
import { prefersStill } from "@/lib/use-media";

/** A box that must be ticked before the ways to pay carries `data-must-tick` on the box itself. */
const MUST_TICK = "input[type='checkbox'][data-must-tick]";

/**
 * The boxes still to tick that are not all in sight and reach below the foot of
 * the bill, in the order they stand. One scrolled past, above the screen, is not
 * one: the line says "below".
 */
function useBoxesBelow(scroller: RefObject<HTMLElement | null>): HTMLInputElement[] {
  const [boxes, setBoxes] = useState<HTMLInputElement[]>([]);
  useEffect(() => {
    const root = scroller.current;
    if (!root || typeof IntersectionObserver !== "function") return;
    const watched = new Set<HTMLInputElement>();
    const below = new Set<Element>();
    // Not the still copy of the step before, as it fades.
    const marked = () => [...root.querySelectorAll<HTMLInputElement>(MUST_TICK)].filter((box) => !box.closest(".step-ghost"));
    const tell = () => {
      const now = marked().filter((box) => !box.checked && below.has(box));
      setBoxes((was) => (was.length === now.length && was.every((box, at) => box === now[at]) ? was : now));
    };
    // The bill's scrolling body ends where the foot begins, however tall the foot is. It is taken to reach far up, so that
    // a box falls short of being wholly in it only at the foot, and one jumped from below to above is still told of.
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target, intersectionRatio, boundingClientRect, rootBounds } of entries) {
          if (intersectionRatio < 0.99 && rootBounds && boundingClientRect.bottom > rootBounds.bottom) below.add(target);
          else below.delete(target);
        }
        tell();
      },
      { root, rootMargin: "100000px 0px 0px 0px", threshold: [0, 0.99, 1] },
    );
    // Boxes come and go with what is in the order. A tick the page takes back by itself raises no `change`, and comes with
    // new words under the box.
    const look = () => {
      const found = new Set(marked());
      for (const box of watched) {
        if (found.has(box)) continue;
        observer.unobserve(box);
        watched.delete(box);
        below.delete(box);
      }
      for (const box of found) {
        if (watched.has(box)) continue;
        watched.add(box);
        observer.observe(box);
      }
      tell();
    };
    const changes = new MutationObserver(look);
    changes.observe(root, { subtree: true, childList: true });
    root.addEventListener("change", tell);
    look();
    return () => {
      observer.disconnect();
      changes.disconnect();
      root.removeEventListener("change", tell);
    };
  }, [scroller]);
  return boxes;
}

/**
 * In the empty place under the total on the checkout's second step, which has no
 * button of its own (DAN-218): while a box to tick is further down, one line
 * says so, and a tap brings the first of them up and gives it the focus
 * (DAN-211, text 75). It goes on nowhere and sends nothing.
 */
export function BoxesBelow({ scroller }: { scroller: RefObject<HTMLElement | null> }) {
  const { t } = useI18n();
  const boxes = useBoxesBelow(scroller);
  if (!boxes.length) return null;
  return (
    <button
      type="button"
      // Narrow sides, so the words stay on one line beside the total at 375px with Large text. At 320px they take two, shared evenly.
      className="press flex min-h-control w-full cursor-pointer items-center justify-center gap-1 rounded-control border border-edge bg-card px-1 text-center text-sm text-balance font-medium text-ink hover:bg-card-tint"
      data-testid="boxes-below"
      onClick={() => {
        const box = boxes[0];
        box.focus({ preventScroll: true });
        // With its sentence, in the middle of what can be seen.
        (box.closest("label") ?? box).scrollIntoView({ block: "center", behavior: prefersStill() ? "auto" : "smooth" });
      }}
    >
      {boxesBelowWords(boxes.length, t)}
      <ChevronDown aria-hidden className="size-4 shrink-0" />
    </button>
  );
}
