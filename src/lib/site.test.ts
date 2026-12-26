import { afterEach, describe, expect, it, vi } from "vitest";
import { shopName } from "./api";
import { addressNameOf, dashboardBase, demoDashboardUrl, orderHost, pathShop, placeOf, prefixOf, shopKey, sitePath, withPrefix } from "./site";

const shared = "order.dan.partners";

describe("which shop a visit is for", () => {
  it("is the first path segment on the shared ordering host", () => {
    expect(placeOf({ configured: "", host: shared, pathname: "/goldendragon", shared })).toEqual({ path: true, shop: "goldendragon" });
    expect(placeOf({ configured: "", host: shared, pathname: "/goldendragon/order/abc", shared }).shop).toBe("goldendragon");
    expect(placeOf({ configured: "", host: "Order.Dan.Partners", pathname: "/lotus-2/checkout", shared }).shop).toBe("lotus-2");
  });

  it("compares the host with its port, case-insensitively, and defaults to order.dan.partners", () => {
    expect(placeOf({ configured: "", host: "localhost:3001", pathname: "/shop", shared: "LOCALHOST:3001" })).toEqual({ path: true, shop: "shop" });
    expect(placeOf({ configured: "", host: "localhost:3002", pathname: "/shop", shared: "localhost:3001" })).toEqual({ path: false, shop: "localhost" });
    expect(orderHost(undefined)).toBe("order.dan.partners");
    expect(orderHost("  ")).toBe("order.dan.partners");
    expect(orderHost("Localhost:3001")).toBe("localhost:3001");
    expect(placeOf({ configured: "", host: shared, pathname: "/shop" })).toEqual({ path: true, shop: "shop" });
  });

  it("has no shop on the shared host without a valid first segment", () => {
    for (const pathname of ["/", "", "/Bad", "/under_score", "/-x", "/x-", "/a.b", "/_next/static/x.js", "/x y", "/%2e%2e", "//x", `/${"a".repeat(64)}`]) {
      expect(placeOf({ configured: "", host: shared, pathname, shared })).toEqual({ path: true, shop: null });
    }
    expect(pathShop("/a")).toBe("a");
    expect(pathShop("/a".repeat(1))).toBe("a");
  });

  it("is the host name on a shop's own address, with the path ignored", () => {
    expect(placeOf({ configured: "", host: "goldendragon.dan.partners", pathname: "/checkout", shared })).toEqual({ path: false, shop: "goldendragon.dan.partners" });
    expect(placeOf({ configured: "", host: "order.goldendragon.co.uk", pathname: "/lotus", shared })).toEqual({ path: false, shop: "order.goldendragon.co.uk" });
    expect(placeOf({ configured: "", host: "192.168.1.20:8080", pathname: "/", shared }).shop).toBe("192.168.1.20");
  });

  it("is NEXT_PUBLIC_DAN_SHOP when that is set, even on the shared host, with no prefix", () => {
    expect(placeOf({ configured: "GoldenDragon", host: shared, pathname: "/lotus/checkout", shared })).toEqual({ path: false, shop: "goldendragon" });
    expect(placeOf({ configured: "goldendragon", host: "localhost:3001", pathname: "/", shared })).toEqual({ path: false, shop: "goldendragon" });
    expect(placeOf({ configured: "a b", host: "localhost", pathname: "/", shared }).shop).toBeNull();
  });

  it("reaches the cloud call by the same rule", () => {
    expect(shopName("", shared, "/goldendragon/checkout", shared)).toBe("goldendragon");
    expect(shopName("", shared, "/Bad", shared)).toBeNull();
    expect(shopName("lotus", shared, "/goldendragon", shared)).toBe("lotus");
    expect(shopName("", "lotus.dan.partners", "/goldendragon", shared)).toBe("lotus.dan.partners");
  });
});

