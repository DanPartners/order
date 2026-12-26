import { beforeEach, describe, expect, it, vi } from "vitest";

/** One tab's storage, which a reload keeps; `load` starts the page in it again. */
let kept: Map<string, string>;
const storage = (map: Map<string, string>) => ({ getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value), removeItem: (key: string) => void map.delete(key) });
let answers: typeof import("./checkout-answers");
async function load() {
  vi.resetModules();
  answers = await import("./checkout-answers");
}

beforeEach(async () => {
  kept = new Map();
  vi.stubGlobal("window", { location: { host: "order.dan.partners", pathname: "/goldendragon" }, sessionStorage: storage(kept), localStorage: storage(new Map()) });
  await load();
});

/** A delivery, as a customer gives it. */
function delivery() {
  answers.setAnswer("way", "delivery");
  answers.setAnswer("address", "5 Long Road");
  answers.setAnswer("name", "Ann");
  answers.setAnswer("phone", "07700 900556");
  answers.setAnswer("email", "ann@example.com");
  answers.setAnswer("notes", "Blue door, no nuts");
  answers.setAnswer("promo", "LUNCH10");
  answers.setAnswer("billTicked", []);
}

describe("what the customer has told the checkout (DAN-211, text 28)", () => {
  it("starts with nothing chosen", () => {
    expect(answers.readAnswers()).toMatchObject({ way: null, address: "", name: "", email: "", notes: "", promo: null, billTicked: null });
  });

  it("keeps collection or delivery for this tab after a reload, and nothing personal", async () => {
    delivery();
    const stored = [...kept.values()].join();
    for (const typed of ["Long Road", "Ann", "07700", "ann@example.com", "Blue door", "LUNCH10"]) expect(stored).not.toContain(typed);
    await load();
    expect(answers.readAnswers()).toMatchObject({ way: "delivery", address: "", name: "", phone: "", email: "", notes: "", promo: null, billTicked: null });
  });

  it("keeps a way the shop has stopped, so that it is asked again, and drops the shop's word of it on a page loaded again", async () => {
    delivery();
    answers.setAnswer("stopped", "delivery");
    expect(answers.readAnswers()).toMatchObject({ way: "delivery", stopped: "delivery" });
    // The shop is read afresh there, and what it offers says it.
    await load();
    expect(answers.readAnswers()).toMatchObject({ way: "delivery", stopped: null });
  });

  it("keeps each shop's own, and reads only a way there is", async () => {
    answers.setAnswer("way", "collection");
    window.location.pathname = "/millane";
    await load();
    expect(answers.readAnswers().way).toBeNull();
    for (const wrong of ["{", "null", '{"way":"eat_in"}', '{"way":7}']) {
      kept.set("dan.way:millane", wrong);
      await load();
      expect(answers.readAnswers().way, wrong).toBeNull();
    }
  });

  it("is cleared once the order it was sent with has gone to the shop, after a reload too", async () => {
    delivery();
    answers.sentAs("order-1");
    // Another order's news is not about this one.
    answers.orderWent("order-0");
    expect(answers.readAnswers().address).toBe("5 Long Road");
    answers.orderWent("order-1");
    expect(answers.readAnswers()).toMatchObject({ way: null, address: "", email: "", notes: "", promo: null, billTicked: null });
    expect(kept.size).toBe(0);

    // Paid on the bank's own page: the order's page hears of it, in a page that has started again.
    delivery();
    answers.sentAs("order-2");
    await load();
    answers.orderWent("order-2");
    expect(answers.readAnswers().way).toBeNull();
    await load();
    expect(answers.readAnswers().way).toBeNull();
  });

  it("stays on the bill while that is stamped, and is gone for the next one", () => {
    delivery();
    answers.sentAs("order-1");
    const release = answers.holdAnswers();
    answers.orderWent("order-1");
    expect(answers.readAnswers().address).toBe("5 Long Road");
    // Loaded again at that moment, nothing is left of it.
    expect(kept.size).toBe(0);
    release();
    expect(answers.readAnswers().address).toBe("");
  });

  it("stays when the order was not paid for, and belongs to the next one once the customer changes it", () => {
    delivery();
    answers.sentAs("order-1");
    answers.holdAnswers()();
    expect(answers.readAnswers().notes).toBe("Blue door, no nuts");
    answers.setAnswer("notes", "Ring twice");
    // The one before is paid after all: this is no longer its note.
    answers.orderWent("order-1");
    expect(answers.readAnswers()).toMatchObject({ way: "delivery", notes: "Ring twice" });
    // So too another address for the confirmation (DAN-313).
    answers.sentAs("order-2");
    answers.setAnswer("email", "ann@work.example");
    answers.orderWent("order-2");
    expect(answers.readAnswers().email).toBe("ann@work.example");
  });

  it("works where the browser keeps nothing", () => {
    vi.stubGlobal("window", { location: window.location, get sessionStorage() { throw new Error("no storage"); } });
    delivery();
    answers.sentAs("order-1");
    expect(answers.readAnswers().way).toBe("delivery");
    answers.orderWent("order-1");
    expect(answers.readAnswers().way).toBeNull();
  });
});
