import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COPY, errorKey, loadErrorKey } from "./i18n";
import { adoptTableFromAddress, backToLeftSeat, closedNow, closedUnder, leaveSeat, leftSeat, nextTableTry, seatAddress, seatClosed, seatFrom, setSeat, setTableNotice, tableCode, tableInAddress, tableNoticeCopy, tableToTry, tableWords, withoutOldTable, type Seat } from "./table";

const call = vi.hoisted(() => vi.fn());
vi.mock("./api", async (original) => ({ ...(await original<typeof import("./api")>()), call }));

const KEY = "a".repeat(64);

describe("a table's card and link (DAN-130)", () => {
  it("takes a card's code as printed, and nothing else", () => {
    expect(tableCode("k7m2x9ab")).toBe("k7m2x9ab");
    expect(tableCode(" K7M2X9AB ")).toBe("k7m2x9ab");
    for (const bad of [null, "", "abc", "k7m2-x9ab", "<script>", "a".repeat(17)]) {
      expect(tableCode(bad)).toBeNull();
    }
  });

  it("reads a link's table and key, and an old card's table, from the address", () => {
    expect(tableInAddress(`?t=t1a2b3c4&k=${KEY}`)).toEqual({ kind: "link", table: "t1a2b3c4", key: KEY });
    expect(tableInAddress("?table=3")).toEqual({ kind: "old" });
    expect(tableInAddress(`?t=t1&k=short`)).toBeNull();
    expect(tableInAddress(`?t=<b>&k=${KEY}`)).toBeNull();
    expect(tableInAddress("?lang=zh")).toBeNull();
  });

  it("makes a joined table's address, which carries no table name", () => {
    expect(seatAddress({ tableId: "t1a2b3c4", key: KEY })).toBe(`/?t=t1a2b3c4&k=${KEY}`);
  });

  it("drops an old card's table from the address and keeps the rest", () => {
    expect(withoutOldTable("?table=3&lang=zh")).toBe("?lang=zh");
    expect(withoutOldTable("?table=3")).toBe("");
  });

  it("keeps only a whole seat, at an open or paying table", () => {
    const seat = { token: "tok", tableId: "t1", key: KEY, name: "4", status: "open" };
    expect(seatFrom(seat)).toEqual(seat);
    expect(seatFrom({ ...seat, status: "paying" })).toMatchObject({ status: "paying" });
    expect(seatFrom({ ...seat, status: "closed" })).toBeNull();
    expect(seatFrom({ ...seat, token: "" })).toBeNull();
    expect(seatFrom({ ...seat, name: "x".repeat(41) })).toBeNull();
    expect(seatFrom("4")).toBeNull();
    expect(seatFrom(null)).toBeNull();
  });

  it("keeps a seat a demo gave, which has no key, and still needs the rest", () => {
    const seat = { token: "tok", tableId: "t1", key: "", name: "4", status: "open" };
    expect(seatFrom(seat)).toEqual(seat);
    expect(seatFrom({ ...seat, key: undefined })).toBeNull();
    expect(seatFrom({ ...seat, key: 4 })).toBeNull();
    expect(seatFrom({ ...seat, key: "k".repeat(129) })).toBeNull();
    expect(seatFrom({ ...seat, token: "" })).toBeNull();
  });
});

describe("what a table's guest is told when the shop is closed (DAN-274)", () => {
  it("asks them to ask a member of staff, never to telephone or to come back later", () => {
    expect(tableWords("notTakingOrders", true)).toBe("notTakingOrdersTable");
    expect(tableWords("shopClosedNow", true)).toBe("shopClosedNowTable");
    expect(tableWords("errSoldOut", true)).toBe("errSoldOut");
    expect(tableNoticeCopy("not_taking_orders", false, false)).toBe("notTakingOrdersTable");
    for (const locale of ["en", "zh-Hant"] as const) for (const key of ["notTakingOrdersTable", "shopClosedNowTable"] as const) expect(COPY[locale][key]).not.toMatch(/call the shop|later|致電|稍後/i);
  });

  it("leaves everybody else's words as they are", () => {
    expect(tableWords("notTakingOrders", false)).toBe("notTakingOrders");
    expect(tableWords("shopClosedNow", false)).toBe("shopClosedNow");
  });
});

