import { describe, expect, it } from "vitest";
import { takesPress } from "./fresh-step";

describe("a press on the last step's button (DAN-263)", () => {
  it("is not taken in the first half second after the step is shown", () => {
    for (const after of [0, 170, 499]) expect(takesPress(1_000, 1_000 + after), `${after}ms`).toBe(false);
  });

  it("is taken from then on", () => {
    for (const after of [500, 501, 60_000]) expect(takesPress(1_000, 1_000 + after), `${after}ms`).toBe(true);
  });

  it("is taken where no step has changed yet", () => {
    expect(takesPress(-Infinity, 0)).toBe(true);
  });
});
