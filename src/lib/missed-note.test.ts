import { afterEach, describe, expect, it, vi } from "vitest";

/** DAN-211, text 76: a guest's note that did not go with the order the shop already has. */
describe("a note that did not go with the order", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  function tab(session = new Map<string, string>(), { broken = false } = {}) {
    const refuse = () => {
      throw new Error("no storage");
    };
    vi.stubGlobal("window", {
      sessionStorage: {
        getItem: (key: string) => (broken ? refuse() : (session.get(key) ?? null)),
        setItem: (key: string, value: string) => void (broken ? refuse() : session.set(key, value)),
        removeItem: (key: string) => void (broken ? refuse() : session.delete(key)),
      },
    });
    vi.resetModules();
    return import("./missed-note");
  }

  it("is the note on the bill where the order has another, or none", async () => {
    const { missedNote } = await tab();
    expect(missedNote("No peanuts, severe allergy", "")).toBe("No peanuts, severe allergy");
    expect(missedNote("  No peanuts ", "Extra spicy")).toBe("No peanuts");
  });

  it("is nothing where the note went, or there is none on the bill", async () => {
    const { missedNote } = await tab();
    expect(missedNote("No peanuts", "No peanuts")).toBeNull();
    expect(missedNote(" no  PEANUTS ", "No peanuts")).toBeNull();
    expect(missedNote("", "Extra spicy")).toBeNull();
    expect(missedNote("   ", "")).toBeNull();
  });

  it("ends the sentence once, however the note ends", async () => {
    const { withNote } = await tab();
    expect(withNote("Tell the staff: {note}.", "No peanuts")).toBe("Tell the staff: No peanuts.");
    expect(withNote("Tell the staff: {note}.", "No peanuts!")).toBe("Tell the staff: No peanuts!");
    expect(withNote("請直接告訴店員：{note}。", "不要花生。")).toBe("請直接告訴店員：不要花生。");
    expect(withNote("Tell the staff: {note}.", "Costs $& more")).toBe("Tell the staff: Costs $& more.");
  });

  it("is kept for the tab, with its order, until it is closed", async () => {
    const session = new Map<string, string>();
    const first = await tab(session);
    first.keepMissedNote("token-1", "No peanuts");
    const again = await tab(session);
    expect(again.keptNote("token-1")).toBe("No peanuts");
    expect(again.keptNote("token-2")).toBeNull();
    again.closeMissedNote("token-1");
    expect(again.keptNote("token-1")).toBeNull();
    expect(session.size).toBe(0);
  });

  it("is kept for the visit by a browser that keeps nothing", async () => {
    const { closeMissedNote, keepMissedNote, keptNote } = await tab(new Map(), { broken: true });
    keepMissedNote("token-1", "No peanuts");
    expect(keptNote("token-1")).toBe("No peanuts");
    closeMissedNote("token-1");
    expect(keptNote("token-1")).toBeNull();
  });
});
