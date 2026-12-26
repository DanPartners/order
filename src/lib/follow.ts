"use client";

import { apiBase, knowsRecent, knowsWaits, loadOrder, noWaits, orderFields, refusedRecent, shopName } from "./api";
import { ApiError } from "./api-error";
import { transferNotMade } from "./bill";
import { orderWent } from "./checkout-answers";
import { live, type LiveStatus } from "./live";
import { forgetPaid, isOver, notePaid, wasPaid } from "./placed";
import type { PublicOrder } from "./types";

/** After a payment, until the order is no longer waiting for it. */
export const PAID_EVERY_MS = 6_000;
/** While the live channel is not open. */
export const ASK_EVERY_MS = 10_000;
/** A question is given up after this long, and nobody having said by then how the order stands, the page says so. */
export const NO_ANSWER_MS = 10_000;
/** The longest wait, once the shop has refused more questions. */
export const SLOWEST_MS = 30_000;
/** The live channel ended with the order still on its way: opened again after this long. */
const REOPEN_MS = 15_000;

type Follow = {
  onData: (data: { order: PublicOrder }) => void;
  onStatus?: (status: LiveStatus) => void;
  /** Neither way has answered for ten seconds; false again with the next answer. */
  onNoAnswer?: (none: boolean) => void;
  /** There is no such order. A passing fault is not told: the shop is asked again. */
  onRefused?: (code: string) => void;
};

/** `known`: the order as the page already has it, so it is not asked for at the start. The rest is for tests. */
type Options = { known?: PublicOrder; fetchImpl?: typeof fetch; WebSocketImpl?: typeof WebSocket; base?: string | null; shop?: string | null };

const followed = new Map<string, ReturnType<typeof start>>();

/**
 * Follows one order: as it is now first, then each change. The shop's live
 * channel brings them, a demo shop's too (DAN-110). A network can block it,
 * the shop can refuse it, and word of a payment can be late, so the shop is
 * also asked in the ordinary way (RK, 24 Dec 2026, DAN-259): at the start,
 * when the customer comes back to the page, every 10 seconds while the
 * channel is not open, and every 6 seconds after a payment until the order no
 * longer waits for it. Nothing is asked while the page is in the background.
 * An order that is over is followed no more, but the shop can still change it:
 * it is read once more each time the customer comes back (DAN-211, text 26).
 *
 * The newer state wins, whichever way it comes. However many parts of the
 * page follow an order, it has one channel and one question at a time.
 * Returns a function that stops following.
 */
export function followOrder(token: string, follower: Follow, options: Options = {}): () => void {
  const shop = options.shop === undefined ? shopName() : options.shop;
  const base = options.base === undefined ? apiBase() : options.base;
  if (!base || !shop) return () => undefined;
  let one = followed.get(token);
  if (!one) {
    one = start(token, { ...options, base, shop }, () => followed.delete(token));
    followed.set(token, one);
  }
  return one.join(follower);
}

/** A payment for this order has just gone through: the shop is asked now, and until it says so. */
export function askUntilPaid(token: string) {
  notePaid(token);
  followed.get(token)?.paid();
}

