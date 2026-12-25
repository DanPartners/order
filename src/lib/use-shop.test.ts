import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The shop read again while a page is open (DAN-211, text 71): a reading that
 * fails or comes late leaves the screens the shop they have, and one return to
 * the page is one reading. Against the real `loadShop`, with the cloud's
 * answers made here; what only paints or keeps something on the phone is left out.
 */
vi.mock("./apply-theme", () => ({ applyTheme: () => {} }));
vi.mock("./frames", () => ({ onlyStripeFrames: () => {} }));
vi.mock("./shop-phone", () => ({ noteShopPhone: () => {} }));
vi.mock("./storage", () => ({ readLocal: () => ({ basket: [] }), writeLocal: () => {} }));
const at = vi.hoisted(() => ({ seat: null as { token: string; status: string } | null, read: [] as string[], held: null as Promise<void> | null }));
vi.mock("./table", () => ({ heldSeat: () => at.seat }));
vi.mock("./table-cart", () => ({
  reloadTableCart: async (token: string) => {
    at.read.push(token);
    await at.held;
  },
}));

const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const shopSaying = (tablePaysAtEnd: boolean) => answer({ data: { shop: { name: "Golden Dragon", theme: {}, ordering: { tablePaysAtEnd } }, catalog: { categories: [], items: [] }, addons: [] } });
const fault = () => answer({ data: null, errors: [{ message: "Internal server error." }] });

let asked: ((response: Response) => void)[] = [];

/** All that an answer just given sets going has been done: it is read in promises alone, which all run before this. */
const answered = () => new Promise<void>((resolve) => setImmediate(resolve));

