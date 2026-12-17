import { describe, expect, it } from "vitest";
import { CALL_KINDS, readCalls, SEEN_SHOWN_MS, shownCalls, waiting, type TableCall } from "./calls";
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

  it("has words for every call, in English and Chinese", () => {
    const words = (locale: "en" | "zh-Hant") => [COPY[locale].callWater, COPY[locale].callCutlery, COPY[locale].callNapkins, COPY[locale].callComeOver, COPY[locale].callBill];
    expect(CALL_KINDS).toHaveLength(5);
    expect(words("en")).toEqual(["Water", "Cutlery", "Napkins", "Someone to come over", "Ask for the bill"]);
    expect(words("zh-Hant")).toEqual(["水", "餐具", "紙巾", "請過來", "埋單"]);
  });
});