describe("in-site addresses", () => {
  const path = { path: true, shop: "goldendragon" };
  const host = { path: false, shop: "goldendragon.dan.partners" };

  it("carry the shop in path mode", () => {
    expect(prefixOf(path)).toBe("/goldendragon");
    expect(sitePath("/", path)).toBe("/goldendragon");
    expect(sitePath("/checkout", path)).toBe("/goldendragon/checkout");
    expect(sitePath("/order/abc", path)).toBe("/goldendragon/order/abc");
    expect(sitePath("/?table=3", path)).toBe("/goldendragon?table=3");
  });

  it("have no prefix in host mode, or with no shop yet", () => {
    expect(sitePath("/", host)).toBe("/");
    expect(sitePath("/checkout", host)).toBe("/checkout");
    expect(sitePath("/order/abc", host)).toBe("/order/abc");
    expect(sitePath("/checkout", { path: true, shop: null })).toBe("/checkout");
    expect(withPrefix("", "/?table=3")).toBe("/?table=3");
  });
});

describe("storage keys", () => {
  it("differ for each shop", () => {
    expect(shopKey("dan.customer.v1", { path: true, shop: "a" })).toBe("dan.customer.v1:a");
    expect(shopKey("dan.customer.v1", { path: true, shop: "b" })).toBe("dan.customer.v1:b");
    expect(shopKey("dan.theme", { path: false, shop: "x.dan.partners" })).toBe("dan.theme:x.dan.partners");
  });
});

describe("one browser, two shops", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  function browser(pathname: string, local: Map<string, string>, session: Map<string, string>) {
    const store = (map: Map<string, string>) => ({
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => void map.set(key, value),
      removeItem: (key: string) => void map.delete(key),
    });
    vi.stubGlobal("window", { location: { host: shared, pathname }, localStorage: store(local), sessionStorage: store(session) });
    vi.resetModules();
  }

  it("keeps each shop's basket and language apart", async () => {
    const local = new Map<string, string>();
    const session = new Map<string, string>();

    browser("/goldendragon", local, session);
    const first = await import("./storage");
    first.writeLocal({ basket: [{ number: 7, qty: 2, options: [], addons: [] }] });
    first.chooseLocal("zh-Hant", null);

    browser("/lotus", local, session);
    const second = await import("./storage");
    expect(second.useLocal).toBeDefined();
    second.writeLocal({ basket: [{ number: 9, qty: 1, options: [], addons: [] }] });
    // The last language tapped is kept once for the browser, for the next shop (DAN-231). Lotus starts in it, and has no choice of its own.
    expect([...local.keys()].sort()).toEqual(["dan.customer.language.v1", "dan.customer.v1:goldendragon", "dan.customer.v1:lotus"]);
    expect(second.readLocal().locale).toBe("zh-Hant");

    browser("/goldendragon/checkout", local, session);
    const again = await import("./storage");
    again.writeLocal({});
    expect(JSON.parse(local.get("dan.customer.v1:goldendragon")!)).toMatchObject({ locale: "zh-Hant", basket: [{ number: 7, qty: 2 }] });
    expect(JSON.parse(local.get("dan.customer.v1:lotus")!)).toMatchObject({ locale: "en", basket: [{ number: 9, qty: 1 }] });
  });

  it("keeps the language a shop's menu is read in, and forgets one that is not Dan's (DAN-137)", async () => {
    const local = new Map<string, string>();
    const session = new Map<string, string>();
    local.set("dan.customer.v1:goldendragon", JSON.stringify({ locale: "en", reading: "ja", basket: [] }));
    local.set("dan.customer.v1:lotus", JSON.stringify({ locale: "en", reading: "klingon", basket: [] }));

    browser("/goldendragon", local, session);
    const first = await import("./storage");
    first.writeLocal({});
    expect(JSON.parse(local.get("dan.customer.v1:goldendragon")!)).toMatchObject({ locale: "en", reading: "ja" });

    browser("/lotus", local, session);
    const second = await import("./storage");
    second.writeLocal({});
    expect(JSON.parse(local.get("dan.customer.v1:lotus")!)).toMatchObject({ locale: "en", reading: null });
  });

  it("keeps each shop's table apart", async () => {
    const local = new Map<string, string>();
    const session = new Map<string, string>();
    const seat = (name: string) => ({ token: `tok-${name}`, tableId: `t${name}`, key: "k".repeat(64), name, status: "open" as const });

    browser("/goldendragon", local, session);
    (await import("./table")).setSeat(seat("5"));
    browser("/lotus", local, session);
    (await import("./table")).setSeat(seat("Patio 2"));
    expect([...session.keys()].sort()).toEqual(["dan.customer.seat:goldendragon", "dan.customer.seat:lotus"]);
    expect(JSON.parse(session.get("dan.customer.seat:lotus")!)).toMatchObject({ name: "Patio 2", token: "tok-Patio 2" });
    // An old card's `?table=` in one shop sits no one anywhere, and leaves the other shop's table as it was.
    browser("/goldendragon", local, session);
    const table = await import("./table");
    // Given up: the browser keeps no seat of it either (DAN-211, text 60).
    table.leaveSeat();
    vi.stubGlobal("window", { ...window, history: { state: null, replaceState: vi.fn() }, location: { host: shared, pathname: "/goldendragon", search: "?table=9", hash: "" } });
    await table.adoptTableFromAddress("?table=9");
    expect(session.has("dan.customer.seat:goldendragon")).toBe(false);
    expect(JSON.parse(session.get("dan.customer.seat:lotus")!)).toMatchObject({ name: "Patio 2" });
    // Why is kept for the tab, so a reload still says it, and only for that shop.
    expect(session.get("dan.customer.table-notice:goldendragon")).toBe("old_link");
    expect(session.has("dan.customer.table-notice:lotus")).toBe(false);
    table.setSeat(seat("7"));
    expect(session.has("dan.customer.table-notice:goldendragon")).toBe(false);
  });
});

