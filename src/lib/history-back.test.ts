import { beforeEach, describe, expect, it, vi } from "vitest";

/** A browser's history, as much of it as the bill, a dish and the search use. Going back arrives a moment later, as it does in a browser. */
function browser() {
  const entries: { state: unknown; hash: string }[] = [{ state: null, hash: "" }];
  let at = 0;
  const heard: { type: string; run: () => void; first: boolean }[] = [];
  const hashOf = (url: string | undefined, was: string) => (url === undefined ? was : url.includes("#") ? url.slice(url.indexOf("#")) : "");
  const go = (by: number) =>
    void setTimeout(() => {
      at += by;
      for (const each of heard.filter((one) => one.type === "popstate").sort((a, b) => Number(b.first) - Number(a.first))) each.run();
    }, 5);
  const win = {
    location: { pathname: "/shop", search: "", get hash() { return entries[at].hash; } },
    history: {
      get state() { return entries[at].state; },
      pushState(state: unknown, _: string, url?: string) {
        entries.splice(at + 1, Infinity, { state, hash: hashOf(url, entries[at].hash) });
        at += 1;
      },
      replaceState(state: unknown, _: string, url?: string) { entries[at] = { state, hash: hashOf(url, entries[at].hash) }; },
      go,
      back: () => go(-1),
    },
    addEventListener: (type: string, run: () => void, first = false) => void heard.push({ type, run, first }),
    removeEventListener: (type: string, run: () => void, first = false) => {
      const found = heard.findIndex((each) => each.type === type && each.run === run && each.first === first);
      if (found >= 0) heard.splice(found, 1);
    },
    setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
    clearTimeout: (timer: number) => clearTimeout(timer),
  };
  return { win, place: () => at, hash: () => entries[at].hash };
}

let page: ReturnType<typeof browser>;
let layers: typeof import("./history-back");
let steps: typeof import("./use-checkout-step");
const settle = () => vi.advanceTimersByTime(20);
const back = () => {
  page.win.history.back();
  settle();
};

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  page = browser();
  vi.stubGlobal("window", page.win);
  layers = await import("./history-back");
  steps = await import("./use-checkout-step");
});

describe("the browser's Back, for what is open over the page (DAN-211, text 30)", () => {
  it("closes a dish, then the search under it, and only then leaves", () => {
    const shut: string[] = [];
    layers.opened("search", () => shut.push("search"));
    layers.opened("dish", () => shut.push("dish"));
    expect(page.place()).toBe(2);
    back();
    expect(shut).toEqual(["dish"]);
    back();
    expect(shut).toEqual(["dish", "search"]);
    expect(page.place()).toBe(0);
  });

  it("goes back over the entry of what its own button closed, once, and does not close it again", () => {
    const close = vi.fn();
    layers.opened("dish", close);
    layers.closed("dish");
    layers.closed("dish");
    settle();
    expect(page.place()).toBe(0);
    expect(close).not.toHaveBeenCalled();
  });

  it("opens the next only once the browser has arrived, so its entry is not lost", () => {
    layers.opened("dish", () => {});
    layers.closed("dish");
    const close = vi.fn();
    layers.opened("dish", close);
    settle();
    expect(page.place()).toBe(1);
    back();
    expect(close).toHaveBeenCalledOnce();
    expect(page.place()).toBe(0);
  });

  it("puts the bill down from any step over all of its entries, with the search still open under it", () => {
    const close = vi.fn();
    layers.opened("search", close);
    for (const step of ["order", "check", "pay"]) steps.goToStep(step);
    expect([page.place(), page.hash()]).toEqual([4, "#pay"]);
    steps.putDown();
    settle();
    expect([page.place(), page.hash()]).toEqual([1, ""]);
    expect(close).not.toHaveBeenCalled();
    back();
    expect(close).toHaveBeenCalledOnce();
  });

  it("puts a bill down that the address opened, whichever step it is on", () => {
    steps.replaceStep("order");
    steps.goToStep("check");
    steps.goToStep("pay");
    steps.putDown();
    settle();
    expect([page.place(), page.hash()]).toEqual([0, ""]);
  });
});
