import { describe, expect, it } from "vitest";
import { BAR_HIDE_AFTER, BAR_SCROLL_DELTA, landingY, startBarScroll, stepBarScroll } from "./hide-bar";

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

describe("where a tap on a category lands (DAN-180)", () => {
  const bars = { bar: 72, tabs: 60 };

  it("on a scroll down the bar will be hidden: the title sits under the tabs alone", () => {
    expect(landingY({ sectionY: 1000, fromY: 100, hides: true, ...bars })).toBe(1000 - 60 - 16);
  });

  it("on a scroll up the bar comes back: the title sits under the bar and the tabs", () => {
    expect(landingY({ sectionY: 1000, fromY: 1600, hides: true, ...bars })).toBe(1000 - 72 - 60 - 16);
  });

  it("where the bar never hides, it is always counted, and near the top too", () => {
    expect(landingY({ sectionY: 1000, fromY: 100, hides: false, ...bars })).toBe(1000 - 72 - 60 - 16);
    expect(landingY({ sectionY: 120, fromY: 0, hides: true, ...bars })).toBe(0);
  });
});
