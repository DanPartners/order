import { useLayoutEffect, useRef, useState } from "react";
import type { Step } from "./checkout-steps";

/** How long the last step's button takes no press once the step is shown (DAN-263). */
const HALF_SECOND = 500;

/** Whether a press is taken, by when the step was shown and when the press is acted on, both by the page's clock. */
export const takesPress = (shownAt: number, pressedAt: number): boolean => pressedAt - shownAt >= HALF_SECOND;

/**
 * No press on "Send order" or "Pay" in the first half second of the last step
 * (DAN-263): the button can slide under a finger that is tapping a way to pay
 * a second time. `closed`: the button takes no pointer for that long, so a
 * finger or a mouse finds nothing to press, and a tool that clicks waits for
 * it. `takes`: asked as a press is acted on, for one that reaches it all the
 * same (Enter on the button, a late click). Kept here, at the form's own
 * sending and the one button, as everything the foot sends goes through them.
 */
export function useFreshStep(step: Step): { closed: boolean; takes: () => boolean } {
  // The step whose half second is over.
  const [over, setOver] = useState<Step | null>(null);
  const shownAt = useRef(-Infinity);
  if (over !== null && over !== step) setOver(null);
  useLayoutEffect(() => {
    shownAt.current = performance.now();
    const timer = window.setTimeout(() => {
      // Open to the pointer again, the button takes every press: a timer can fire a hair before the clock says so.
      shownAt.current = -Infinity;
      setOver(step);
    }, HALF_SECOND);
    return () => window.clearTimeout(timer);
  }, [step]);
  // The other steps' button sends nothing, and takes a press as soon as it is there.
  return { closed: step === "pay" && over !== step, takes: () => step !== "pay" || takesPress(shownAt.current, performance.now()) };
}
