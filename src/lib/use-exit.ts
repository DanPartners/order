import { useEffect, useState } from "react";
import { prefersStill } from "./use-media";

/**
 * Something that is there or not, kept a moment longer when it goes so that it
 * can leave (DAN-303): a note at the foot, the list of categories. `now` is what
 * to show, and `key` says which it is. While it leaves, `leaving` is true and
 * `shown` is what it last was: draw it `inert`.
 */
export function useExit<T>(now: T | null, key: string, ms: number): { shown: T | null; leaving: boolean } {
  const [held, setHeld] = useState<{ key: string; value: T } | null>(now === null ? null : { key, value: now });
  if (now !== null && held?.key !== key) setHeld({ key, value: now });
  const leaving = now === null && held !== null;
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => setHeld(null), prefersStill() ? 0 : ms);
    return () => window.clearTimeout(timer);
  }, [leaving, ms]);
  return { shown: now ?? held?.value ?? null, leaving };
}
