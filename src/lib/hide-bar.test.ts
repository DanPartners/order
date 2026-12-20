import { describe, expect, it } from "vitest";
import { BAR_HIDE_AFTER, BAR_SCROLL_DELTA, startBarScroll, stepBarScroll } from "./hide-bar";

describe("hiding the shop bar on a phone", () => {
  it("stays shown near the top, even after a long scroll down", () => {
    let state = startBarScroll(0);
    state = stepBarScroll(state, BAR_HIDE_AFTER);
    expect(state.hidden).toBe(false);
  });

  it("hides after scrolling down past the threshold, and ignores a tiny jitter", () => {
    let state = startBarScroll(0);
    state = stepBarScroll(state, 80);
    expect(state.hidden).toBe(true);
    const held = stepBarScroll(state, 80 + BAR_SCROLL_DELTA - 1);
    expect(held.hidden).toBe(true);
    expect(held.acc).toBe(BAR_SCROLL_DELTA - 1);
  });

  it("comes back on a scroll up, and stays shown when the visit is not a phone", () => {
    let state = startBarScroll(0);
    state = stepBarScroll(state, 120);
    expect(state.hidden).toBe(true);
    state = stepBarScroll(state, 100);
    expect(state.hidden).toBe(false);
    state = stepBarScroll(state, 200, { enabled: false });
    expect(state.hidden).toBe(false);
  });
});
