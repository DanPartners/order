import { beforeEach, describe, expect, it, vi } from "vitest";

/* Two tabs of one shop keep one bill (DAN-279): the storage is shared, and each tab has its own copy of the module. */
const KEY = "dan.customer.v1:golden";
const kept = new Map<string, string>();
const events = new Map<string, (event: { key: string | null }) => void>();
const record = () => JSON.parse(kept.get(KEY) ?? "null") as { locale: string; basket: { number: number; qty: number }[] };
const dish = (number: number, qty: number) => ({ number, qty, options: [], addons: [] });
const fromAnotherTab = (locale: string, basket: unknown[]) => kept.set(KEY, JSON.stringify({ locale, reading: null, basket, chosen: true }));

vi.mock("./site", async (actual) => ({ ...(await actual()), shopKey: (base: string) => `${base}:golden` }));

beforeEach(() => {
  vi.resetModules();
  kept.clear();
  events.clear();
  vi.stubGlobal("window", {
    navigator: { language: "en-GB", languages: ["en-GB"] },
    localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) },
    addEventListener: (name: string, run: (event: { key: string | null }) => void) => events.set(name, run),
    removeEventListener: (name: string) => events.delete(name),
  });
});

describe("the bill in two tabs", () => {
  it("takes over the bill another tab has written, and not its language", async () => {
    fromAnotherTab("en", [dish(81, 1)]);
    const { readLocal, subscribeLocal } = await import("./storage");
    readLocal();
    const told = vi.fn();
    subscribeLocal(told);
    fromAnotherTab("zh-Hant", []);
    events.get("storage")!({ key: KEY });
    expect(told).toHaveBeenCalledTimes(1);
    expect(readLocal()).toMatchObject({ locale: "en", basket: [] });
    // Nothing on the bill has changed: nobody is told.
    events.get("storage")!({ key: KEY });
    events.get("storage")!({ key: "something.else" });
    expect(told).toHaveBeenCalledTimes(1);
  });

  it("never writes an older bill over a newer one as the language is chosen", async () => {
    fromAnotherTab("en", [dish(81, 1)]);
    const { readLocal, chooseLocal } = await import("./storage");
    readLocal();
    fromAnotherTab("en", []);
    chooseLocal("zh-Hant", null);
    expect(record()).toMatchObject({ locale: "zh-Hant", basket: [] });
  });
});
