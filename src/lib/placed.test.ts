import { afterEach, describe, expect, it, vi } from "vitest";

/** The latest order per shop (DAN-89): the menu leads back to it until it is over. */
describe("this browser's latest order", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  function browser(pathname: string, local: Map<string, string>) {
    const store = (map: Map<string, string>) => ({
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => void map.set(key, value),
      removeItem: (key: string) => void map.delete(key),
    });
    vi.stubGlobal("window", { location: { host: "order.dan.partners", pathname }, localStorage: store(local), sessionStorage: store(new Map()) });
    vi.resetModules();
    return import("./placed");
  }

  const first = "a".repeat(32);
  const second = "b".repeat(32);

  it("is kept per shop, and a newer order takes the older one's place", async () => {
    const local = new Map<string, string>();
    const golden = await browser("/goldendragon", local);
    golden.notePlaced(first);
    expect(golden.latestOrder()).toBe(first);
    const lotus = await browser("/lotus/checkout", local);
    expect(lotus.latestOrder()).toBeNull();
    lotus.noteLatest(second);
    expect((await browser("/goldendragon/order/x", local)).latestOrder()).toBe(first);
    expect((await browser("/lotus", local)).latestOrder()).toBe(second);
  });

  it("is forgotten once over, but not when a newer order has taken its place", async () => {
    const local = new Map<string, string>();
    const shop = await browser("/goldendragon", local);
    shop.noteLatest(first);
    shop.noteLatest(second);
    shop.forgetLatest(first);
    expect(shop.latestOrder()).toBe(second);
    shop.forgetLatest(second);
    expect(shop.latestOrder()).toBeNull();
  });

  it("knows which orders are over", async () => {
    const { isOver } = await browser("/goldendragon", new Map());
    for (const status of ["completed", "cancelled", "rejected", "expired"]) expect(isOver(status)).toBe(true);
    for (const status of ["awaiting_payment", "new", "preparing", "ready"]) expect(isOver(status)).toBe(false);
  });
});
