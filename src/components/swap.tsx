"use client";

import { useEffect, useState } from "react";

/**
 * A line of text that changes on itself (DAN-57): the old words leave, then
 * the new ones arrive with a small rise, so two sentences are never seen on
 * top of each other and nothing swaps in one frame. For a sentence that may
 * wrap, such as the order's status; with reduced motion the new words are
 * simply there.
 */
export function Swap({ children }: { children: string }) {
  const [shown, setShown] = useState(children);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (children === shown) return;
    const still = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still) {
      const now = window.setTimeout(() => setShown(children), 0);
      return () => window.clearTimeout(now);
    }
    const out = window.setTimeout(() => setLeaving(true), 0);
    const swap = window.setTimeout(() => {
      setShown(children);
      setLeaving(false);
    }, 130);
    return () => {
      window.clearTimeout(out);
      window.clearTimeout(swap);
    };
  }, [children, shown]);

  return (
    // Keyed by its words, so each new sentence plays its own arrival.
    <span key={shown} className={leaving ? "swap-out inline-block" : "arrive inline-block"}>
      {shown}
    </span>
  );
}