beforeEach(() => {
  vi.resetModules();
  asked = [];
  vi.stubEnv("NEXT_PUBLIC_DAN_CLOUD_URL", "https://api.shop.example");
  vi.stubEnv("NEXT_PUBLIC_DAN_SHOP", "goldendragon");
  // Each question waits until the test answers it.
  vi.stubGlobal("fetch", () => new Promise<Response>((resolve) => asked.push(resolve)));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function site() {
  const shop = await import("./use-shop");
  const { knowsSendKeys } = await import("./api");
  /** What the screens are given now. */
  const shown = () => {
    let state: ReturnType<typeof shop.useShop> | null = null;
    renderToString(
      createElement(function Screen() {
        state = shop.useShop();
        return null;
      }),
    );
    return state!;
  };
  const paysAtEnd = () => {
    const state = shown();
    return state.status === "ready" ? state.shop.ordering.tablePaysAtEnd : undefined;
  };
  const read = async (response: Response) => {
    const reading = shop.reloadShop();
    asked.at(-1)!(response);
    await reading;
  };
  return { ...shop, knowsSendKeys, shown, paysAtEnd, read };
}

describe("the shop read again", () => {
  it("keeps the shop the screens have, and what the cloud was found to know, when a reading fails", async () => {
    const { read, shown, knowsSendKeys } = await site();
    await read(shopSaying(true));
    const before = shown();
    expect(before.status).toBe("ready");

    await read(fault());
    expect(asked).toHaveLength(2);
    expect(shown()).toBe(before);
    expect(knowsSendKeys()).toBe(true);
  });

  it("shows a first load that fails that way as any failed load", async () => {
    const { read, shown } = await site();
    await read(fault());
    expect(asked).toHaveLength(1);
    expect(shown()).toEqual({ status: "error", code: "error" });
  });

  it("passes over an answer that comes after the answer to a later asking", async () => {
    const { read, reloadShop, paysAtEnd } = await site();
    await read(shopSaying(true));

    let done = false;
    const earlier = reloadShop().then(() => {
      done = true;
    });
    const later = reloadShop();
    asked[2](shopSaying(false));
    await later;
    expect(paysAtEnd()).toBe(false);
    asked[1](shopSaying(true));
    await earlier;
    expect(paysAtEnd()).toBe(false);
    expect(done).toBe(true);
  });

  it("takes a good answer although the reading asked after it fails (DAN-211, text 71)", async () => {
    const { read, reloadShop, paysAtEnd } = await site();
    await read(shopSaying(true));

    let done = false;
    const earlier = reloadShop().then(() => {
      done = true;
    });
    const later = reloadShop();
    asked[1](shopSaying(false));
    await answered();
    expect(done).toBe(true);
    expect(paysAtEnd()).toBe(false);
    asked[2](fault());
    await Promise.all([earlier, later]);
    expect(paysAtEnd()).toBe(false);
  });

  it("takes an earlier good answer that comes after a later reading has failed, on a first load too", async () => {
    const { reloadShop, shown } = await site();
    const earlier = reloadShop();
    const later = reloadShop();
    asked[1](fault());
    await later;
    expect(shown().status).toBe("error");
    asked[0](shopSaying(true));
    await earlier;
    expect(shown().status).toBe("ready");
  });

  it("shows no error for an earlier reading that fails, and is done for whoever awaited it once the latest is answered", async () => {
    const { reloadShop, shown, paysAtEnd } = await site();
    let done = false;
    const earlier = reloadShop().then(() => {
      done = true;
    });
    const later = reloadShop();
    asked[0](fault());
    await answered();
    expect(shown().status).toBe("loading");
    expect(done).toBe(false);
    asked[1](shopSaying(false));
    await Promise.all([earlier, later]);
    expect(paysAtEnd()).toBe(false);
  });

  it("takes each of three answers that come in order, each asked before the one before was answered", async () => {
    const { read, reloadShop, paysAtEnd } = await site();
    await read(shopSaying(true));

    const done: number[] = [];
    const readings = [1, 2, 3].map((number) => reloadShop().then(() => void done.push(number)));
    for (const [at, saying] of [false, true, false].entries()) {
      asked[at + 1](shopSaying(saying));
      await answered();
      expect(paysAtEnd()).toBe(saying);
      expect(done).toHaveLength(at + 1);
    }
    await Promise.all(readings);
    expect(done).toEqual([1, 2, 3]);
  });

  it("asks once on coming back to the page, when the menu's hours have just asked", async () => {
    const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
    const clock = vi.spyOn(performance, "now").mockReturnValue(10_000);
    const { read, reloadShop, watchShop } = await site();
    await read(shopSaying(true));
    vi.stubGlobal("document", page);
    vi.stubGlobal("window", { setInterval, clearInterval, setTimeout, clearTimeout, location: { host: "goldendragon.example", pathname: "/" } });
    const back = () => page.dispatchEvent(new Event("visibilitychange"));

    // As on a real page, the menu's own listener is there first and asks as the page comes back.
    const menus = () => void reloadShop();
    page.addEventListener("visibilitychange", menus);
    const stop = watchShop();
    clock.mockReturnValue(100_000);
    back();
    expect(asked).toHaveLength(2);

    // With the menu's hours not asking, the return itself does.
    page.removeEventListener("visibilitychange", menus);
    clock.mockReturnValue(200_000);
    back();
    expect(asked).toHaveLength(3);

    page.visibilityState = "hidden";
    clock.mockReturnValue(300_000);
    back();
    stop();
    page.visibilityState = "visible";
    back();
    expect(asked).toHaveLength(3);
  });
});

describe("the table read with the menu (DAN-261)", () => {
  const menuFor = (table: boolean) => answer({ data: { shop: { name: "Golden Dragon", theme: {}, ordering: { table } }, catalog: { categories: [], items: [] }, addons: [] } });
  beforeEach(() => {
    at.seat = { token: "seat-1", status: "open" };
    at.read.length = 0;
    at.held = null;
  });

  it("is done for an earlier reading that is passed over only once the later one has read the table (DAN-211, text 71)", async () => {
    const { read, reloadShop } = await site();
    await read(menuFor(true));
    let letGo = () => {};
    at.held = new Promise<void>((resolve) => void (letGo = resolve));
    const done: string[] = [];
    void reloadShop().then(() => done.push("earlier"));
    void reloadShop().then(() => done.push("later"));
    const [, earlier, later] = asked;
    later(menuFor(true));
    await answered();
    earlier(menuFor(true));
    await answered();
    expect(done).toEqual([]);
    letGo();
    await answered();
    expect(done.sort()).toEqual(["earlier", "later"]);
  });

  it("reads the table again each time the menu is read again, and not on the first load, which the table's own channel covers", async () => {
    const { read } = await site();
    await read(menuFor(true));
    expect(at.read).toEqual([]);
    await read(menuFor(true));
    await read(menuFor(true));
    expect(at.read).toEqual(["seat-1", "seat-1"]);
  });

  it("asks nothing for a phone at no table, at one that is paying, or where the shop takes no table orders", async () => {
    const { read } = await site();
    await read(menuFor(true));
    at.seat = null;
    await read(menuFor(true));
    at.seat = { token: "seat-1", status: "paying" };
    await read(menuFor(true));
    at.seat = { token: "seat-1", status: "open" };
    await read(menuFor(false));
    expect(at.read).toEqual([]);
  });
});
