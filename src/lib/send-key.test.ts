import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlaceOrderInput } from "./types";

const order: PlaceOrderInput = {
  customerName: "Alex Chan",
  phone: "07700 900123",
  notes: "",
  lines: [
    { number: 81, qty: 2, options: ["large", "spicy"], addons: [] },
    { number: 12, qty: 1 },
  ],
  addons: ["bag", "tip"],
  payWith: "at_shop",
  allergensConfirmed: true,
  confirmed: ["allergens"],
  table: null,
  fulfilment: "collection",
};
const NOW = Date.UTC(2026, 11, 23, 18, 0);
const HOUR = 60 * 60 * 1000;

/** One press, one order (DAN-257): the key an order is sent with. */
describe("the key an order is sent with", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  /** A page of the shop, loaded afresh over what the browser keeps. `broken`: a browser that keeps nothing. */
  function page(local: Map<string, string>, { pathname = "/goldendragon", broken = false } = {}) {
    const refuse = () => {
      throw new Error("no storage");
    };
    vi.stubGlobal("window", {
      location: { host: "order.dan.partners", pathname },
      localStorage: {
        getItem: (key: string) => (broken ? refuse() : (local.get(key) ?? null)),
        setItem: (key: string, value: string) => void (broken ? refuse() : local.set(key, value)),
        removeItem: (key: string) => void (broken ? refuse() : local.delete(key)),
      },
    });
    vi.resetModules();
    return import("./send-key");
  }

  it("is long, random and only letters, digits and a dash, as the cloud takes it", async () => {
    const { newSeed, orderKey } = await page(new Map());
    expect(newSeed((bytes) => bytes.fill(171))).toBe("ab".repeat(16));
    expect(newSeed()).toMatch(/^[0-9a-f]{32}$/);
    expect(newSeed()).not.toBe(newSeed());
    expect(orderKey(order, NOW)).toMatch(/^[0-9a-f]{32}-[0-9a-f]{14}$/);
  });

  it("is the same for the same order, pressed again or after a reload", async () => {
    const local = new Map<string, string>();
    const first = (await page(local)).orderKey(order, NOW);
    const { orderKey } = await page(local);
    expect(orderKey(order, NOW + 5000)).toBe(first);
    // The details are typed again after a reload; what was added in another order, or read as the same number, is the same.
    const again: PlaceOrderInput = {
      ...order,
      customerName: "  alex  chan ",
      phone: "+44 7700 900 123",
      lines: [
        { number: 12, qty: 1, options: [], addons: [] },
        { number: 81, qty: 2, options: ["spicy", "large"] },
      ],
      addons: ["tip", "bag"],
    };
    expect(orderKey(again, NOW + 6000)).toBe(first);
    expect(orderKey({ ...order, phone: "0044 (0)7700 900123" }, NOW + 6000)).toBe(first);
    // What was confirmed, and the courier's price for the same address, are not the order.
    expect(orderKey({ ...order, confirmed: ["allergens", "kitchen"], deliveryQuote: "quote-2" }, NOW + 6000)).toBe(first);
    // Nor the list that was on the screen, nor the ids of the dishes, which an older cloud is sent without (DAN-211, text 81).
    expect(orderKey({ ...order, confirmedEntries: ["allergens/eggs"], lines: order.lines.map((line) => ({ ...line, itemId: `item-${line.number}` })) }, NOW + 6000)).toBe(first);
  });

  it("is another for an order that has changed, and the first again for the first", async () => {
    const { orderKey } = await page(new Map());
    const first = orderKey(order, NOW);
    const changed: Partial<PlaceOrderInput>[] = [
      { lines: [{ number: 81, qty: 3, options: ["large", "spicy"] }, order.lines[1]] },
      { lines: [{ number: 81, qty: 2, options: ["large"] }, order.lines[1]] },
      { lines: [order.lines[0]] },
      { addons: ["bag"] },
      { payWith: "card" },
      { customerName: "Ben Chan" },
      { phone: "07700 900124" },
      { notes: "No onions" },
      { fulfilment: "delivery", address: "2 Mill Lane", postcode: "LS1 1AA" },
      { promoCode: "TENOFF" },
      { tableToken: "tok" },
    ];
    const keys = changed.map((patch) => orderKey({ ...order, ...patch }, NOW));
    expect(new Set([first, ...keys]).size).toBe(changed.length + 1);
    const home: PlaceOrderInput = { ...order, fulfilment: "delivery", address: "2 Mill Lane", postcode: "LS1 1AA" };
    expect(orderKey({ ...home, postcode: "ls11aa" }, NOW)).toBe(orderKey(home, NOW));
    expect(orderKey(order, NOW)).toBe(first);
  });

  it("is the same however wide the postcode was typed, and as before for an ordinary one (DAN-211, text 27)", async () => {
    const { orderKey } = await page(new Map());
    const home: PlaceOrderInput = { ...order, fulfilment: "delivery", address: "2 Mill Lane", postcode: "LS1 1AA" };
    const first = orderKey(home, NOW);
    for (const postcode of ["ＬＳ１ １ＡＡ", "ｌｓ１１ａａ", "LS1\u30001AA", "ＬＳ１\u3000１aa"]) expect(orderKey({ ...home, postcode }, NOW), postcode).toBe(first);
    for (const postcode of ["LS1 1AB", "ＬＳ１ １ＡＢ"]) expect(orderKey({ ...home, postcode }, NOW), postcode).not.toBe(first);
    // A page open from before the change makes the same mark: taken from the code as it was then.
    expect(first.slice(33)).toBe("171c9d9e5eaed3");
  });

  it("keeps nothing of the order on the phone, and each shop's apart", async () => {
    const local = new Map<string, string>();
    const { orderKey } = await page(local);
    const key = orderKey({ ...order, notes: "Ring the bell" }, NOW);
    expect([...local.keys()]).toEqual(["dan.send:goldendragon"]);
    expect(JSON.parse(local.get("dan.send:goldendragon")!)).toEqual({ seed: key.slice(0, 32), at: NOW });
    const lotus = await page(local, { pathname: "/lotus" });
    expect(lotus.orderKey(order, NOW).slice(0, 32)).not.toBe(key.slice(0, 32));
  });

  it("is a new one once the shop has answered, or hours after the press", async () => {
    const local = new Map<string, string>();
    const { orderKey, sendAnswered } = await page(local);
    const first = orderKey(order, NOW);
    sendAnswered();
    expect(local.size).toBe(0);
    const second = orderKey(order, NOW);
    expect(second).not.toBe(first);
    // Counted from the last press.
    expect(orderKey(order, NOW + 2 * HOUR)).toBe(second);
    expect(orderKey(order, NOW + 4 * HOUR)).toBe(second);
    expect(orderKey(order, NOW + 8 * HOUR)).not.toBe(second);
  });

  it("is kept for the visit by a browser that keeps nothing, and starts afresh over what it cannot read", async () => {
    const { orderKey, sendAnswered } = await page(new Map(), { broken: true });
    const first = orderKey(order, NOW);
    expect(orderKey(order, NOW)).toBe(first);
    sendAnswered();
    expect(orderKey(order, NOW)).not.toBe(first);
    for (const junk of ["{", "null", "[]", '{"seed":"x","at":1}', `{"seed":"${"a".repeat(32)}"}`]) {
      const { orderKey: key } = await page(new Map([["dan.send:goldendragon", junk]]));
      expect(key(order, NOW), junk).toMatch(/^[0-9a-f]{32}-[0-9a-f]{14}$/);
    }
  });

  it("for a table's cart is one for each version of it, however it is paid", async () => {
    const local = new Map<string, string>();
    const { cartKey } = await page(local);
    const first = cartKey("tok", 4, NOW);
    expect((await page(local)).cartKey("tok", 4, NOW + 1000)).toBe(first);
    expect(cartKey("tok", 5, NOW)).not.toBe(first);
    expect(cartKey("other", 4, NOW)).not.toBe(first);
  });

  it("remembers the version of the table's cart that had no answer, for that table's phone alone", async () => {
    const local = new Map<string, string>();
    const { cartKey, cartRefused, orderKey, sendAnswered, unansweredCart } = await page(local);
    expect(unansweredCart("tok", NOW)).toBeNull();
    const key = cartKey("tok", 4, NOW);
    expect((await page(local)).unansweredCart("tok", NOW + 1000)).toBe(4);
    expect(unansweredCart("other", NOW)).toBeNull();
    expect(unansweredCart("tok", NOW + 4 * HOUR)).toBeNull();
    // Nor is the table's token on the phone for longer than its seat.
    expect([...local.values()].join()).not.toContain("tok");
    // Refused: nothing to ask about, and the same cart sent again is the same send.
    cartRefused(NOW);
    expect(unansweredCart("tok", NOW)).toBeNull();
    expect(cartKey("tok", 4, NOW)).toBe(key);
    sendAnswered();
    expect(unansweredCart("tok", NOW)).toBeNull();
    // An order of the phone's own is not the table's.
    cartKey("tok", 6, NOW);
    orderKey(order, NOW);
    expect(unansweredCart("tok", NOW)).toBeNull();
  });
});