describe("why the phone is not at a table", () => {
  it("tells a shop's guest to scan the card again", () => {
    expect(tableNoticeCopy("closed", false, false)).toBe("tableClosed");
    expect(tableNoticeCopy("table_closed", false, false)).toBe("tableClosed");
  });

  it("tells a demo's visitor the table closed, and points at the button only where the menu offers one (RK, 17 Dec 2026)", () => {
    expect(tableNoticeCopy("closed", true, true)).toBe("demoTableClosedSit");
    expect(tableNoticeCopy("table_closed", true, true)).toBe("demoTableClosedSit");
    expect(tableNoticeCopy("closed", true, false)).toBe("demoTableClosed");
  });

  it("leaves every other notice as it is, at a demo too", () => {
    for (const notice of ["old_link", "table_code_old", "table_not_open", "table_off", "demo_tables_full", "rate_limited"]) {
      expect(tableNoticeCopy(notice, true, true)).toBe(tableNoticeCopy(notice, false, false));
    }
    expect(tableNoticeCopy("demo_tables_full", true, true)).toBe("demoTablesFull");
  });

  it("sends a guest whose card is dead to the staff, and one with an old code to the card (DAN-211, text 32)", () => {
    expect(COPY.en[tableNoticeCopy("table_gone", false, false)]).toBe("This card no longer works. Ask a member of staff.");
    expect(COPY["zh-Hant"][tableNoticeCopy("table_gone", false, false)]).toBe("這張卡已失效，請向員工查詢。");
    expect(tableNoticeCopy("table_code_old", false, false)).toBe("tableCodeOld");
    // Another try of the same card would not help.
    setTableNotice("table_gone", "abcd2345");
    expect(tableToTry("table_gone", "")).toBeNull();
    setTableNotice(null);
  });

  it("says of the Wi-Fi, and not of orders, that too many phones asked (DAN-260)", () => {
    expect(tableNoticeCopy("rate_limited", false, false)).toBe("wifiFull");
    expect(loadErrorKey("rate_limited")).toBe("wifiFull");
    expect(loadErrorKey("unreachable")).toBe("unreachable");
    // An order refused keeps its own words.
    expect(errorKey("rate_limited")).toBe("errLimited");
  });
});

describe("a phone that could not sit down yet (DAN-260)", () => {
  it("asks every 30 seconds for ten minutes, then once a minute, however long it waits", () => {
    expect([0, 30_000, 599_999].map(nextTableTry)).toEqual([30_000, 30_000, 30_000]);
    expect([600_000, 3_600_000, 86_400_000].map(nextTableTry)).toEqual([60_000, 60_000, 60_000]);
  });

  it("can try the card it scanned again, where that may help", () => {
    setTableNotice("rate_limited", "abcd2345");
    expect(tableToTry("rate_limited", "")).toEqual({ card: "/t/abcd2345" });
    setTableNotice("table_full", "abcd2345");
    expect(tableToTry("table_full", "")).toBeNull();
    // Nothing of the card before is left for the next refusal.
    setTableNotice("rate_limited");
    expect(tableToTry("rate_limited", "")).toBeNull();
    expect(tableToTry("rate_limited", "?t=t3&k=abcdefghijklmnop")).toBe("link");
    expect(tableToTry("table_code_old", "?t=t3&k=abcdefghijklmnop")).toBeNull();
    setTableNotice(null);
  });
});

