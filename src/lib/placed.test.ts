import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The orders this browser keeps per shop (DAN-89; DAN-211, text 31): the menu leads back to each until it is over. */
describe("this browser's latest order", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.UTC(2026, 11, 25, 12));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  function browser(pathname: string, local: Map<string, string>) {
    const store = (map: Map<string, string>) => ({
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => void map.set(key, value),
      removeItem: (key: string) => void map.delete(key),
    });
    // What the browser tells one tab of another's writes to storage.
    const tabs = new EventTarget();
    vi.stubGlobal("window", { location: { host: "order.dan.partners", pathname }, localStorage: store(local), sessionStorage: store(new Map()), addEventListener: tabs.addEventListener.bind(tabs), removeEventListener: tabs.removeEventListener.bind(tabs), dispatchEvent: tabs.dispatchEvent.bind(tabs) });
    vi.resetModules();
    return import("./placed");
  }

  const first = "a".repeat(32);
  const second = "b".repeat(32);
  const tokens = (shop: { keptOrders: () => { token: string }[] }) => shop.keptOrders().map((order) => order.token);
  /** An order's code by a number: 32 hex characters, as the cloud's are. */
  const code = (n: number) => n.toString(16).padStart(32, "0");
  const HOUR = 3_600_000;
  const at = (ms: number) => vi.setSystemTime(ms);

  it("is kept per shop, the newest one first", async () => {
    const local = new Map<string, string>();
    const golden = await browser("/goldendragon", local);
    golden.notePlaced(first);
    expect(golden.latestOrder()).toBe(first);
    const lotus = await browser("/lotus/checkout", local);
    expect(lotus.latestOrder()).toBeNull();
    lotus.noteLatest(second);
    expect((await browser("/goldendragon/order/x", local)).latestOrder()).toBe(first);
    expect((await browser("/lotus", local)).latestOrder()).toBe(second);
  });

  it("is forgotten once over, and the others stay", async () => {
    const local = new Map<string, string>();
    const shop = await browser("/goldendragon", local);
    shop.noteLatest(first);
    shop.noteLatest(second);
    shop.forgetLatest(first);
    expect(shop.latestOrder()).toBe(second);
    shop.forgetLatest(second);
    expect(shop.latestOrder()).toBeNull();
  });

  it("keeps two orders, the newest first, however they were heard of again", async () => {
    const shop = await browser("/goldendragon", new Map());
    shop.notePlaced(first);
    at(Date.now() + 60_000);
    shop.notePlaced(second);
    expect(tokens(shop)).toEqual([second, first]);
    // The first one's page is opened again, and the bill hands it over again: it stays where it was.
    shop.noteLatest(first, Date.now() - 60_000);
    shop.notePlaced(first);
    expect(tokens(shop)).toEqual([second, first]);
  });

  it("keeps five at most, the oldest going first", async () => {
    const shop = await browser("/goldendragon", new Map());
    for (let n = 1; n <= 6; n++) {
      at(Date.now() + 60_000);
      shop.notePlaced(code(n));
    }
    expect(tokens(shop)).toEqual([6, 5, 4, 3, 2].map(code));
  });

  it("lets somebody else's order add a line, but never take the place of one's own", async () => {
    const shop = await browser("/goldendragon", new Map());
    for (let n = 1; n <= 4; n++) {
      at(Date.now() + 60_000);
      shop.notePlaced(code(n));
    }
    // A friend's order, newer than all of them, takes the fifth line.
    at(Date.now() + 60_000);
    shop.noteLatest(code(9), Date.now());
    expect(tokens(shop)).toEqual([9, 4, 3, 2, 1].map(code));
    expect(shop.latestOrder()).toBe(code(4));
    // One more of one's own: the friend's goes, however new.
    at(Date.now() + 60_000);
    shop.notePlaced(code(5));
    expect(tokens(shop)).toEqual([5, 4, 3, 2, 1].map(code));
    // Five of one's own: the friend's opened now adds nothing.
    shop.noteLatest(code(9), Date.now());
    expect(tokens(shop)).toEqual([5, 4, 3, 2, 1].map(code));
  });

  it("gives no line to an order placed more than a day ago", async () => {
    const shop = await browser("/goldendragon", new Map());
    shop.notePlaced(first);
    at(Date.now() + 23 * HOUR);
    expect(tokens(shop)).toEqual([first]);
    at(Date.now() + 2 * HOUR);
    expect(tokens(shop)).toEqual([]);
    expect(shop.latestOrder()).toBeNull();
    // Opened by its link then, it is not given one either.
    shop.noteLatest(second, Date.now() - 25 * HOUR);
    expect(tokens(shop)).toEqual([]);
  });

  it("keeps the one order a phone kept before there was a list, and dates it by the shop's word", async () => {
    const local = new Map([["dan.latest:goldendragon", first]]);
    const shop = await browser("/goldendragon", local);
    expect(tokens(shop)).toEqual([first]);
    expect(shop.latestOrder()).toBe(first);
    at(Date.now() + 60_000);
    shop.notePlaced(second);
    expect(tokens(shop)).toEqual([second, first]);
    expect(local.get("dan.latest:goldendragon")).toBe(second);
    // Placed last week: the first word of the shop takes its line away.
    shop.noteLatest(first, Date.now() - 7 * 24 * HOUR);
    expect(tokens(shop)).toEqual([second]);
  });

  /** `latestOrder` as the ordering site has it on `main` (`cf60549`): what an old tab, and a page rolled back, reads. */
  const asOnMain = (local: Map<string, string>) => local.get("dan.latest:goldendragon") ?? null;

  it("writes the newest order where the page before the list reads it, and removes it only when there is none", async () => {
    const local = new Map<string, string>();
    const shop = await browser("/goldendragon", local);
    shop.notePlaced(first);
    expect(asOnMain(local)).toBe(first);
    at(Date.now() + 60_000);
    shop.notePlaced(second);
    expect(asOnMain(local)).toBe(second);
    // Somebody else's, newer: one's own stays the one carried on with.
    at(Date.now() + 60_000);
    shop.noteLatest(code(9), Date.now());
    expect(asOnMain(local)).toBe(second);
    shop.forgetLatest(second);
    expect(asOnMain(local)).toBe(first);
    shop.finishOrder(first);
    expect(asOnMain(local)).toBe(code(9));
    shop.forgetLatest(code(9));
    expect(asOnMain(local)).toBeNull();
  });

  it("gives a line to what an old tab writes after the list exists", async () => {
    const local = new Map<string, string>();
    const shop = await browser("/goldendragon", local);
    shop.notePlaced(first);
    local.set("dan.latest:goldendragon", second);
    expect(tokens(shop)).toEqual([first, second]);
    // Kept with the list from the next write on, though the old key then says the newest of one's own again.
    at(Date.now() + 60_000);
    shop.noteLatest(first);
    expect(asOnMain(local)).toBe(first);
    expect(tokens(shop)).toEqual([first, second]);
    // The shop's first word dates it.
    shop.noteLatest(second, Date.now());
    expect(tokens(shop)).toEqual([second, first]);
  });

  it("puts the old key back where an old tab has removed it, though the list has not changed", async () => {
    const local = new Map<string, string>();
    const shop = await browser("/goldendragon", local);
    shop.notePlaced(first);
    local.delete("dan.latest:goldendragon");
    shop.noteLatest(first);
    expect(asOnMain(local)).toBe(first);
  });

  it("keeps a collected order, out of sight, for half an hour, and brings its line back when it is open again", async () => {
    const shop = await browser("/goldendragon", new Map());
    shop.notePlaced(first);
    const done = Date.now();
    expect(shop.finishOrder(first)).toBe(done);
    at(done + 10 * 60_000);
    // Heard of again, it is still finished when it first was.
    expect(shop.finishOrder(first)).toBe(done);
    expect(shop.keptOrders()).toEqual([expect.objectContaining({ token: first, doneAt: done })]);
    expect(shop.latestOrder()).toBeNull();
    shop.noteLatest(first);
    expect(shop.keptOrders()[0]).not.toHaveProperty("doneAt");
    expect(shop.latestOrder()).toBe(first);
    shop.finishOrder(first);
    at(Date.now() + 30 * 60_000);
    expect(tokens(shop)).toEqual([]);
    // Nothing to keep for an order this phone has no line for.
    expect(shop.finishOrder(second)).toBeNull();
  });

  it("tells whoever draws the lines that they changed, and only then", async () => {
    const shop = await browser("/goldendragon", new Map());
    const told = vi.fn();
    const stop = shop.subscribeKept(told);
    shop.notePlaced(first);
    expect(told).toHaveBeenCalledTimes(1);
    shop.noteLatest(first);
    expect(told).toHaveBeenCalledTimes(1);
    shop.forgetLatest(first);
    expect(told).toHaveBeenCalledTimes(2);
    stop();
    shop.notePlaced(second);
    expect(told).toHaveBeenCalledTimes(2);
  });

  it("tells it of another tab's change too, and only of this shop's list", async () => {
    const shop = await browser("/goldendragon", new Map());
    const told = vi.fn();
    const stop = shop.subscribeKept(told);
    const other = (key: string | null) => window.dispatchEvent(Object.assign(new Event("storage"), { key }));
    other("dan.orders:goldendragon");
    other(null);
    expect(told).toHaveBeenCalledTimes(2);
    // An old tab writes the one key it knows.
    other("dan.latest:goldendragon");
    expect(told).toHaveBeenCalledTimes(3);
    other("dan.orders:lotus");
    other("dan.basket:goldendragon");
    expect(told).toHaveBeenCalledTimes(3);
    stop();
    other("dan.orders:goldendragon");
    expect(told).toHaveBeenCalledTimes(3);
  });

  it("forgets them all when the demo starts again, and reads rubbish as nothing", async () => {
    const local = new Map([["dan.latest:goldendragon", first]]);
    const shop = await browser("/goldendragon", local);
    shop.notePlaced(second);
    shop.forgetLatestOrder();
    expect(tokens(shop)).toEqual([]);
    for (const rubbish of ["{", '"x"', "[1,null,{}]"]) {
      local.set("dan.orders:goldendragon", rubbish);
      expect(tokens(shop), rubbish).toEqual([]);
    }
  });

  it("says why on the line of an order that ended badly, and nothing for the others", async () => {
    const { endedWords } = await browser("/goldendragon", new Map());
    const card = { method: "card", status: "due" } as const;
    expect(endedWords({ status: "cancelled", rejected: true, payment: card })).toBe("lineTurnedDown");
    expect(endedWords({ status: "cancelled", rejected: false, payment: card })).toBe("lineCancelled");
    expect(endedWords({ status: "cancelled", payment: card })).toBe("lineCancelled");
    expect(endedWords({ status: "expired", payment: card })).toBe("lineExpired");
    // A transfer that ran out may well have been sent: the line says the shop did not confirm it, never that it was not paid.
    expect(endedWords({ status: "expired", payment: { method: "bank_transfer", status: "due" } })).toBe("lineTransferLate");
    expect(endedWords({ status: "rejected", payment: { method: "bank_transfer", status: "due" } })).toBe("lineNoTransfer");
    for (const status of ["awaiting_payment", "new", "preparing", "ready", "completed"] as const) expect(endedWords({ status, payment: card })).toBeNull();
  });

  it("knows which orders are over", async () => {
    const { isOver } = await browser("/goldendragon", new Map());
    for (const status of ["completed", "cancelled", "rejected", "expired"]) expect(isOver(status)).toBe(true);
    for (const status of ["awaiting_payment", "new", "preparing", "ready"]) expect(isOver(status)).toBe(false);
  });
});
