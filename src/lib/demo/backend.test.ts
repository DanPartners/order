import { describe, expect, it } from "vitest";
import { isDemo, loadShop, photoUrl, placeOrder } from "../api";
import { ApiError } from "../api-error";
import type { Menu, PlaceOrderInput } from "../types";
import { DEMO_SPEED, DemoBackend, READY_MS, RECEIVED_MS, WAIT_MINUTES } from "./backend";
import { TAKOYAKI_PARTY } from "./takoyaki";

/** The first demo shop (DAN-100): Takoyaki Party, answered from the browser, moving on by itself. */

const DEMO_SHOP = TAKOYAKI_PARTY.slug;

function shop(start = Date.UTC(2026, 11, 2, 12, 0, 0), menu: Menu = TAKOYAKI_PARTY.menu) {
  let now = start;
  let saved: string | null = null;
  const demo = new DemoBackend(menu, { read: () => saved, write: (value) => void (saved = value) }, () => now);
  return { demo, at: (ms: number) => void (now = start + ms), raw: () => saved };
}

const order = (patch: Partial<PlaceOrderInput> = {}): PlaceOrderInput => ({
  customerName: "Mei",
  phone: "07700 900123",
  notes: "",
  lines: [{ number: 1, qty: 2, options: ["eight"] }, { number: 3, qty: 1, options: [] }],
  payWith: "at_shop",
  allergensConfirmed: true,
  confirmed: ["allergens"],
  table: null,
  fulfilment: "collection",
  ...patch,
});

