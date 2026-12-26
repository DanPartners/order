import { describe, expect, it } from "vitest";
import { amountLabel, formatDateTime, gap, labelled, plusPence, signedPence } from "./format";

describe("figures and marks as they are set (DAN-301)", () => {
  it("takes off with a true minus, as wide as the plus", () => {
    expect(signedPence(-200)).toBe("\u2212£2.00");
    expect(signedPence(120)).toBe("£1.20");
    expect(plusPence(-50)).toBe("\u2212£0.50");
    expect(plusPence(150)).toBe("+£1.50");
    expect(amountLabel({ kind: "percent", value: -1000 })).toMatch(/^\u2212/);
  });

  it("keeps a day beside its month, and leaves a Chinese date alone", () => {
    expect(formatDateTime("2026-11-30T18:42:00Z", "en")).toBe("30\u00a0Nov 2026, 18:42");
    expect(formatDateTime("2026-11-30T18:42:00Z", "zh-Hant")).not.toMatch(/\u00a0/);
  });

  it("uses each language's own colon, and no space between Chinese sentences", () => {
    expect(labelled("Add", "81", "en")).toBe("Add: 81");
    expect(labelled("加入", "81", "zh-Hant")).toBe("加入：81");
    expect([gap("en"), gap("zh-Hant")]).toEqual([" ", ""]);
  });
});
