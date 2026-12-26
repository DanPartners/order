import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const call = vi.fn();
vi.mock("./api", () => ({ call: (...args: unknown[]) => call(...args), loadOrder: vi.fn(), apiBase: () => null, shopName: () => "shop" }));

const store = () => {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
    all: () => [...kept.values()].join(),
  };
};

const KEY = "k".repeat(32);
const CODE = "abcd2345";
const seat = { token: "tok", tableId: "t1", key: KEY, name: "1", status: "open" as const };
const now = (patch: object = {}) => ({ table: { name: "1", status: "open", tableId: "t1", key: KEY, code: CODE, ...patch } });
const joins = () => call.mock.calls.filter(([query]) => String(query).includes("joinTable")).length;

let tab: ReturnType<typeof store>;
let browser: ReturnType<typeof store>;
let replaced: string[];
/** A refusal as the page loaded now knows it. */
const refusal = async (code: string) => new (await import("./api-error")).ApiError(code, "no");

/** A page: a tab of its own unless it is the same one reloaded, with the browser's store as it was. */
function page(search = "", sameTab = false) {
  vi.resetModules();
  if (!sameTab) tab = store();
  vi.stubGlobal("window", {
    sessionStorage: tab,
    localStorage: browser,
    location: { search, pathname: "/", hash: "" },
    history: { state: {}, replaceState: (_: unknown, __: string, url: string) => replaced.push(url) },
  });
  return import("./table");
}

beforeEach(() => {
  call.mockReset();
  browser = store();
  replaced = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function seated() {
  const table = await page();
  table.setSeat(seat);
  table.keepCard("tok", CODE);
  return table;
}

describe("a phone keeps its seat (DAN-211, text 60)", () => {
  it("keeps the token, the table and the card, and not the table's key", async () => {
    await seated();
    expect(browser.all()).toContain("tok");
    expect(browser.all()).toContain(CODE);
    expect(browser.all()).not.toContain(KEY);
  });

  it("sits where it sat when the card is scanned again in a new tab, without joining", async () => {
    await seated();
    const table = await page();
    call.mockResolvedValueOnce(now());
    expect(await table.seatAtCard(CODE)).toEqual(seat);
    expect(joins()).toBe(0);
  });

  it.each([
    ["closed", () => call.mockResolvedValueOnce(now({ status: "closed", key: null, code: null }))],
    ["not known", async () => void call.mockRejectedValueOnce(await refusal("table_closed"))],
  ])("forgets a seat that is %s, and joins", async (_, answer) => {
    await seated();
    const table = await page();
    await answer();
    call.mockResolvedValueOnce({ joinTable: { ...seat, token: "new" } });
    expect((await table.seatAtCard(CODE)).token).toBe("new");
    expect(browser.all()).toBe("");
  });

  it("keeps the seat it has while another table's card has not sat it down", async () => {
    await seated();
    const table = await page();
    call.mockResolvedValueOnce(now());
    call.mockRejectedValueOnce(await refusal("table_not_open"));
    await expect(table.seatAtCard("zzzz2345")).rejects.toMatchObject({ code: "table_not_open" });
    expect(browser.all()).toContain("tok");
  });

  it("neither forgets nor joins while the shop cannot be asked", async () => {
    await seated();
    const table = await page();
    call.mockRejectedValueOnce(await refusal("unreachable"));
    await expect(table.seatAtCard(CODE)).rejects.toMatchObject({ code: "unreachable" });
    expect(joins()).toBe(0);
    expect(browser.all()).toContain("tok");
  });

  it("sits again when a page is opened with no table in the address, and forgets a closed one without a word", async () => {
    await seated();
    let table = await page();
    call.mockResolvedValueOnce(now());
    await table.adoptTableFromAddress("");
    expect(table.heldSeat()).toEqual(seat);

    table = await page();
    call.mockResolvedValueOnce(now({ status: "closed", key: null, code: null }));
    await table.adoptTableFromAddress("");
    expect(table.heldSeat()).toBeNull();
    expect(browser.all()).toBe("");
  });

  it("keeps it no longer than twelve hours", async () => {
    vi.useFakeTimers();
    await seated();
    vi.advanceTimersByTime(12 * 60 * 60 * 1000);
    const table = await page();
    await table.adoptTableFromAddress("");
    expect(call).not.toHaveBeenCalled();
    expect(browser.all()).toBe("");
  });

  it("ends with the table closing", async () => {
    const table = await seated();
    table.seatClosed();
    expect(browser.all()).toBe("");
  });

  it('ends with "Not at a table?", which takes the table out of the address too', async () => {
    const table = await page(`?t=t1&k=${KEY}`);
    table.setSeat(seat);
    table.leaveSeat();
    expect(browser.all()).toBe("");
    expect(table.heldSeat()).toBeNull();
    expect(replaced).toEqual(["/"]);
    // Nor does an older entry of the history sit it down again.
    await table.adoptTableFromAddress(`?t=t1&k=${KEY}`);
    expect(joins()).toBe(0);
  });

  it("is not kept for a demo, whose tables have no card", async () => {
    const table = await page();
    table.setSeat({ ...seat, key: "" });
    expect(browser.all()).toBe("");
  });
});

describe("when the page a card opened asks again (DAN-211, text 60)", () => {
  it("after 5 seconds, 15 more, then every 30 where the shop cannot be reached; once a minute where too many ask", async () => {
    const { nextSeatTry } = await page();
    expect([1, 2, 3, 9].map((tries) => nextSeatTry("failed", tries, 0))).toEqual([5_000, 15_000, 30_000, 30_000]);
    expect(nextSeatTry("busy", 1, 0)).toBe(60_000);
    expect([0, 600_000].map((waited) => nextSeatTry("closed", 1, waited))).toEqual([30_000, 60_000]);
  });
});
