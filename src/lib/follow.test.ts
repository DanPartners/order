import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readAnswers, sentAs, setAnswer } from "./checkout-answers";
import { askUntilPaid, followOrder } from "./follow";
import type { PublicOrder } from "./types";

/**
 * Following an order both ways (DAN-259): the shop's live channel, and asking
 * in the ordinary way after a payment and while that channel is not open.
 */

const token = "a".repeat(32);
const paid = { method: "card", status: "paid" };
const due = { method: "card", status: "due" };
/** An order as the shop answers it, with only what following looks at. */
const order = (status: string, more: Record<string, unknown> = {}) => ({ number: status === "awaiting_payment" ? null : 7, status, payment: status === "awaiting_payment" ? due : paid, ...more }) as unknown as PublicOrder;

/** A WebSocket the shop refuses every time, unless a test opens it. */
class Socket {
  static all: Socket[] = [];
  static refused = true;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    Socket.all.push(this);
    if (Socket.refused) setTimeout(() => this.onclose?.({ code: 1006 }), 50);
  }
  send() {}
  close() {}
  server(message: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  /** Open, and pinged every 20 seconds, as the cloud does until `falls` quiet. */
  opens() {
    this.onopen?.();
    this.server({ type: "connection_ack" });
    this.pings = setInterval(() => this.server({ type: "ping" }), 20_000);
  }
  pings: ReturnType<typeof setInterval> | undefined;
  fallsQuiet() {
    clearInterval(this.pings);
  }
  says(now: PublicOrder) {
    this.server({ type: "next", id: "1", payload: { data: { order: now } } });
  }
}
const channel = () => Socket.all[Socket.all.length - 1];

type Answer = PublicOrder | { code: string } | "offline" | "silent";
let answer: Answer;
/** When each question reached the shop, in seconds from the start. */
let asked: number[];
let started: number;
const now = () => Math.round((performance.now() - started) / 100) / 10;
const seconds = (count: number) => vi.advanceTimersByTimeAsync(count * 1000);

/** The shop answers with `answer` as it is when the question comes, after `wait` seconds. */
let wait: number;
const fetchImpl = ((_url: string, init: RequestInit) => {
  asked.push(now());
  const reply = answer;
  return new Promise<Response>((resolve, reject) => {
    init.signal?.addEventListener("abort", () => reject(new Error("given up")));
    if (reply === "silent") return;
    const body = reply === "offline" ? null : "code" in reply ? { errors: [{ message: "No.", extensions: { code: reply.code } }] } : { data: { order: reply } };
    const send = () => (body ? resolve(new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } })) : reject(new Error("no network")));
    if (wait) setTimeout(send, wait * 1000);
    else send();
  });
}) as unknown as typeof fetch;

