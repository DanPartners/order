import { useCallback, useEffect, useState } from "react";

/** A form of Stripe's that has not come after this long has failed, and the page says so (DAN-262). */
export const FORM_WAIT_MS = 15_000;

/**
 * The one clock a form of Stripe's is waited for by (DAN-262): `late` once
 * `waiting` has held for 15 seconds, whatever was waited for in between (its
 * script, the question of how a payment stands, the form). A page out of sight
 * starts it when it is first looked at. `again` starts it anew.
 */
export function useFormWait(waiting: boolean): { late: boolean; again: () => void } {
  const [late, setLate] = useState(false);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!waiting) return;
    let wait: ReturnType<typeof setTimeout> | undefined;
    const start = () => {
      if (wait === undefined && document.visibilityState !== "hidden") wait = setTimeout(() => setLate(true), FORM_WAIT_MS);
    };
    start();
    document.addEventListener("visibilitychange", start);
    return () => {
      clearTimeout(wait);
      document.removeEventListener("visibilitychange", start);
      setLate(false);
    };
  }, [waiting, round]);
  const again = useCallback(() => {
    setLate(false);
    setRound((n) => n + 1);
  }, []);
  return { late: waiting && late, again };
}
