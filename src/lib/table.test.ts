import { describe, expect, it } from "vitest";
import { COPY, errorKey, loadErrorKey } from "./i18n";
import { closedUnder, nextTableTry, seatAddress, seatFrom, setTableNotice, tableCode, tableInAddress, tableNoticeCopy, tableToTry, withoutOldTable } from "./table";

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
    expect(COPY["zh-Hant"][tableNoticeCopy("table_gone", false, false)]).toBe("這張卡已失效，請問店員。");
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
  it("is told by the notice, at no table", () => {
    expect(closedUnder("closed", false)).toBe(true);
    expect(closedUnder("table_closed", false)).toBe(true);
    expect(closedUnder("closed", true)).toBe(false);
    expect(closedUnder("table_code_old", false)).toBe(false);
    expect(closedUnder(null, false)).toBe(false);
  });
});