/** Follows the order, and writes down what the page is told. */
function follow(known?: PublicOrder) {
  const told: string[] = [];
  const stop = followOrder(
    token,
    {
      onData: ({ order: next }) => told.push(next.status),
      onNoAnswer: (none) => told.push(none ? "no answer" : "answered"),
      onRefused: (code) => told.push(`refused: ${code}`),
    },
    { known, fetchImpl, WebSocketImpl: Socket as unknown as typeof WebSocket, base: "https://api.shop.example", shop: "goldendragon" },
  );
  stops.push(stop);
  return { told, stop };
}
let stops: (() => void)[];
let page: EventTarget & { visibilityState: string };
/** The page goes into the background, or comes back. */
const view = (visibilityState: "hidden" | "visible") => {
  page.visibilityState = visibilityState;
  page.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(() => {
  vi.useFakeTimers();
  Socket.all = [];
  Socket.refused = true;
  answer = order("new");
  wait = 0;
  asked = [];
  stops = [];
  started = performance.now();
  page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const kept = new Map<string, string>();
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", { sessionStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) } });
});
afterEach(() => {
  for (const stop of stops) stop();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("following an order (DAN-259)", () => {
  it("asks once as the page opens, and leaves the rest to the live channel once that is open", async () => {
    Socket.refused = false;
    const { told } = follow();
    await seconds(0);
    expect(asked).toEqual([0]);
    expect(told).toEqual(["new"]);
    channel().opens();
    // As it is now, which the page has been told already; then a change.
    channel().says(order("new"));
    channel().says(order("preparing"));
    await seconds(120);
    expect(told).toEqual(["new", "preparing"]);
    expect(asked).toEqual([0]);
  });

  it("a live channel that goes quiet is replaced after 45 seconds, and the shop is asked until the new one is open (DAN-266)", async () => {
    Socket.refused = false;
    answer = order("new");
    const { told } = follow();
    channel().opens();
    await seconds(1);
    channel().fallsQuiet();
    answer = order("preparing");
    await seconds(43);
    expect([Socket.all.length, asked, told]).toEqual([1, [0], ["new"]]);
    await seconds(12);
    expect([Socket.all.length, asked, told]).toEqual([2, [0, 55], ["new", "preparing"]]);
    channel().opens();
    channel().says(order("ready"));
    await seconds(120);
    expect([Socket.all.length, asked, told]).toEqual([2, [0, 55], ["new", "preparing", "ready"]]);
  });

  it("asks every 10 seconds while the live channel is refused, and tells only what changed", async () => {
    const { told } = follow();
    await seconds(25);
    answer = order("ready");
    await seconds(15);
    expect(asked).toEqual([0, 10, 20, 30, 40]);
    expect(told).toEqual(["new", "ready"]);
    // Meanwhile the channel is tried again and again: open at last, nothing more is asked.
    expect(Socket.all.length).toBeGreaterThan(3);
    Socket.refused = false;
    await seconds(20);
    channel().opens();
    const before = asked.length;
    await seconds(60);
    expect(asked).toHaveLength(before);
    // Lost again: asked once it has been away for 10 seconds.
    const lost = now();
    channel().onclose?.({ code: 1006 });
    await seconds(9);
    expect(asked).toHaveLength(before);
    await seconds(2);
    expect(asked[before]).toBeCloseTo(lost + 10, 1);
  });

  it("after a payment asks at once and every 6 seconds, whatever the live channel says, until the order has it", async () => {
    Socket.refused = false;
    answer = order("awaiting_payment");
    const { told } = follow(order("awaiting_payment"));
    channel().opens();
    channel().says(order("awaiting_payment"));
    await seconds(30);
    // Nothing to ask before there is a payment: the page has the order, and the channel is open.
    expect(asked).toEqual([]);
    askUntilPaid(token);
    await seconds(13);
    expect(asked).toEqual([30, 36, 42]);
    answer = order("new");
    await seconds(40);
    expect(asked).toEqual([30, 36, 42, 48]);
    // The live channel's own word, late: told already. So was what the page came with.
    channel().says(order("new"));
    expect(told).toEqual(["new"]);
  });

  it("with the live channel refused, a payment is confirmed by the first answer", async () => {
    answer = order("awaiting_payment");
    const { told } = follow(order("awaiting_payment"));
    await seconds(3);
    answer = order("new");
    askUntilPaid(token);
    await seconds(0);
    expect(asked).toEqual([3]);
    expect(told).toEqual(["new"]);
  });

  it("a question already on its way when the payment goes through is followed by another at once", async () => {
    answer = order("awaiting_payment");
    wait = 2;
    const { told } = follow();
    await seconds(1);
    answer = order("new");
    askUntilPaid(token);
    await seconds(4);
    expect(asked.slice(0, 2)).toEqual([0, 2]);
    expect(told).toEqual(["awaiting_payment", "new"]);
  });

  it("no answer before a payment says nothing about the next: the ten seconds start again with it", async () => {
    answer = "offline";
    const { told } = follow(order("awaiting_payment"));
    await seconds(25);
    expect(told).toEqual(["no answer"]);
    askUntilPaid(token);
    expect(told).toEqual(["no answer", "answered"]);
    await seconds(9);
    expect(told).toHaveLength(2);
    await seconds(1);
    expect(told).toEqual(["no answer", "answered", "no answer"]);
  });

  it("a payment while a question is on its way: the ten seconds count from the payment", async () => {
    answer = "silent";
    const { told } = follow();
    await seconds(4);
    askUntilPaid(token);
    await seconds(9);
    // The question from before the payment was given up after its own ten seconds, and another sent at once.
    expect(asked).toEqual([0, 10]);
    expect(told).toEqual([]);
    await seconds(1);
    expect(told).toEqual(["no answer"]);
  });

  it("still asks after a reload, until the order has the payment", async () => {
    Socket.refused = false;
    askUntilPaid(token);
    answer = order("awaiting_payment");
    const first = follow();
    channel().opens();
    await seconds(7);
    expect(asked).toEqual([0, 6]);
    first.stop();
    answer = order("new");
    const again = follow();
    channel().opens();
    await seconds(30);
    expect(asked).toEqual([0, 6, 7]);
    expect(again.told).toEqual(["new"]);
    // Kept no longer than it is needed: another visit asks once.
    again.stop();
    answer = order("awaiting_payment");
    follow();
    channel().opens();
    await seconds(30);
    expect(asked).toEqual([0, 6, 7, 37]);
  });

  it("the newer state wins, whichever way it comes", async () => {
    Socket.refused = false;
    wait = 2;
    answer = order("new");
    const { told } = follow();
    channel().opens();
    await seconds(1);
    // Said on the channel after the question was asked: the answer to it is older.
    channel().says(order("preparing"));
    await seconds(2);
    expect(told).toEqual(["preparing"]);
    // The shop can move a ticket back, on the channel or by an answer asked for since.
    answer = order("new");
    view("visible");
    await seconds(3);
    expect(told).toEqual(["preparing", "new"]);
  });

  it("an order waits for its payment only once: the first word that it has it counts, and none that it has not after that", async () => {
    Socket.refused = false;
    wait = 1;
    answer = order("new");
    const { told } = follow();
    channel().opens();
    await seconds(0.5);
    // Read by the shop just before the payment was found, and heard while the question was on its way.
    channel().says(order("awaiting_payment"));
    await seconds(1);
    expect(told).toEqual(["awaiting_payment", "new"]);
    channel().says(order("awaiting_payment"));
    expect(told).toEqual(["awaiting_payment", "new"]);
  });

  it("says so when neither way has answered for 10 seconds, and takes it back with the next answer", async () => {
    answer = "offline";
    const { told } = follow();
    await seconds(9.9);
    expect(told).toEqual([]);
    await seconds(0.2);
    expect(told).toEqual(["no answer"]);
    await seconds(20);
    expect(told).toEqual(["no answer"]);
    answer = order("preparing");
    await seconds(10);
    expect(told).toEqual(["no answer", "answered", "preparing"]);
  });

  it("does not wait for ever for one question: it is given up after 10 seconds, and asked again", async () => {
    answer = "silent";
    const { told } = follow();
    await seconds(10);
    expect(told).toEqual(["no answer"]);
    answer = order("new");
    await seconds(1);
    expect(asked).toEqual([0, 10]);
    expect(told).toEqual(["no answer", "answered", "new"]);
  });

  it("a live channel that says it is open and brings nothing is no answer either, after a payment", async () => {
    Socket.refused = false;
    const { told } = follow(order("awaiting_payment"));
    channel().opens();
    answer = "offline";
    askUntilPaid(token);
    await seconds(10);
    expect(told).toEqual(["no answer"]);
    // Its next word is one.
    channel().says(order("new"));
    expect(told).toEqual(["no answer", "answered", "new"]);
  });

  it("asks nothing in the background, and once when the customer comes back", async () => {
    Socket.refused = false;
    const { told } = follow();
    channel().opens();
    await seconds(1);
    view("hidden");
    channel().onclose?.({ code: 1006 });
    Socket.refused = true;
    await seconds(300);
    expect(asked).toEqual([0]);
    answer = "offline";
    view("visible");
    await seconds(0);
    expect(asked).toEqual([0, 301]);
    // Away again before anyone could say that no answer came.
    view("hidden");
    await seconds(60);
    expect(told).toEqual(["new"]);
    answer = order("ready");
    view("visible");
    await seconds(0);
    expect(asked).toEqual([0, 301, 361]);
    expect(told).toEqual(["new", "ready"]);
  });

  it("a question that has no answer is asked again, also while the live channel claims to be open", async () => {
    Socket.refused = false;
    const { told } = follow();
    channel().opens();
    await seconds(5);
    // Back from another network: the phone still takes the old connection for an open one.
    view("hidden");
    answer = "offline";
    view("visible");
    await seconds(25);
    expect(asked).toEqual([0, 5, 15, 25]);
    expect(told).toEqual(["new", "no answer"]);
    answer = order("ready");
    await seconds(60);
    expect(asked).toEqual([0, 5, 15, 25, 35]);
    expect(told).toEqual(["new", "no answer", "answered", "ready"]);
  });

  it("opened in the background, it asks when it is first seen", async () => {
    page.visibilityState = "hidden";
    follow();
    await seconds(60);
    expect(asked).toEqual([]);
    view("visible");
    await seconds(0);
    expect(asked).toEqual([60]);
  });

  it("refused for asking too often, it waits longer from then on, and says nothing", async () => {
    answer = { code: "rate_limited" };
    const { told } = follow();
    await seconds(1);
    await seconds(19.5);
    expect(asked).toEqual([0, 20]);
    answer = order("new");
    await seconds(90);
    expect(asked).toEqual([0, 20, 50, 80, 110]);
    expect(told).toEqual(["new"]);
  });

  it("an order that is not there is told once, and nothing more is asked", async () => {
    answer = { code: "not_found" };
    const { told } = follow();
    await seconds(60);
    expect(told).toEqual(["refused: not_found"]);
    expect(asked).toEqual([0]);
    const sockets = Socket.all.length;
    await seconds(60);
    expect(Socket.all).toHaveLength(sockets);
  });

  it("a fault at the shop is not taken for an order that is not there: it is asked, and the channel is opened again", async () => {
    Socket.refused = false;
    const { told } = follow();
    channel().opens();
    channel().server({ type: "error", id: "1", payload: [{ message: "No.", extensions: { code: "internal" } }] });
    await seconds(16);
    expect(told).toEqual(["new"]);
    expect(asked).toEqual([0, 10]);
    expect(Socket.all).toHaveLength(2);
    // Ended by the shop with the order still on its way: the same.
    channel().opens();
    channel().says(order("preparing"));
    channel().server({ type: "complete", id: "1" });
    await seconds(16);
    expect(Socket.all).toHaveLength(3);
    expect(told).toEqual(["new", "preparing", "new"]);
  });

  it("has one channel and one question however many parts of the page follow the order", async () => {
    const bill = follow(order("awaiting_payment"));
    answer = order("awaiting_payment");
    await seconds(1);
    // The menu's strip, as the bill is put down with the order unpaid: told at once what the bill knows, and nothing is asked for it.
    const strip = follow();
    expect(strip.told).toEqual(["awaiting_payment"]);
    await seconds(10);
    expect(asked).toEqual([10]);
    answer = order("new");
    askUntilPaid(token);
    await seconds(0);
    expect(asked).toEqual([10, 11]);
    expect(bill.told).toEqual(["new"]);
    expect(strip.told).toEqual(["awaiting_payment", "new"]);
    // One leaves: the other is still told. The last to leave ends it.
    bill.stop();
    answer = order("preparing");
    await seconds(10);
    expect(bill.told).toEqual(["new"]);
    expect(strip.told).toEqual(["awaiting_payment", "new", "preparing"]);
    strip.stop();
    const [questions, sockets] = [asked.length, Socket.all.length];
    await seconds(60);
    expect([asked.length, Socket.all.length]).toEqual([questions, sockets]);
  });

  it("stops once the order is over, but not while it is still to be paid at the shop or refunded", async () => {
    const atShop = (status: string) => ({ payment: { method: "at_shop", status } });
    answer = order("completed", atShop("due"));
    follow();
    await seconds(11);
    answer = order("completed", atShop("paid"));
    await seconds(60);
    expect(asked).toEqual([0, 10, 20]);
    stops.pop()?.();

    asked = [];
    started = performance.now();
    answer = order("cancelled", { refund: "pending" });
    follow();
    await seconds(11);
    answer = order("cancelled", { refund: "refunded" });
    await seconds(60);
    expect(asked).toEqual([0, 10, 20]);
    stops.pop()?.();

    asked = [];
    started = performance.now();
    answer = order("expired");
    const { told } = follow();
    await seconds(60);
    expect(asked).toEqual([0]);
    expect(told).toEqual(["expired"]);
  });

  it("what was typed for the order is cleared once the shop has it, and kept while its payment waits, ran out or was given up (DAN-211, text 28)", async () => {
    for (const status of ["awaiting_payment", "expired", "cancelled", "new", "preparing"]) {
      setAnswer("way", "delivery");
      setAnswer("address", "5 Long Road");
      sentAs(token);
      answer = order(status);
      follow();
      await seconds(1);
      stops.pop()?.();
      const goes = status === "new" || status === "preparing";
      expect(readAnswers(), status).toMatchObject(goes ? { way: null, address: "" } : { way: "delivery", address: "5 Long Road" });
    }
  });
});

/**
 * A bank transfer that ran out of time, or that the shop marked not received
 * (DAN-272): the shop can still mark it Paid, and the cloud keeps the live
 * channel open for it, so it is followed for as long as the page is open.
 */
describe("a transfer that was not made (DAN-272)", () => {
  const byBank = (status: string) => order(status, { payment: { method: "bank_transfer", status: status === "new" ? "paid" : "due" } });

  for (const ended of ["expired", "rejected"]) {
    it(`${ended}: is asked for every 10 seconds while the live channel is refused, and is the order once the shop presses Paid`, async () => {
      answer = byBank(ended);
      const { told } = follow();
      await seconds(25);
      expect(asked).toEqual([0, 10, 20]);
      answer = byBank("new");
      await seconds(10);
      expect(told).toEqual([ended, "new"]);
    });

    it(`${ended}: the live channel brings a late Paid, days later too, and nothing is asked meanwhile`, async () => {
      Socket.refused = false;
      answer = byBank(ended);
      const { told } = follow();
      channel().opens();
      channel().says(byBank(ended));
      await seconds(3 * 24 * 3600);
      expect(asked).toEqual([0]);
      channel().says(byBank("new"));
      expect(told).toEqual([ended, "new"]);
    });
  }

  it("a live channel ended by a fault at the shop is opened again", async () => {
    Socket.refused = false;
    answer = byBank("expired");
    follow();
    channel().opens();
    channel().says(byBank("expired"));
    channel().server({ type: "complete", id: "1" });
    await seconds(16);
    expect(Socket.all).toHaveLength(2);
  });

  it("is asked for less often once the shop refuses for asking too often", async () => {
    answer = byBank("expired");
    follow();
    await seconds(1);
    answer = { code: "rate_limited" };
    await seconds(60);
    expect(asked).toEqual([0, 10, 30, 60]);
  });

  it("is not asked for while the tab is hidden, and once when it is seen again", async () => {
    answer = byBank("expired");
    const { told } = follow();
    await seconds(1);
    view("hidden");
    await seconds(3600);
    expect(asked).toEqual([0]);
    answer = byBank("new");
    view("visible");
    await seconds(0);
    expect(asked).toEqual([0, 3601]);
    expect(told).toEqual(["expired", "new"]);
  });

  it("an unpaid card order that ran out is followed no more", async () => {
    answer = order("expired", { payment: { method: "card", status: "due" } });
    follow();
    await seconds(60);
    expect(asked).toEqual([0]);
  });
});

/**
 * An order that is over is followed no more, and the shop can still change it:
 * a refund made by hand, a ticket put back. The page reads it once more each
 * time the customer comes back to it (DAN-211, text 26).
 */
describe("an order that is over, when the page comes back into view (DAN-211, text 26)", () => {
  const cancelled = (refund: string) => order("cancelled", { refund });

  it("is read once each time, never while the page is hidden, and not in a loop", async () => {
    Socket.refused = false;
    answer = cancelled("failed");
    const { told, stop } = follow();
    await seconds(1);
    view("hidden");
    answer = cancelled("refunded");
    await seconds(600);
    expect(asked).toEqual([0]);
    view("visible");
    await seconds(0);
    expect(asked).toEqual([0, 601]);
    expect(told).toEqual(["cancelled", "cancelled"]);
    await seconds(600);
    expect(asked).toEqual([0, 601]);
    // Again, with nothing new to say.
    view("hidden");
    view("visible");
    await seconds(0);
    expect(asked).toEqual([0, 601, 1201]);
    expect(told).toEqual(["cancelled", "cancelled"]);
    // The page is left: nothing is asked any more.
    stop();
    view("hidden");
    view("visible");
    await seconds(60);
    expect(asked).toEqual([0, 601, 1201]);
  });

  it("a reading that fails says nothing, however it fails, and the next return reads again", async () => {
    Socket.refused = false;
    answer = order("completed");
    const { told } = follow();
    await seconds(1);
    for (const failure of ["offline", { code: "internal" }, { code: "not_found" }, { code: "rate_limited" }, "silent"] as Answer[]) {
      view("hidden");
      answer = failure;
      view("visible");
      await seconds(30);
    }
    expect(asked).toEqual([0, 1, 31, 61, 91, 121]);
    expect(told).toEqual(["completed"]);
    view("hidden");
    answer = order("cancelled", { refund: "refunded" });
    view("visible");
    await seconds(0);
    expect(told).toEqual(["completed", "cancelled"]);
  });

  it("put back on its way by the shop, it is followed again", async () => {
    Socket.refused = false;
    answer = order("completed");
    const { told } = follow();
    await seconds(1);
    const before = Socket.all.length;
    view("hidden");
    answer = order("ready");
    view("visible");
    await seconds(0);
    expect(told).toEqual(["completed", "ready"]);
    // A live channel of its own again, and what it says is heard.
    expect(Socket.all.length).toBe(before + 1);
    channel().opens();
    channel().says(order("preparing"));
    await seconds(60);
    expect(told).toEqual(["completed", "ready", "preparing"]);
    expect(asked).toEqual([0, 1]);
  });

  it("put back while the live channel is refused, it is asked for every 10 seconds again", async () => {
    answer = order("completed");
    const { told } = follow();
    await seconds(1);
    view("hidden");
    answer = order("ready");
    view("visible");
    await seconds(25);
    expect(asked).toEqual([0, 1, 11, 21]);
    expect(told).toEqual(["completed", "ready"]);
  });

  it("left by its only follower as that reading is told, opens no live channel", async () => {
    Socket.refused = false;
    answer = order("completed");
    const told: string[] = [];
    const stop = followOrder(
      token,
      {
        onData: ({ order: next }) => {
          told.push(next.status);
          if (next.status === "ready") stop();
        },
      },
      { fetchImpl, WebSocketImpl: Socket as unknown as typeof WebSocket, base: "https://api.shop.example", shop: "goldendragon" },
    );
    await seconds(1);
    const before = Socket.all.length;
    view("hidden");
    answer = order("ready");
    view("visible");
    await seconds(60);
    expect(told).toEqual(["completed", "ready"]);
    expect(Socket.all.length).toBe(before);
    expect(asked).toEqual([0, 1]);
  });
});