describe("a demo order's way to the shop's dashboard (DAN-111)", () => {
  it("names the shop by its address name: in the path, as configured, or as <name>.dan.partners", () => {
    expect(addressNameOf({ path: true, shop: "demo" }, shared)).toBe("demo");
    expect(addressNameOf({ path: false, shop: "pearl-party" }, shared)).toBe("pearl-party");
    expect(addressNameOf({ path: false, shop: "pearl-party.dan.partners" }, shared)).toBe("pearl-party");
    expect(addressNameOf(placeOf({ configured: "", host: "Demo.Dan.Partners", pathname: "/order/abc", shared }), shared)).toBe("demo");
    expect(addressNameOf({ path: false, shop: "demo.dan.partners" }, "order.dan.partners:3001")).toBe("demo");
  });

  it("has none on a shop's own domain, with no shop, or with no domain to compare", () => {
    expect(addressNameOf({ path: false, shop: "takoyaki.example.com" }, shared)).toBeNull();
    expect(addressNameOf({ path: false, shop: "a.b.dan.partners" }, shared)).toBeNull();
    expect(addressNameOf({ path: false, shop: "dan.partners" }, shared)).toBeNull();
    expect(addressNameOf({ path: true, shop: null }, shared)).toBeNull();
    expect(addressNameOf({ path: false, shop: "demo.localhost" }, "localhost:3001")).toBeNull();
  });

  it("opens the demo's board on the dashboard, online.dan.partners unless configured", () => {
    expect(dashboardBase(undefined)).toBe("https://online.dan.partners");
    expect(dashboardBase("  ")).toBe("https://online.dan.partners");
    expect(dashboardBase("http://localhost:3000/")).toBe("http://localhost:3000");
    expect(demoDashboardUrl("pearl-party", "https://online.dan.partners")).toBe("https://online.dan.partners/shop/orders?demo=pearl-party");
    expect(demoDashboardUrl("demo", "http://localhost:3000")).toBe("http://localhost:3000/shop/orders?demo=demo");
  });
});