describe("a table that closed under the phone (DAN-274)", () => {
  const seat: Seat = { token: "tok", tableId: "t1", key: KEY, name: "1", status: "open" };
  const link = `?t=t1&k=${KEY}`;
  let kept: Map<string, string>;
  let address: { host: string; pathname: string; search: string; hash: string };
  let replaced: unknown[][];

  beforeEach(() => {
    kept = new Map();
    address = { host: "order.dan.partners", pathname: "/golden", search: link, hash: "" };
    replaced = [];
    vi.stubGlobal("window", {
      location: address,
      sessionStorage: {
        getItem: (name: string) => kept.get(name) ?? null,
        setItem: (name: string, value: string) => void kept.set(name, value),
        removeItem: (name: string) => void kept.delete(name),
      },
      history: {
        state: { __NA: true, danBill: 2 },
        replaceState: (state: unknown, title: string, url: string) => {
          replaced.push([state, title, url]);
          const to = new URL(url, "https://order.dan.partners");
          address.search = to.search;
          address.hash = to.hash;
        },
      },
    });
    setSeat(null);
    setTableNotice(null);
    call.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("is told by the notice, at no table", () => {
    expect(closedUnder("closed", false)).toBe(true);
    expect(closedUnder("table_closed", false)).toBe(true);
    expect(closedUnder("closed", true)).toBe(false);
    expect(closedUnder("table_code_old", false)).toBe(false);
    expect(closedUnder(null, false)).toBe(false);
  });

  it("stays so when the next card scanned is refused, until the guest asks for collection or sits down", () => {
    setSeat(seat);
    seatClosed();
    expect(closedNow()).toBe(true);
    setTableNotice("table_code_old");
    expect(closedNow()).toBe(true);
    // "Order for collection" takes the notice away.
    setTableNotice(null);
    expect(closedNow()).toBe(false);

    setSeat(seat);
    expect(closedNow()).toBe(false);
    // A card refused where no table had closed under the phone holds nothing.
    setSeat(null);
    setTableNotice("table_code_old");
    expect(closedNow()).toBe(false);
  });

  it("takes the table out of the page's address, and keeps the rest of it", () => {
    address.search = `${link}&lang=zh`;
    address.hash = "#order";
    setSeat(seat);
    seatClosed();
    expect(replaced).toHaveLength(1);
    expect(replaced[0][2]).toBe("/golden?lang=zh#order");
    // Without the framework's own mark, so that it hears of the new address.
    expect(replaced[0][0]).not.toHaveProperty("__NA");
    expect(replaced[0][0]).toMatchObject({ danBill: 2 });
  });

  it("does not sit the phone down again from an address that still has the closed table", async () => {
    setSeat(seat);
    seatClosed();
    address.search = link;
    await adoptTableFromAddress(link);
    expect(call).not.toHaveBeenCalled();
    expect(address.search).toBe("");
  });

  it("sits it down from another table's link, and a scan forgets the closed one", async () => {
    setSeat(seat);
    seatClosed();
    call.mockResolvedValue({ joinTable: { token: "tok2", tableId: "t2", key: KEY, name: "2", status: "open" } });
    await adoptTableFromAddress(`?t=t2&k=${KEY}`);
    expect(call).toHaveBeenCalledTimes(1);
    // Scanned: table 1 once more, and left again with no close. Its link counts as before.
    setSeat(seat);
    setSeat(null);
    await adoptTableFromAddress(link);
    expect(call).toHaveBeenCalledTimes(2);
  });

  it("keeps the seat that 'Not at a table?' puts down, to go back to it", () => {
    setSeat(seat);
    leaveSeat();
    expect(leftSeat()).toEqual(seat);
    backToLeftSeat();
    expect(leftSeat()).toBeNull();
    expect(JSON.parse(kept.get("dan.customer.seat:golden")!)).toEqual(seat);
  });

  it("has nothing to go back to once a table closed or one was scanned", () => {
    setSeat(seat);
    leaveSeat();
    seatClosed();
    expect(leftSeat()).toBeNull();
    setSeat(seat);
    leaveSeat();
    setSeat({ ...seat, tableId: "t2", token: "tok2" });
    expect(leftSeat()).toBeNull();
  });
});
