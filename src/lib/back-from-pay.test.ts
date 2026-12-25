import { beforeEach, describe, expect, it, vi } from "vitest";

/** A browser's history, as much of it as the bill uses. Going back or forward arrives a moment later, as it does in a browser. */
function browser() {
  const entries: { state: unknown; hash: string }[] = [{ state: null, hash: "" }];
  let at = 0;
  const heard: (() => void)[] = [];
  const go = (by: number) =>
    void setTimeout(() => {
      // As a browser does: past either end of the history, nothing happens.
      if (at + by < 0 || at + by >= entries.length) return;
      at += by;
      for (const run of [...heard]) run();
    }, 5);
  const win = {
    location: { pathname: "/shop", search: "", get hash() { return entries[at].hash; } },
    history: {
      get state() { return entries[at].state; },
      pushState(state: unknown, _: string, url?: string) {
        entries.splice(at + 1, Infinity, { state, hash: url ?? entries[at].hash });
        at += 1;
      },
      replaceState(state: unknown, _: string, url?: string) { entries[at] = { state, hash: url ?? entries[at].hash }; },
      go,
      back: () => go(-1),
    },
    addEventListener: (type: string, run: () => void) => void (type === "popstate" && heard.push(run)),
    removeEventListener: (type: string, run: () => void) => void (heard.includes(run) && heard.splice(heard.indexOf(run), 1)),
    setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
    clearTimeout: (timer: number) => clearTimeout(timer),
  };
  return { win, place: () => at, hashes: () => entries.map((entry) => entry.hash), press: (times = 1) => go(-times) };
}

let page: ReturnType<typeof browser>;
let watch: typeof import("./back-from-pay").watchBackFromPay;
let steps: typeof import("./use-checkout-step");
/** The "#" link to the page's content, or any other within the page: the browser says "popstate" for it too. */
const follow = (hash: string) => {
  page.win.history.pushState(null, "", hash);
  page.win.history.go(0);
};
const settle = () => vi.advanceTimersByTime(50);

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  page = browser();
  vi.stubGlobal("window", page.win);
  watch = (await import("./back-from-pay")).watchBackFromPay;
  steps = await import("./use-checkout-step");
  for (const step of ["order", "check", "pay"]) steps.goToStep(step);
});

describe("the phone's Back while an order waits for its payment (DAN-211, text 05)", () => {
  it("stays on the last step, says it was pressed, and leaves the history as it was", () => {
    const pressed = vi.fn();
    watch(pressed);
    page.press();
    settle();
    expect(pressed).toHaveBeenCalledOnce();
    expect(page.place()).toBe(3);
    expect(page.hashes()).toEqual(["", "#order", "#check", "#pay"]);
  });

  it("does the same from further back, the menu included", () => {
    const pressed = vi.fn();
    watch(pressed);
    page.press(3);
    settle();
    expect(page.place()).toBe(3);
    expect(pressed).toHaveBeenCalledOnce();
  });

  it("comes back to the last step when it is pressed again before the browser has arrived", () => {
    watch(() => {});
    page.press();
    page.press();
    settle();
    expect(page.place()).toBe(3);
  });

  it("leaves the page's own moves back alone: to the step before, and putting the bill down", () => {
    const pressed = vi.fn();
    watch(pressed);
    steps.backToStep("check", false, false);
    settle();
    expect(page.place()).toBe(2);
    steps.putDown();
    settle();
    expect(page.place()).toBe(0);
    expect(pressed).not.toHaveBeenCalled();
  });

  it("is done once the page has put the bill down: Back among the pages under it is the browser's own", () => {
    watch(() => {});
    steps.putDown();
    settle();
    for (let n = 0; n < 5; n += 1) page.win.history.pushState(null, "", "");
    page.press(4);
    settle();
    expect(page.place()).toBe(1);
  });

  it("does not take a link within the page for Back", () => {
    const pressed = vi.fn();
    watch(pressed);
    follow("#main");
    settle();
    expect(page.place()).toBe(4);
    expect(pressed).not.toHaveBeenCalled();
    // Back from there is to the last step, which is where they were.
    page.press();
    settle();
    expect(page.place()).toBe(3);
    expect(pressed).not.toHaveBeenCalled();
  });

  it("hears nothing once stopped", () => {
    const pressed = vi.fn();
    watch(pressed)();
    page.press();
    settle();
    expect(page.place()).toBe(2);
    expect(pressed).not.toHaveBeenCalled();
  });
});