function start(token: string, { known, WebSocketImpl, ...ways }: Options & { base: string; shop: string }, left: () => void) {
  const followers = new Set<Follow>();
  let order: PublicOrder | null = known ?? null;
  // The order as last told, to tell a change from the same again. The first to follow it knows what it came with.
  let told = JSON.stringify(order);
  let status: LiveStatus = "connecting";
  let refused: string | null = null;
  let paid = wasPaid(token);
  let noAnswer = false;
  let over = false;
  // How often the live channel has spoken: an answer asked for before it last did is older than what it said.
  let spoke = 0;
  // The wait for the next question counts from here: the last one, or the end of the live channel. It is longer each time the shop refuses one.
  let from = performance.now();
  let slower = 1;
  let question: AbortController | null = null;
  let next: ReturnType<typeof setTimeout> | undefined;
  let missing: ReturnType<typeof setTimeout> | undefined;
  let reopen: ReturnType<typeof setTimeout> | undefined;
  let stopLive: () => void = () => undefined;

  const tell = (say: (follower: Follow) => void) => [...followers].forEach(say);
  const away = () => document.visibilityState === "hidden";

  /** Whether ten seconds have gone without an answer. An answer ends the count too. */
  function quiet(none: boolean) {
    clearTimeout(missing);
    missing = undefined;
    if (noAnswer === none) return;
    noAnswer = none;
    tell((follower) => follower.onNoAnswer?.(none));
  }

  /** Nobody has said how the order stands since now: said on the page after ten seconds of it. */
  function waitForWord() {
    missing ??= setTimeout(() => quiet(true), NO_ANSWER_MS);
  }

  /** When the shop is asked next, if it is. */
  function plan() {
    clearTimeout(next);
    if (over || question || away()) return;
    const every = paid ? PAID_EVERY_MS : status !== "live" || missing !== undefined || noAnswer ? ASK_EVERY_MS : null;
    if (every !== null) next = setTimeout(() => void ask(), Math.max(0, from + Math.min(every * slower, SLOWEST_MS) - performance.now()));
  }

  async function ask() {
    if (over || question || away()) return;
    clearTimeout(next);
    from = performance.now();
    const mine = new AbortController();
    question = mine;
    waitForWord();
    const late = setTimeout(() => mine.abort(), NO_ANSWER_MS);
    const before = spoke;
    const answer = await loadOrder(token, { ...ways, signal: mine.signal }).catch((error: unknown) => (error instanceof ApiError ? error.code : "error"));
    clearTimeout(late);
    // The page was left, or went into the background, meanwhile.
    if (question !== mine) return;
    question = null;
    if (typeof answer !== "string") take(answer, spoke !== before);
    else if (answer === "not_found") refuse(answer);
    else if (answer === "rate_limited") {
      // A whole restaurant can share one address, and its questions: this page asks less often from now on, and says nothing.
      slower *= 2;
      quiet(false);
    }
    plan();
  }

  /** `old`: asked for before the live channel last spoke. */
  function take(answer: PublicOrder, old: boolean) {
    quiet(false);
    // The newer state wins. An order waits for its payment only once, so one that does is never news after one that does
    // not, and one that no longer does always is.
    const waits = answer.status === "awaiting_payment";
    const waited = order === null || order.status === "awaiting_payment";
    if (waits ? old || !waited : old && !waited) return;
    order = answer;
    if (!waits) {
      paid = false;
      forgetPaid(token);
      // With the shop, however it was paid for: what was typed for it is not the next order's (DAN-211, text 28). One whose
      // payment ran out or was given up goes back on the bill, with all of it.
      if (answer.status !== "expired" && answer.status !== "cancelled") orderWent(token);
    }
    const text = JSON.stringify(answer);
    if (text !== told) {
      told = text;
      tell((follower) => follower.onData({ order: answer }));
    }
    if (finished(answer)) end();
  }

  function refuse(code: string) {
    refused = code;
    end();
    tell((follower) => follower.onRefused?.(code));
  }

  function open() {
    if (over) return;
    const withWait = knowsWaits();
    const withRecent = knowsRecent();
    // Ended by a fault at the shop, which passes: asked in the ordinary way until the channel is open again.
    const dropped = () => {
      if (over) return;
      moved("offline");
      reopen = setTimeout(open, REOPEN_MS);
    };
    stopLive = live<{ order: PublicOrder }>({
      base: ways.base,
      params: { shop: ways.shop },
      // Asked when the page opens: by then the shop has loaded, so the fields are the ones the cloud knows.
      query: `subscription Order($token: String!) { order(token: $token) { ${orderFields(withWait, withRecent)} } }`,
      variables: { token },
      WebSocketImpl,
      onStatus: moved,
      onData: ({ order: now }) => {
        spoke += 1;
        take(now, false);
        plan();
      },
      // A transfer that was not made is over, and still followed (DAN-272): ended by a fault at the shop, it is opened again.
      onDone: () => (order && isOver(order.status) && !transferNotMade(order) ? end() : dropped()),
      onRefused: (code, message) => {
        if (code === "not_found") return refuse(code);
        // A cloud from before it said that a shop is stopped (DAN-211, text 64): follow again without it.
        if (withRecent && code === "error" && refusedRecent(message)) return open();
        // A cloud from before the estimated wait (DAN-58) refuses the field: follow again without it.
        if (withWait && code === "error") {
          noWaits();
          return open();
        }
        dropped();
      },
    });
  }

  function moved(now: LiveStatus) {
    if (status === "live" && now !== "live") from = performance.now();
    status = now;
    tell((follower) => follower.onStatus?.(now));
    plan();
  }

  /**
   * One reading of an order that is over, as the customer comes back to it. Nobody waits for it, so one that fails says
   * nothing. An order the shop has put back on its way is followed again.
   */
  async function again() {
    if (refused || question) return;
    const mine = new AbortController();
    question = mine;
    const late = setTimeout(() => mine.abort(), NO_ANSWER_MS);
    const answer = await loadOrder(token, { ...ways, signal: mine.signal }).catch(() => null);
    clearTimeout(late);
    if (question !== mine) return;
    question = null;
    if (!answer) return;
    take(answer, false);
    // Whoever was told may have left as they heard it: then no channel is opened, which nobody would close.
    if (!followers.size || finished(answer)) return;
    over = false;
    from = performance.now();
    moved("connecting");
    open();
  }

  /** In the background nothing is asked, and nobody is told that no answer came. Back again, the shop is asked at once. */
  function seen() {
    if (!away()) return void (over ? again() : ask());
    clearTimeout(next);
    clearTimeout(missing);
    missing = undefined;
    question?.abort();
    question = null;
  }

  function end() {
    over = true;
    for (const timer of [next, missing, reopen]) clearTimeout(timer);
    question?.abort();
    question = null;
    stopLive();
  }

  return {
    join(follower: Follow): () => void {
      const first = followers.size === 0;
      followers.add(follower);
      if (first) {
        document.addEventListener("visibilitychange", seen);
        open();
        if (order) plan();
        else void ask();
      } else {
        // Followed already, by another part of the page: how it stands.
        follower.onStatus?.(status);
        if (order) follower.onData({ order });
        if (noAnswer) follower.onNoAnswer?.(true);
        if (refused) follower.onRefused?.(refused);
      }
      return () => {
        if (!followers.delete(follower) || followers.size) return;
        document.removeEventListener("visibilitychange", seen);
        end();
        left();
      };
    },
    paid() {
      // The live channel may have been faster than the payment's own answer.
      if (order && order.status !== "awaiting_payment") return forgetPaid(token);
      paid = true;
      // The payment has just gone through, so the phone has a network: no answer until now says nothing about the next.
      quiet(false);
      // One asked before the payment went through may not know of it: another follows it at once.
      if (question) {
        from = -Infinity;
        waitForWord();
      } else void ask();
    },
  };
}

/**
 * Nothing more to wait for, as the cloud counts it when it ends the live
 * channel: over, except one collected and still to be paid at the shop,
 * cancelled with a card refund still to be made or to fail, or a bank
 * transfer that was not made (DAN-272). That one the cloud never ends: the
 * shop can still mark it Paid, so the page follows it for as long as it is open.
 */
function finished(order: PublicOrder): boolean {
  const { status, payment, refund } = order;
  if (transferNotMade(order)) return false;
  if (status === "completed") return !(payment.method === "at_shop" && payment.status === "due");
  if (status === "cancelled") return !(payment.method === "card" && payment.status === "paid" && refund !== "refunded" && refund !== "failed");
  return isOver(status);
}
