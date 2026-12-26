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

  it("is the same whatever address the confirmation goes to (DAN-313): pressed again with it put right, it is the same order", async () => {
    const { orderKey } = await page(new Map());
    const first = orderKey(order, NOW);
    expect(orderKey({ ...order, email: "alex@example.com", locale: "en" }, NOW)).toBe(first);
    expect(orderKey({ ...order, email: "alex@work.example", locale: "zh-Hant" }, NOW)).toBe(first);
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
    // Last, as what is past its time is taken off the phone, not only passed over (text 76).
    cartKey("tok", 7, NOW);
    expect(unansweredCart("tok", NOW + 4 * HOUR)).toBeNull();
  });

  /** DAN-211, text 76: the phone's own order that was sent and never heard back about. */
  const basket = [
    { number: 81, qty: 2, options: ["large", "spicy"], addons: [] },
    { number: 12, qty: 1, options: [], addons: [] },
  ];

  it("keeps the key of the phone's own order until the shop answers, after a reload too", async () => {
    const local = new Map<string, string>();
    const { keepSent, orderKey, sendAnswered, sentByThisPage, unansweredKey } = await page(local);
    expect(unansweredKey(NOW)).toBeNull();
    const key = orderKey(order, NOW);
    keepSent(order, basket, NOW);
    expect(unansweredKey(NOW)).toBe(key);
    expect(sentByThisPage(NOW)).toBe(true);
    const later = await page(local);
    expect(later.unansweredKey(NOW + 1000)).toBe(key);
    expect(later.sentByThisPage(NOW + 1000)).toBe(false);
    sendAnswered();
    expect(unansweredKey(NOW)).toBeNull();
  });

  it("forgets the kept key when the shop has no such order, and with the seed", async () => {
    const local = new Map<string, string>();
    const { forgetSent, keepSent, orderKey, unansweredKey } = await page(local);
    const key = orderKey(order, NOW);
    keepSent(order, basket, NOW);
    forgetSent(NOW);
    expect(unansweredKey(NOW)).toBeNull();
    // The seed stays: the same order sent again is the same send.
    expect(orderKey(order, NOW)).toBe(key);
    keepSent(order, basket, NOW);
    expect(unansweredKey(NOW + 2 * HOUR)).toBe(key);
    expect(unansweredKey(NOW + 4 * HOUR)).toBeNull();
  });

  it("goes on keeping it while another order or a table's cart is sent", async () => {
    const { cartKey, cartRefused, keepSent, orderKey, unansweredKey } = await page(new Map());
    const key = orderKey(order, NOW);
    keepSent(order, basket, NOW);
    orderKey({ ...order, notes: "No onions" }, NOW);
    cartKey("tok", 4, NOW);
    expect(unansweredKey(NOW)).toBe(key);
    cartRefused(NOW);
    expect(unansweredKey(NOW)).toBe(key);
  });

  it("is kept with nothing of the order that can be read", async () => {
    const local = new Map<string, string>();
    const { keepSent, orderKey } = await page(local);
    const full: PlaceOrderInput = { ...order, notes: "Ring the bell", fulfilment: "delivery", address: "2 Mill Lane", postcode: "LS1 1AA" };
    orderKey(full, NOW);
    keepSent(full, basket, NOW);
    const kept = local.get("dan.send:goldendragon")!;
    for (const word of ["Alex", "900123", "bell", "Mill", "LS1", "large"]) expect(kept).not.toContain(word);
  });

  it("tells whether the bill has changed since, as the key would", async () => {
    const { billChanged, keepSent, orderKey } = await page(new Map());
    orderKey(order, NOW);
    keepSent(order, basket, NOW);
    expect(billChanged(order, basket, NOW)).toBe(false);
    expect(billChanged({ ...order, customerName: " alex  chan " }, [...basket].reverse(), NOW)).toBe(false);
    for (const patch of [{ notes: "No onions" }, { payWith: "card" as const }, { phone: "07700 900124" }]) expect(billChanged({ ...order, ...patch }, basket, NOW), JSON.stringify(patch)).toBe(true);
    expect(billChanged(order, [{ ...basket[0], qty: 3 }, basket[1]], NOW)).toBe(true);
    // Not a whole order now (the way to pay is not chosen): something has been changed.
    expect(billChanged(null, basket, NOW)).toBe(true);
    // A dish the menu now hides (sold out, say, by the first order) is not the customer's change.
    expect(billChanged({ ...order, lines: [order.lines[1]] }, basket, NOW)).toBe(false);
  });

  it("after a reload goes by the dishes alone, as nothing else is still on the page", async () => {
    const local = new Map<string, string>();
    const first = await page(local);
    first.orderKey(order, NOW);
    first.keepSent(order, basket, NOW);
    const { billChanged } = await page(local);
    expect(billChanged(null, basket, NOW)).toBe(false);
    expect(billChanged({ ...order, customerName: "", phone: "" }, basket, NOW)).toBe(false);
    expect(billChanged(null, [basket[0]], NOW)).toBe(true);
  });

  /** DAN-211, text 76: the seed and the mark kept together open the order, so they are not left on the phone. */
  it("removes what opens an order 3 hours after it was first sent, however often it is pressed after", async () => {
    const local = new Map<string, string>();
    const { keepSent, orderKey, unansweredKey } = await page(local);
    const key = orderKey(order, NOW);
    keepSent(order, basket, NOW);
    expect(orderKey(order, NOW + 2 * HOUR)).toBe(key);
    keepSent(order, basket, NOW + 2 * HOUR);
    expect(unansweredKey(NOW + 2 * HOUR)).toBe(key);
    expect(unansweredKey(NOW + 3 * HOUR)).toBeNull();
    expect(local.size).toBe(0);
    expect(orderKey(order, NOW + 3 * HOUR)).not.toBe(key);
  });

  it("removes a table's cart 3 hours after that version was first sent", async () => {
    const local = new Map<string, string>();
    const { cartKey, unansweredCart } = await page(local);
    cartKey("tok", 4, NOW);
    cartKey("tok", 4, NOW + 2 * HOUR);
    expect(unansweredCart("tok", NOW + 2 * HOUR)).toBe(4);
    expect(unansweredCart("tok", NOW + 3 * HOUR)).toBeNull();
    expect(local.size).toBe(0);
    // Kept from before this change, with no time of its own: the record's.
    const old = new Map([["dan.send:goldendragon", JSON.stringify({ seed: "a".repeat(32), at: NOW, cart: { version: 4, mark: "x" } })]]);
    (await page(old)).forgetOld(NOW + 4 * HOUR);
    expect(old.size).toBe(0);
  });

  it("removes it as the page is loaded, with no order or bill asked about", async () => {
    const local = new Map<string, string>();
    const first = await page(local);
    first.orderKey(order, NOW);
    first.keepSent(order, basket, NOW);
    const { forgetOld } = await page(local);
    forgetOld(NOW + 2 * HOUR);
    expect(local.size).toBe(1);
    forgetOld(NOW + 4 * HOUR);
    expect(local.size).toBe(0);
  });

  it("stores only what is read again: nothing of what was typed, not even its mark", async () => {
    const local = new Map<string, string>();
    const { keepSent, orderKey } = await page(local);
    const key = orderKey(order, NOW);
    keepSent(order, basket, NOW);
    const kept = JSON.parse(local.get("dan.send:goldendragon")!) as { sent: Record<string, unknown> };
    expect(Object.keys(kept.sent).sort()).toEqual(["at", "dishes", "mark"]);
    expect(kept.sent.mark).toBe(key.slice(33));
  });

  it("puts back the order kept before, where the one sent after it was refused", async () => {
    const local = new Map<string, string>();
    const { billChanged, keepSent, orderKey, sentByThisPage, unansweredKey } = await page(local);
    const first = orderKey(order, NOW);
    keepSent(order, basket, NOW);
    const changed = { ...order, notes: "No onions" };
    orderKey(changed, NOW + 1000);
    const undo = keepSent(changed, basket, NOW + 1000);
    expect(unansweredKey(NOW + 1000)).not.toBe(first);
    undo(NOW + 2000);
    expect(unansweredKey(NOW + 2000)).toBe(first);
    expect(sentByThisPage(NOW + 2000)).toBe(true);
    expect(billChanged(order, basket, NOW + 2000)).toBe(false);
    // With none before, there is none after.
    const other = await page(new Map());
    other.orderKey(order, NOW);
    other.keepSent(order, basket, NOW)(NOW);
    expect(other.unansweredKey(NOW)).toBeNull();
  });
});
