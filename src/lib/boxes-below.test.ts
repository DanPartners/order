import { describe, expect, it } from "vitest";
import { boxesBelowWords } from "./boxes-below";
import { COPY } from "./i18n";
import type { Locale } from "./storage";

const words = (count: number, locale: Locale) => boxesBelowWords(count, (key) => COPY[locale][key]);

describe("the line under the total for boxes further down on step 2 (DAN-211, text 75)", () => {
  it("says one box", () => {
    expect(words(1, "en")).toBe("One box to tick below");
    expect(words(1, "zh-Hant")).toBe("下面還有一項要剔選");
  });

  it("says how many where there are more", () => {
    expect(words(2, "en")).toBe("2 boxes to tick below");
    expect(words(2, "zh-Hant")).toBe("下面還有 2 項要剔選");
    expect(words(5, "en")).toBe("5 boxes to tick below");
    expect(words(5, "zh-Hant")).toBe("下面還有 5 項要剔選");
  });
});
