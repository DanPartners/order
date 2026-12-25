import { beforeEach, describe, expect, it, vi } from "vitest";
import { basketBack, canGiveUp, tryGiveUp } from "./give-up";

/** The browser's storage, as much of it as the basket and the answers use. */
function storage() {
  const kept = new Map<string, string>();
  return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) };
}

const rice = { number: 81, qty: 2, options: [], addons: [] };
const duck = { number: 1, qty: 1, options: ["half"], addons: [] };

const TOKEN = "a".repeat(32);

/** The cloud as these calls find it: what it answers to giving up, and how the order reads after. None: no answer. */
function shop(givenUp: { status: string } | string | null, reads: string | null = null) {
  const asked: string[] = [];
  const fetchImpl = (async (_: string, init: RequestInit) => {
    const giving = String(init.body).includes("giveUpPayment(");
    asked.push(giving ? "giveUpPayment" : "order");
    const answer = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    if (giving) {
      if (givenUp === null) throw new TypeError("the line dropped");
      return answer(typeof givenUp === "string" ? { errors: [{ message: "No.", extensions: { code: givenUp } }] } : { data: { giveUpPayment: givenUp } });
    }
    if (reads === null) throw new TypeError("the line dropped");
    return answer({ data: { order: { status: reads } } });
  }) as typeof fetch;
  return { asked, options: { fetchImpl, base: "https://api.shop.example", shop: "goldendragon.dan.partners" } };
}

const ask = (givenUp: Parameters<typeof shop>[0], reads: string | null = null) => tryGiveUp(TOKEN, shop(givenUp, reads).options);

describe("what comes of giving an order up (DAN-211, text 05)", () => {
  it("has the dishes back once the shop says the order has ended", async () => {
    expect(await ask({ status: "expired" })).toEqual({ kind: "back" });
  });

  it("has them back all the same where there is no such order", async () => {
    expect(await ask("not_found")).toEqual({ kind: "back" });
  });

  it("says the bank is still working, and reads nothing", async () => {
    const at = shop("payment_processing");
    expect(await tryGiveUp(TOKEN, at.options)).toEqual({ kind: "said", why: "payAtBank" });
    expect(at.asked).toEqual(["giveUpPayment"]);
  });

  it("says it could not be stopped for every other refusal, and for no answer at all", async () => {
    for (const code of ["payment_unavailable", "something_new", null]) expect(await ask(code)).toEqual({ kind: "said", why: "payNotStopped" });
    // Not ended, whatever the answer says of it.
    expect(await ask({ status: "awaiting_payment" })).toEqual({ kind: "said", why: "payNotStopped" });
  });

  it("says to try later once there were too many tries: the shop's count runs for an hour", async () => {
    expect(await ask("rate_limited")).toEqual({ kind: "said", why: "payStopLimited" });
  });

  it("opens a payment that went through as the paid order, and never as given up", async () => {
    expect(await ask("already_paid", "new")).toEqual({ kind: "show", order: { status: "new" } });
    // The shop's word of it is still to come, or it cannot be read just now: asked until it says.
    expect(await ask("already_paid", "awaiting_payment")).toEqual({ kind: "paid" });
    expect(await ask("already_paid")).toEqual({ kind: "paid" });
    expect(await ask("already_paid", "expired")).not.toEqual({ kind: "back" });
  });

  it("reads an order with nothing to stop again, and shows it as it is", async () => {
    for (const code of ["bank_transfer", "not_paying"]) {
      expect(await ask(code, "awaiting_payment")).toEqual({ kind: "show", order: { status: "awaiting_payment" } });
      expect(await ask(code, "new")).toEqual({ kind: "show", order: { status: "new" } });
      // Ended meanwhile: its dishes come back.
      expect(await ask(code, "expired")).toEqual({ kind: "back" });
      expect(await ask(code)).toEqual({ kind: "said", why: "payNotStopped" });
    }
  });
});

describe("whether the bill has the way back from the order on it (DAN-211, text 05)", () => {
  const card = { here: {}, order: { payment: { method: "card" } } };

  it("has it for a card order that waits and was placed from this checkout", () => {
    expect(canGiveUp(card, false)).toBe(true);
  });

  it("has none for a bank transfer or pay at the counter: the shop has the order", () => {
    for (const method of ["bank_transfer", "at_shop"]) expect(canGiveUp({ ...card, order: { payment: { method } } }, false)).toBe(false);
  });

  it("has none with nothing placed from here, at a table (which has its own), or once it is stamped", () => {
    expect(canGiveUp(null, false)).toBe(false);
    expect(canGiveUp({ order: card.order }, false)).toBe(false);
    expect(canGiveUp({ ...card, table: "t" }, false)).toBe(false);
    expect(canGiveUp(card, true)).toBe(false);
  });
});

describe("the dishes of an order given up, back on the bill", () => {
  it("stands beside what was chosen meanwhile, and counts a dish in both together", () => {
    const meanwhile = [{ number: 2, qty: 1, options: [], addons: [] }, { ...rice, qty: 1 }];
    expect(basketBack([rice, duck], meanwhile)).toEqual([{ ...rice, qty: 3 }, duck, meanwhile[0]]);
  });

  it("keeps the same dish taken two ways as two lines", () => {
    expect(basketBack([duck], [{ ...duck, options: ["quarter"] }])).toHaveLength(2);
  });

  it("is the order alone when nothing was chosen meanwhile", () => {
    expect(basketBack([rice], [])).toEqual([rice]);
  });
});

describe("putting the order back", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("window", { localStorage: storage(), sessionStorage: storage(), location: { hostname: "localhost", pathname: "/shop" }, navigator: { language: "en" } });
  });

  it("writes the basket, and drops the shop's price of the bill as it was", async () => {
    const { putOnBill } = await import("./give-up");
    const answers = await import("./checkout-answers");
    const local = await import("./storage");
    local.writeLocal({ basket: [{ number: 2, qty: 1, options: [], addons: [] }] });
    answers.setAnswer("notes", "No nuts");
    const quote = { totalPence: 780, lines: [], addons: [] };
    answers.setAnswer("priced", { key: '{"lines":[{"number":81,"qty":2}]}', quote, code: null });
    putOnBill([rice]);
    expect(local.readLocal().basket.map((entry) => [entry.number, entry.qty])).toEqual([[81, 2], [2, 1]]);
    // The figure is asked for again: no bill has this key, and the quote stays as the sign that there was one.
    expect(answers.readAnswers().priced).toEqual({ key: '{"lines":[]}', quote, code: null });
    expect(answers.readAnswers().notes).toBe("No nuts");
    const { cameBack } = await import("./give-up");
    expect(cameBack(answers.readAnswers().priced)).toBe(true);
    expect(cameBack({ key: "another" })).toBe(false);
  });

  it("drops the courier's price, which can be used once only, and keeps the address it was for (DAN-211, text 05)", async () => {
    const { putOnBill } = await import("./give-up");
    const answers = await import("./checkout-answers");
    answers.setAnswer("address", "1 High Street");
    answers.setAnswer("postcode", "M1 1AE");
    answers.setAnswer("deliveryQuote", { for: "1 High Street|M11AE", quote: { token: "q1", feePence: 300, expiresAt: "2027-01-01T00:00:00Z" } });
    putOnBill([rice]);
    expect(answers.readAnswers()).toMatchObject({ address: "1 High Street", postcode: "M1 1AE", deliveryQuote: null });
  });
});
