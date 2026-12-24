import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { live, liveUrl } from "./live";

/** A stand-in WebSocket that records what is sent and lets a test play the server. */
class FakeSocket {
  static all: FakeSocket[] = [];
  sent: Record<string, unknown>[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(
    readonly url: string,
    readonly protocol: string,
  ) {
    FakeSocket.all.push(this);
  }
  send(text: string) {
    this.sent.push(JSON.parse(text) as Record<string, unknown>);
  }
  close() {
    this.onclose?.({ code: 1000 });
  }
  server(message: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}

function start(overrides: Partial<Parameters<typeof live>[0]> = {}) {
  FakeSocket.all = [];
  const events = { data: [] as unknown[], opened: 0, done: 0, refused: [] as string[] };
  const stop = live({
    base: "https://api.shop.example/",
    payload: { token: "t" },
    query: "subscription { x }",
    onData: (data) => events.data.push(data),
    onOpen: () => (events.opened += 1),
    onDone: () => (events.done += 1),
    onRefused: (code) => events.refused.push(code),
    WebSocketImpl: FakeSocket as unknown as typeof WebSocket,
    ...overrides,
  });
  return { events, stop, socket: () => FakeSocket.all[FakeSocket.all.length - 1] };
}

describe("live channel", () => {
  it("connects with the protocol, signs in, then subscribes", () => {
    const { events, socket } = start();
    expect(socket().url).toBe("wss://api.shop.example/graphql/ws");
    expect(socket().protocol).toBe("graphql-transport-ws");
    socket().onopen?.();
    expect(socket().sent[0]).toEqual({ type: "connection_init", payload: { token: "t" } });
    socket().server({ type: "connection_ack" });
    expect(socket().sent[1]).toMatchObject({ type: "subscribe", id: "1", payload: { query: "subscription { x }" } });
    expect(events.opened).toBe(1);
    socket().server({ type: "next", id: "1", payload: { data: { x: 1 } } });
    socket().server({ type: "ping" });
    expect(socket().sent[2]).toEqual({ type: "pong" });
    expect(events.data).toEqual([{ x: 1 }]);
  });

  it("reconnects after a drop and opens again, so the page can resync", () => {
    vi.useFakeTimers();
    const { events, socket } = start();
    socket().onopen?.();
    socket().server({ type: "connection_ack" });
    socket().onclose?.({ code: 1006 });
    expect(FakeSocket.all).toHaveLength(1);
    vi.advanceTimersByTime(20_000);
    expect(FakeSocket.all).toHaveLength(2);
    socket().onopen?.();
    socket().server({ type: "connection_ack" });
    expect(events.opened).toBe(2);
    vi.useRealTimers();
  });

  it("stops for good on a refused sign-in, an error or a finished subscription", () => {
    vi.useFakeTimers();
    const refused = start();
    refused.socket().onopen?.();
    refused.socket().onclose?.({ code: 1002 });
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(1);
    expect(refused.events.refused).toEqual(["unauthorized"]);

    const errored = start();
    errored.socket().server({ type: "connection_ack" });
    errored.socket().server({ type: "next", id: "1", payload: { errors: [{ extensions: { code: "not_found" } }] } });
    expect(errored.events.refused).toEqual(["not_found"]);

    const done = start();
    done.socket().server({ type: "connection_ack" });
    done.socket().server({ type: "complete", id: "1" });
    vi.advanceTimersByTime(60_000);
    expect(done.events.done).toBe(1);
    expect(FakeSocket.all).toHaveLength(1);
    vi.useRealTimers();
  });

  describe("gone quiet (DAN-266)", () => {
    /** What the page hears of being seen again, and whether it is in the background. */
    let page: { seen: Set<() => void>; visibilityState: string };
    beforeEach(() => {
      vi.useFakeTimers();
      page = { seen: new Set(), visibilityState: "visible" };
      vi.stubGlobal("document", {
        get visibilityState() {
          return page.visibilityState;
        },
        addEventListener: (_: string, listener: () => void) => page.seen.add(listener),
        removeEventListener: (_: string, listener: () => void) => page.seen.delete(listener),
      });
      // A connection that is dead says nothing when it is closed either.
      vi.spyOn(FakeSocket.prototype, "close").mockImplementation(() => undefined);
    });
    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    });
    const accept = (socket: FakeSocket) => {
      socket.onopen?.();
      socket.server({ type: "connection_ack" });
    };

    it("a shop that says nothing after its first word: another connection is made at 45 seconds, without waiting for the old one to close", () => {
      const statuses: string[] = [];
      const { events, socket } = start({ onStatus: (status) => statuses.push(status) });
      accept(socket());
      const old = socket();
      vi.advanceTimersByTime(44_900);
      expect(FakeSocket.all).toHaveLength(1);
      vi.advanceTimersByTime(100);
      expect(FakeSocket.all).toHaveLength(2);
      expect(old.close).toHaveBeenCalledOnce();
      expect(statuses).toEqual(["connecting", "live", "connecting"]);
      accept(socket());

      // The old one speaks and closes after all: nothing is taken from it, and it takes nothing with it.
      old.server({ type: "next", id: "1", payload: { data: { x: "late" } } });
      old.server({ type: "complete", id: "1" });
      old.onclose?.({ code: 1006 });
      socket().server({ type: "next", id: "1", payload: { data: { x: "new" } } });
      expect(events).toMatchObject({ data: [{ x: "new" }], opened: 2, done: 0 });
      expect(statuses.at(-1)).toBe("live");
      vi.advanceTimersByTime(40_000);
      expect(FakeSocket.all).toHaveLength(2);
    });

    it("a connection that never answers at all is given up after the same time, and tried again", () => {
      const { socket } = start();
      const first = socket();
      vi.advanceTimersByTime(45_000);
      expect(FakeSocket.all).toHaveLength(2);
      // Let in at last, when another has its place: it is not signed in with.
      first.onopen?.();
      expect(first.sent).toEqual([]);
      vi.advanceTimersByTime(45_000);
      expect(FakeSocket.all).toHaveLength(3);
    });

    it("a slow connection that is alive is left alone", () => {
      const { socket } = start();
      vi.advanceTimersByTime(40_000);
      accept(socket());
      for (let pings = 0; pings < 20; pings += 1) {
        vi.advanceTimersByTime(40_000);
        socket().server({ type: "ping" });
      }
      expect(FakeSocket.all).toHaveLength(1);
    });

    it("a shop that refuses every time is tried after the usual waits, one connection at a time", () => {
      const { socket } = start();
      for (let tries = 1; tries <= 8; tries += 1) {
        expect(FakeSocket.all).toHaveLength(tries);
        socket().onclose?.({ code: 1006 });
        vi.advanceTimersByTime(300);
        expect(FakeSocket.all).toHaveLength(tries);
        vi.advanceTimersToNextTimer();
      }
    });

    it("seen again after the phone slept, a connection quiet for that long is replaced at once", () => {
      const { socket, stop } = start();
      accept(socket());
      const look = () => [...page.seen].forEach((listener) => listener());
      // Asleep, no timer runs: only the time goes on.
      vi.setSystemTime(Date.now() + 30_000);
      look();
      expect(FakeSocket.all).toHaveLength(1);
      vi.setSystemTime(Date.now() + 30_000);
      page.visibilityState = "hidden";
      look();
      expect(FakeSocket.all).toHaveLength(1);
      page.visibilityState = "visible";
      look();
      expect(FakeSocket.all).toHaveLength(2);
      look();
      expect(FakeSocket.all).toHaveLength(2);

      stop();
      vi.advanceTimersByTime(120_000);
      expect(FakeSocket.all).toHaveLength(2);
      expect(page.seen.size).toBe(0);
    });
  });

  it("turns an http address into a ws one", () => {
    expect(liveUrl("http://192.168.1.20:2283")).toBe("ws://192.168.1.20:2283/graphql/ws");
    expect(liveUrl("https://shop.example/dan/")).toBe("wss://shop.example/dan/graphql/ws");
    expect(liveUrl("https://cloud.dan.partners", { shop: "goldendragon.dan.partners" })).toBe("wss://cloud.dan.partners/graphql/ws?shop=goldendragon.dan.partners");
  });
});