describe("the demo shop's menu", () => {
  it("is Takoyaki Party's nine flavours, each 6 or 8 pieces, 8 always £1.50 more", async () => {
    const loaded = await loadShop({ shop: DEMO_SHOP, fetchImpl: () => Promise.reject(new Error("the demo sends nothing")) });
    expect(loaded.shop.name).toBe("Takoyaki Party");
    expect(loaded.shop.nameZh).toBe("章魚燒派對");
    expect(loaded.menu.items.map((item) => item.number).sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    for (const item of loaded.menu.items) {
      expect(item.options?.[0].choices.map((choice) => choice.pricePence)).toEqual([0, 150]);
      expect(item.allergens.length).toBeGreaterThan(0);
    }
    expect(loaded.menu.items.find((item) => item.number === 1)?.pricePence).toBe(700);
    expect(loaded.groups.find((group) => group.id === "allergens")?.on).toBe(true);
  });

  it("takes no card details: the shop has no Stripe key, and its card step is its own", async () => {
    const loaded = await loadShop({ shop: DEMO_SHOP });
    expect(loaded.shop.stripePublishableKey).toBeNull();
    expect(loaded.shop.emailBills).toBe(false);
  });

  it("answers only at the demo shops' address names", () => {
    expect(isDemo("demo")).toBe(true);
    expect(isDemo("pearl-party")).toBe(true);
    // Names an object has of its own are no demo shop's.
    for (const other of ["Demo", "demo.dan.partners", "goldendragon", "pearl", "pearl-party-2", "constructor", "__proto__", "toString", "", null, undefined]) expect(isDemo(other)).toBe(false);
  });

  it("serves its own pictures, and a real shop's photos are unchanged", () => {
    expect(photoUrl("demo/logo", "thumb", null, DEMO_SHOP)).toBe("/_demo/logo.svg");
    expect(photoUrl("images/x", "thumb", null, DEMO_SHOP)).toBeNull();
    // Each flavour's photo, by its name (DAN-104). The earlier crops stay unused.
    const flavours: [number, string][] = [
      [1, "Original Osaka"],
      [2, "Molten Egg & 3.7 Milk"],
      [3, "Torched Lava Cheese Crunch"],
      [4, "Rich Black Truffle"],
      [5, "Japanese Honey Mustard"],
      [6, "Salted Egg Golden Lava"],
      [7, "Loaded Mentaiko"],
      [8, "Loaded Crab Roe"],
      [9, "Snow Crab Roe"],
    ];
    for (const [number, name] of flavours) {
      const item = TAKOYAKI_PARTY.menu.items.find((entry) => entry.number === number);
      expect(item?.nameEn).toBe(name);
      expect(photoUrl(item?.photo, "thumb", null, DEMO_SHOP)).toBe(`/_demo/takoyaki-party/takoyaki-${number}-thumb.webp`);
      expect(photoUrl(item?.photo, "large", null, DEMO_SHOP)).toBe(`/_demo/takoyaki-party/takoyaki-${number}.webp`);
    }
    expect(photoUrl("demo/logo", "thumb", "https://cloud.dan.partners", "goldendragon")).toBeNull();
    const hash = "a".repeat(64);
    expect(photoUrl(`images/${hash}`, "thumb", "https://cloud.dan.partners", "goldendragon")).toBe(`https://cloud.dan.partners/shops/goldendragon/images/${hash}/thumb.jpg`);
  });
});

describe("a demo order", () => {
  it("is priced as the shop prices it", () => {
    const { demo } = shop();
    const quoted = demo.quote({ lines: order().lines });
    expect(quoted.lines.map((line) => [line.number, line.unitPricePence, line.totalPence])).toEqual([
      [1, 850, 1700],
      [3, 800, 800],
    ]);
    expect(quoted.lines[1].options?.map((option) => option.choiceId)).toEqual(["six"]);
    expect(quoted.totalPence).toBe(2500);
  });

  it("paid at the shop: numbered at once, received, being prepared with a wait, then ready", () => {
    const { demo, at } = shop();
    const { token, order: placed } = demo.placeOrder(order());
    expect(token).toMatch(/^[0-9a-f]{32}$/);
    expect(placed).toMatchObject({ number: 1, status: "new", payment: { method: "at_shop", status: "due" }, clientSecret: null, payBy: null });
    expect(placed.wait?.ahead).toBe(2);

    at(RECEIVED_MS);
    const preparing = demo.order(token);
    expect(preparing.status).toBe("preparing");
    expect(preparing.wait?.ahead).toBe(0);
    // Preparing starts with the promised wait still to come, on the demo's clock.
    const clock = demo.clockFor(token);
    expect((Date.parse(preparing.wait!.readyBy!) - clock()) / 60_000).toBeCloseTo(WAIT_MINUTES, 5);

    at(READY_MS - 1);
    expect(demo.order(token).status).toBe("preparing");
    at(READY_MS);
    const ready = demo.order(token);
    expect(ready.status).toBe("ready");
    expect(ready.wait).toBeNull();
    // The wait is up on the demo's clock exactly when the order is ready.
    expect(clock()).toBe(Date.parse(preparing.wait!.readyBy!));
  });

  it("by card: waits for the demo payment, then is paid, numbered and on its way", () => {
    const { demo, at } = shop();
    const { token, order: placed } = demo.placeOrder(order({ payWith: "card" }));
    expect(placed).toMatchObject({ number: null, status: "awaiting_payment", clientSecret: `demo_${token}`, wait: null });
    expect(placed.payBy).toBe(new Date(Date.UTC(2026, 11, 2, 12, 30, 0)).toISOString());

    at(5_000);
    const paid = demo.pay(token);
    expect(paid).toMatchObject({ number: 1, status: "new", payment: { method: "card", status: "paid" }, paidPence: 2500, clientSecret: null, payBy: null });
    // Paying twice changes nothing.
    expect(demo.pay(token).number).toBe(1);
    at(5_000 + READY_MS);
    expect(demo.order(token).status).toBe("ready");
  });

  it("not paid within 30 minutes lapses, as a real one does", () => {
    const { demo, at } = shop();
    const { token } = demo.placeOrder(order({ payWith: "card" }));
    at(30 * 60_000 + 1);
    expect(demo.order(token).status).toBe("expired");
    expect(demo.pay(token).status).toBe("expired");
  });

  it("can skip ahead a stage at a time", () => {
    const { demo } = shop();
    const { token } = demo.placeOrder(order());
    expect(demo.skip(token).status).toBe("preparing");
    expect(demo.skip(token).status).toBe("ready");
    expect(demo.skip(token).status).toBe("ready");
  });

  it("runs the demo's clock faster only once the shop has it", () => {
    const { demo, at } = shop();
    const { token } = demo.placeOrder(order({ payWith: "card" }));
    const clock = demo.clockFor(token);
    at(1_000);
    expect(clock()).toBe(Date.UTC(2026, 11, 2, 12, 0, 1));
    demo.pay(token);
    at(2_000);
    expect(clock()).toBe(Date.UTC(2026, 11, 2, 12, 0, 1) + 1_000 * DEMO_SPEED);
  });

  it("numbers orders one after another, and starts again when reset", () => {
    const { demo } = shop();
    const first = demo.placeOrder(order());
    const second = demo.placeOrder(order());
    expect([first.order.number, second.order.number]).toEqual([1, 2]);
    demo.reset();
    expect(demo.has(first.token)).toBe(false);
    expect(() => demo.order(first.token)).toThrow(ApiError);
    expect(demo.placeOrder(order()).order.number).toBe(1);
  });

  it("is refused as the shop would refuse it", () => {
    const { demo } = shop();
    const refused = (input: PlaceOrderInput) => {
      try {
        demo.placeOrder(input);
      } catch (error) {
        return error instanceof ApiError ? error.code : "thrown";
      }
      return "placed";
    };
    expect(refused(order({ allergensConfirmed: false }))).toBe("allergens_unconfirmed");
    expect(refused(order({ confirmed: [] }))).toBe("constraints_unconfirmed");
    expect(refused(order({ lines: [{ number: 99, qty: 1 }] }))).toBe("unknown_item");
    expect(refused(order({ lines: [{ number: 1, qty: 1, options: ["six", "eight"] }] }))).toBe("bad_options");
    expect(refused(order({ lines: [{ number: 1, qty: 1, options: ["nine"] }] }))).toBe("bad_options");
    expect(refused(order({ lines: [{ number: 1, qty: 1, addons: ["sauce"] }] }))).toBe("bad_addon");
    expect(refused(order({ payWith: "bank_transfer" }))).toBe("bank_transfer_off");
    expect(refused(order({ table: "5" }))).toBe("table_off");
    expect(refused(order({ lines: [] }))).toBe("empty_order");
    expect(refused(order())).toBe("placed");
  });

  it("keeps what it holds in the browser's storage, so a reload sees the same order", () => {
    const { demo, raw } = shop();
    const { token } = demo.placeOrder(order());
    expect(JSON.parse(raw() ?? "{}").orders[token].lines).toHaveLength(2);
  });

  it("goes through placeOrder for the demo shop without the network", async () => {
    // Without a browser the demo keeps its orders in memory.
    const placed = await placeOrder(order(), { shop: DEMO_SHOP, fetchImpl: () => Promise.reject(new Error("the demo sends nothing")) }).catch((error: unknown) => error);
    expect(placed).not.toBeInstanceOf(Error);
    expect(TAKOYAKI_PARTY.menu.items).toHaveLength(9);
  });
});
