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
  // The page goes, and what listened with it; the history stays.
  return { win, place: () => at, hash: () => entries[at].hash, leave: () => void heard.splice(0) };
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
  await load();
});

/** The page starts: at first, loaded again, or come back to. Nothing is open yet, whatever the history remembers. */
async function load() {
  page.leave();
  vi.resetModules();
  layers = await import("./history-back");
  steps = await import("./use-checkout-step");
  layers.watchBack();
  settle();
}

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

  // Beside the menu, on a wide screen, the bill and the search are both in use at once.
  it.each([
    ["check", ["order", "check"], "#order"],
    ["pay", ["order", "check", "pay"], "#check"],
  ])("the bill's own Back goes one step back from %s with the search open over it, and the search stays", (_, walked, before) => {
    const close = vi.fn();
    for (const step of walked) steps.goToStep(step);
    layers.opened("search", close);
    steps.backToStep(before.slice(1), before === "#order", false);
    settle();
    expect(page.hash()).toBe(before);
    expect(close).not.toHaveBeenCalled();
    // And the browser's Back is the search's again.
    back();
    expect(close).toHaveBeenCalledOnce();
    expect([page.place(), page.hash()]).toEqual([walked.length - 1, before]);
  });

  it("the bill's own Back keeps a search opened on the step before", () => {
    const close = vi.fn();
    steps.goToStep("order");
    layers.opened("search", close);
    steps.goToStep("check");
    steps.backToStep("order", true, false);
    settle();
    expect([page.place(), page.hash()]).toEqual([2, "#order"]);
    expect(close).not.toHaveBeenCalled();
  });

  // "Change", beside collection or delivery on the second and the third step (DAN-211, text 28).
  it.each([
    ["check", ["order", "check"]],
    ["pay", ["order", "check", "pay"]],
  ])("goes back to the first step from %s in one go, and the next Back puts the bill down", (_, walked) => {
    for (const step of walked) steps.goToStep(step);
    steps.backToFirst(false);
    settle();
    expect([page.place(), page.hash()]).toEqual([1, "#order"]);
    back();
    expect([page.place(), page.hash()]).toEqual([0, ""]);
  });

  // The tablet was turned from its side since: an address with no step now means that the bill is down (DAN-211, text 28).
  it("shows the first step when the bill is over the menu now, and one Back from there puts it down, in the shop", () => {
    for (const change of [() => steps.backToFirst(true), () => steps.backToStep("order", true, true)]) {
      steps.goToStep("check");
      change();
      settle();
      expect([page.place(), page.hash()]).toEqual([1, "#order"]);
      back();
      expect([page.place(), page.hash()]).toEqual([0, ""]);
    }
    // From the last step, with a search still open; closed with its own button, the bill is down for good.
    const close = vi.fn();
    steps.goToStep("check");
    steps.goToStep("pay");
    layers.opened("search", close);
    steps.backToFirst(true);
    settle();
    expect(page.hash()).toBe("#order");
    expect(close).not.toHaveBeenCalled();
    layers.closed("search");
    steps.putDown();
    settle();
    expect([page.place(), page.hash()]).toEqual([0, ""]);
  });

  it("adds nothing where the first step has its name already, or the bill is beside the menu", () => {
    steps.goToStep("order");
    steps.goToStep("check");
    steps.goToStep("pay");
    steps.backToFirst(true);
    settle();
    expect([page.place(), page.hash()]).toEqual([1, "#order"]);
    back();
    expect(page.place()).toBe(0);
    steps.goToStep("check");
    steps.backToStep("order", true, false);
    settle();
    expect([page.place(), page.hash()]).toEqual([0, ""]);
  });

  it("goes back to the first step with the search open over the bill, and keeps it open", () => {
    const close = vi.fn();
    // Beside the menu the first step may have no name in the address.
    steps.goToStep("check");
    steps.goToStep("pay");
    layers.opened("search", close);
    steps.backToFirst(false);
    settle();
    expect(page.hash()).toBe("");
    expect(close).not.toHaveBeenCalled();
    back();
    expect(close).toHaveBeenCalledOnce();
    expect(page.place()).toBe(0);
  });

  it("goes to the first step as a new one where the bill was opened on a later one", () => {
    steps.replaceStep("check");
    steps.backToFirst(false);
    settle();
    expect(page.hash()).toBe("#order");
  });

  it("leaves nothing behind of a dish and a search that were open when the page was loaded again", async () => {
    layers.opened("search", () => {});
    layers.opened("dish", () => {});
    await load();
    expect(page.place()).toBe(0);
  });

  it("passes over a search that is no longer open, when Back or the bill put down arrives at it", async () => {
    layers.opened("search", () => {});
    steps.goToStep("order");
    await load();
    expect([page.place(), page.hash()]).toEqual([2, "#order"]);
    back();
    expect(page.place()).toBe(0);
    // Closed by its own button while the bill's entry is the newest.
    layers.opened("search", () => {});
    steps.goToStep("order");
    layers.closed("search");
    steps.putDown();
    settle();
    expect(page.place()).toBe(0);
  });

  // A search opened again is not the one an older entry remembers.
  it("closes a search opened again at the first Back, though the step under it was gone to with an earlier one open", () => {
    const close = vi.fn();
    steps.goToStep("order");
    layers.opened("search", () => {});
    steps.goToStep("check");
    layers.closed("search");
    layers.opened("search", close);
    settle();
    back();
    expect(close).toHaveBeenCalledOnce();
    expect(page.hash()).toBe("#check");
    // And the next goes a step back, over the entry of the search closed first.
    back();
    expect([page.place(), page.hash()]).toEqual([1, "#order"]);
  });

  it("closes a search opened again at the first Back, after an order was sent with it open, and after the page was loaded again", async () => {
    // The order's page takes the place of the menu, which comes back in the same visit or in a new one.
    for (const again of [async () => {}, load]) {
      const close = vi.fn();
      const left = layers.opened("search", () => {});
      steps.goToStep("order");
      steps.clearStep();
      left();
      await again();
      layers.opened("search", close);
      settle();
      back();
      expect(close).toHaveBeenCalledOnce();
    }
  });

  it("does what is asked while the browser is still going back, once it has arrived", () => {
    steps.goToStep("order");
    layers.opened("dish", () => {});
    layers.closed("dish");
    steps.putDown();
    settle();
    expect([page.place(), page.hash()]).toEqual([0, ""]);
  });
});
