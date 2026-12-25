import { loadOrder } from "./api";
import { ApiError } from "./api-error";
import type { PublicOrder } from "./types";

/**
 * Staff can press Collected on the wrong order and put it back (DAN-211, text 31). The cloud ends the order's live line
 * at Collected, so for half an hour the shop is asked once a minute how the order stands. Never while the page is out of
 * sight.
 */

export const AGAIN_EVERY_MS = 60_000;

type Asking = {
  /** The order is no longer collected. Said once, and nothing more is asked. */
  found: (order: PublicOrder) => void;
  /** The half hour is over, or there is no such order. */
  ended?: () => void;
  /** Asked at the start too, when the page is in sight: nobody else has just read the order. */
  atOnce?: boolean;
  /** Asked on each return to the page too, where nothing else reads the order then. */
  onReturn?: boolean;
  /** For tests. */
  ask?: (token: string) => Promise<PublicOrder>;
};

/** Asks about a collected order until `until`, in milliseconds. Returns a function that stops asking. */
export function askAfterCollected(token: string, until: number, { found, ended, atOnce, onReturn, ask = loadOrder }: Asking): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let asking = false;
  let stopped = false;
  const away = () => document.visibilityState === "hidden";

  function stop() {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", seen);
  }

  function end() {
    stop();
    ended?.();
  }

  /** The next question, a minute from now, or the end of the half hour if that comes first. */
  function plan() {
    clearTimeout(timer);
    if (stopped || away()) return;
    const left = until - Date.now();
    timer = setTimeout(() => (Date.now() >= until ? end() : void question()), Math.max(0, Math.min(AGAIN_EVERY_MS, left)));
  }

  async function question() {
    if (stopped || asking || away()) return;
    asking = true;
    clearTimeout(timer);
    // A question that gets no answer says nothing: another follows in a minute.
    const answer = await ask(token).catch((error: unknown) => (error instanceof ApiError && error.code === "not_found" ? "gone" : null));
    asking = false;
    if (stopped) return;
    if (answer === "gone") return end();
    if (answer && answer.status !== "completed") {
      stop();
      return found(answer);
    }
    plan();
  }

  function seen() {
    if (away()) return clearTimeout(timer);
    if (Date.now() >= until) return end();
    if (onReturn) void question();
    else plan();
  }

  if (Date.now() >= until) {
    stopped = true;
    ended?.();
  } else {
    document.addEventListener("visibilitychange", seen);
    if (atOnce && !away()) void question();
    else plan();
  }
  return stop;
}
