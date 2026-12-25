"use client";

import { useEffect, useState } from "react";
import { States } from "@/stageshow/kit/motion/States";

/**
 * A sentence that changes on itself (DAN-57, DAN-114): the order's status.
 * The kit's `States` stacks the sentences in one place and crossfades them:
 * the old words hand over to the new with no blank frame, and the box holds
 * the longest of them, so nothing under it shifts as the order moves on.
 *
 * `ahead` are the sentences it may yet show. One it has not met (the shop
 * cancelling) joins the stack a frame before it is shown, so it arrives
 * rather than pops. The sentence is given to a screen reader plainly, beside
 * the stack, and read out when it changes. `gone` are sentences that cannot
 * come back: they leave the stack, and the box no longer holds room for them.
 * The one on show stays until the next has taken over from it (DAN-272), so
 * that here too there is no frame with no words; meanwhile it takes no room
 * of its own, and is cut where it runs past the room of the others.
 */
export function Words<K extends string>({ value, ahead, gone, say, testId }: { value: K; ahead: readonly K[]; gone?: readonly K[]; say: (key: K) => string; testId?: string }) {
  const [keys, setKeys] = useState<K[]>(() => Array.from(new Set([...ahead, value])));
  if (!keys.includes(value)) setKeys([...keys, value]);
  const [on, setOn] = useState(value);
  useEffect(() => {
    if (on === value) return;
    const frame = window.requestAnimationFrame(() => setOn(value));
    return () => window.cancelAnimationFrame(frame);
  }, [value, on]);
  // The sentence last seen whole: it follows `on` once the kit's crossfade is over (0.07s and then 0.25s).
  const [was, setWas] = useState(on);
  useEffect(() => {
    if (was === on) return;
    const timer = window.setTimeout(() => setWas(on), 350);
    return () => window.clearTimeout(timer);
  }, [was, on]);

  const states = {} as Record<K, React.ReactNode>;
  for (const key of keys.filter((key) => key === value || key === on || key === was || !gone?.includes(key))) {
    states[key] = (
      <span data-testid={key === on ? testId : undefined} data-leaving={(key !== value && gone?.includes(key)) || undefined}>
        {say(key)}
      </span>
    );
  }
  return (
    <>
      <span className="sr-only" role="status" aria-live="polite">
        {say(value)}
      </span>
      <span aria-hidden className="block">
        <States className="words" align="start" value={on} states={states} />
      </span>
    </>
  );
}
