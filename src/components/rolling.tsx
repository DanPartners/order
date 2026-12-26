"use client";

import { useState } from "react";
import { Roll } from "@/stageshow/kit/motion/Roll";

/**
 * A sentence with one figure in it: a count, a time, a sum. The words wrap as
 * any sentence does, so on a narrow phone they take a second line and never
 * run out of their card or button (RK, 21 Dec 2026). Only the figure, a few
 * characters that never need to wrap, changes on itself.
 */
export function Figured({ words, mark, figure }: { words: string; mark: string; figure: string }) {
  const at = words.indexOf(mark);
  if (at < 0) return <>{words}</>;
  return (
    <>
      {words.slice(0, at)}
      <Roll variant="fade">{figure}</Roll>
      {words.slice(at + mark.length)}
    </>
  );
}

/**
 * A figure that changes on itself (DAN-57): a count, a price, a total. Only
 * the part that differs rolls. While it rolls the old and new figures are both
 * on the page for a moment, so the rolling text is kept from screen readers
 * and the figure is given to them plainly beside it (read out when it changes,
 * with `live`).
 *
 * `value` of null means the shop is working the figure out again: the last one
 * stays, dimmed, and the new one rolls in from it, so a figure never blinks to
 * a placeholder and back. Before there has been any figure it shows "…".
 */
export function Figure({
  value,
  live = false,
  align,
  className = "",
  testId,
}: {
  value: string | null;
  live?: boolean;
  /** The side it is pinned to, where the layout does not say: a total at the right of its row changes against its right edge. */
  align?: "start" | "end";
  className?: string;
  testId?: string;
}) {
  const [last, setLast] = useState(value);
  if (value !== null && value !== last) setLast(value);
  const shown = value ?? last ?? "…";
  return (
    <>
      <span className="sr-only" aria-live={live ? "polite" : undefined}>
        {value ?? "…"}
      </span>
      <span aria-hidden="true" className={`tabular-nums transition-opacity duration-150 ${value === null && last !== null ? "opacity-45" : ""} ${className}`} data-testid={testId}>
        <Roll align={align}>{shown}</Roll>
      </span>
    </>
  );
}
