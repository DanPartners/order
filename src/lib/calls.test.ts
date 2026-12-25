import { describe, expect, it } from "vitest";
import { callOffKey, CALL_KINDS, readCalls, SEEN_SHOWN_MS, shownCalls, UNANSWERED_MS, unanswered, unansweredAt, waiting, type TableCall } from "./calls";
import { COPY } from "./i18n";

const at = "2026-12-08T12:00:00.000Z";
const noon = Date.parse(at);

describe("calls from a table (DAN-132)", () => {
  it("keeps only what the site knows from the cloud's answer", () => {
    const read = readCalls("tok", {
      callable: ["water", "bill", "teapot", 3],
      calls: [{ kind: "water", at, seenAt: null }, { kind: "bill", at, seenAt: at }, { kind: "teapot", at }, { kind: "napkins" }, null],
    });
    expect(read).toEqual({
      token: "tok",
      callable: ["water", "bill"],
      calls: [
        { kind: "water", at, seenAt: null },
        { kind: "bill", at, seenAt: at },
      ],
    });
    // A cloud from before calls: nothing to call for.
    expect(readCalls("tok", {})).toEqual({ token: "tok", callable: [], calls: [] });
  });

  it("knows which calls are waiting for staff", () => {
    const calls: TableCall[] = [
      { kind: "water", at, seenAt: null },
      { kind: "bill", at, seenAt: at },
    ];
    expect(waiting(calls, "water")).toBe(true);
    expect(waiting(calls, "bill")).toBe(false);
    expect(waiting(calls, "napkins")).toBe(false);
  });

  it("shows waiting calls, and seen ones for ten minutes, in Dan's order", () => {
    const seen = (minutes: number) => new Date(noon - minutes * 60_000).toISOString();
    const calls: TableCall[] = [
      { kind: "bill", at, seenAt: null },
      { kind: "napkins", at, seenAt: seen(11) },
      { kind: "water", at, seenAt: seen(2) },
    ];
    expect(shownCalls(calls, noon).map((entry) => [entry.kind, entry.seenAt !== null])).toEqual([
      ["water", true],
      ["bill", false],
    ]);
    expect(shownCalls(calls, noon + SEEN_SHOWN_MS).map((entry) => entry.kind)).toEqual(["bill"]);
  });

  it("says a call has gone unanswered at five minutes, not before (DAN-211, text 54)", () => {
    const calls: TableCall[] = [{ kind: "water", at, seenAt: null }];
    expect(UNANSWERED_MS).toBe(5 * 60_000);
    expect(unansweredAt(calls)).toBe(noon + UNANSWERED_MS);
    expect(unanswered(calls, noon + UNANSWERED_MS - 1)).toBe(false);
    expect(unanswered(calls, noon + UNANSWERED_MS)).toBe(true);
    expect(unanswered(calls, noon + 60 * 60_000)).toBe(true);
  });

  it("does not count a call staff have seen, however old", () => {
    const calls: TableCall[] = [{ kind: "water", at, seenAt: at }];
    expect(unansweredAt(calls)).toBeNull();
    expect(unanswered(calls, noon + 60 * 60_000)).toBe(false);
    expect(unanswered([], noon)).toBe(false);
  });

  it("goes by the call that has waited longest", () => {
    const later = new Date(noon + 4 * 60_000).toISOString();
    const calls: TableCall[] = [
      { kind: "bill", at: later, seenAt: null },
      { kind: "water", at, seenAt: null },
    ];
    expect(unansweredAt(calls)).toBe(noon + UNANSWERED_MS);
    expect(unanswered(calls, noon + UNANSWERED_MS)).toBe(true);
  });

  it("goes by a new call's own five minutes beside an old one staff have seen", () => {
    const later = new Date(noon + 20 * 60_000).toISOString();
    const due = Date.parse(later) + UNANSWERED_MS;
    const calls: TableCall[] = [
      { kind: "water", at, seenAt: at },
      { kind: "napkins", at: later, seenAt: null },
    ];
    expect(unansweredAt(calls)).toBe(due);
    expect(unanswered(calls, due - 1)).toBe(false);
    expect(unanswered(calls, due)).toBe(true);
  });

  it("says nothing for a call whose time cannot be read, and still counts the others", () => {
    const unread: TableCall = { kind: "water", at: "a while ago", seenAt: null };
    expect(unansweredAt([unread])).toBeNull();
    expect(unanswered([unread], noon + 60 * 60_000)).toBe(false);
    expect(unansweredAt([unread, { kind: "bill", at, seenAt: null }])).toBe(noon + UNANSWERED_MS);
  });

  it("waits for a phone whose clock is behind the shop's", () => {
    const calls: TableCall[] = [{ kind: "water", at, seenAt: null }];
    expect(unanswered(calls, noon - 60_000)).toBe(false);
  });

  it("has the words for a call nobody has answered, in English and Chinese", () => {
    expect(COPY.en.callUnanswered).toBe("Nobody has come yet? Please ask a member of staff.");
    expect(COPY["zh-Hant"].callUnanswered).toBe("還沒有人來？請直接叫店員。");
  });

  it("has words for every call, in English and Chinese", () => {
    const words = (locale: "en" | "zh-Hant") => [COPY[locale].callWater, COPY[locale].callCutlery, COPY[locale].callNapkins, COPY[locale].callComeOver, COPY[locale].callBill];
    expect(CALL_KINDS).toHaveLength(5);
    expect(words("en")).toEqual(["Water", "Cutlery", "Napkins", "Someone to come over", "Ask for the bill"]);
    expect(words("zh-Hant")).toEqual(["水", "餐具", "紙巾", "請過來", "埋單"]);
  });
});

describe("a call the shop refuses as off (DAN-211, text 26)", () => {
  it("is this call alone while the table can still call for something else", () => {
    expect(callOffKey("water", ["cutlery", "napkins"])).toBe("errCallOff");
    // The live list has not caught up with the refusal yet: it still holds the call.
    expect(callOffKey("water", ["water", "bill"])).toBe("errCallOff");
  });

  it("is every call once the list holds nothing else", () => {
    expect(callOffKey("water", [])).toBe("errCallsOff");
    expect(callOffKey("water", ["water"])).toBe("errCallsOff");
  });
});
