import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* One press of Book, one booking (DAN-211, text 57): what the phone keeps, and the key it sends. */
const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 26, 12);
const ann = { party: 2, start: "2026-12-27T19:00:00Z", name: "Ann Lee", phone: "07700 900123", email: "ann@example.com", note: null };
let kept = new Map<string, string>();

vi.mock("./site", async (actual) => ({ ...(await actual()), shopKey: (base: string) => `${base}:golden` }));

beforeEach(() => {
  vi.resetModules();
  kept = new Map();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

/** The module as a page loaded now has it: nothing but what the phone keeps. */
async function page() {
  vi.resetModules();
  return import("./booking-key");
}

describe("the key of a booking", () => {
  it("is the same for the same details, after a reload too, however they are typed", async () => {
    const first = (await page()).bookingSend(ann, NOW);
    expect(first.key).toMatch(/^[0-9a-f]{32}-[0-9a-f]{14}$/);
    const again = (await page()).bookingSend({ ...ann, name: " ann  LEE ", phone: "+44 7700 900123", email: "Ann@example.com ", note: "" }, NOW + HOUR);
    expect(again.key).toBe(first.key);
  });

  it("is another for any detail changed", async () => {
    const { bookingSend } = await page();
    const keys = [ann, { ...ann, party: 3 }, { ...ann, start: "2026-12-27T20:00:00Z" }, { ...ann, name: "Bo" }, { ...ann, phone: "07700 900456" }, { ...ann, email: "bo@example.com" }, { ...ann, note: "A high chair" }].map((details) => bookingSend(details, NOW).key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("is forgotten once the booking is made: the same details then book anew", async () => {
    const { bookingSend, unansweredBookings } = await page();
    const first = bookingSend(ann, NOW);
    first.answered(null, true);
    expect(unansweredBookings(NOW)).toEqual([]);
    expect(kept.size).toBe(0);
    expect(bookingSend(ann, NOW).key).not.toBe(first.key);
  });

  it("keeps nothing that can be read", async () => {
    (await page()).bookingSend({ ...ann, note: "A high chair" }, NOW);
    for (const value of kept.values()) expect(value).not.toMatch(/ann|lee|07700|900123|example|chair|2026/i);
  });

  it("goes three hours after the details were first sent, and pressing again moves nothing", async () => {
    const { bookingSend } = await page();
    const first = bookingSend(ann, NOW);
    bookingSend(ann, NOW + 2 * HOUR);
    const later = await page();
    expect(later.unansweredBookings(NOW + 2 * HOUR)).toHaveLength(1);
    later.forgetOldBooking(NOW + 4 * HOUR);
    expect(kept.size).toBe(0);
    expect(later.bookingSend(ann, NOW + 4 * HOUR).key).not.toBe(first.key);
  });

  it("forgets a press the shop then refuses, as it booked nothing", async () => {
    const { bookingSend, unansweredBookings } = await page();
    bookingSend(ann, NOW);
    bookingSend(ann, NOW).answered("slot_taken", true);
    expect(unansweredBookings(NOW)).toEqual([]);
  });

  it("keeps an earlier lost press when other details are refused", async () => {
    const { bookingSend, bookingMark, unansweredBookings } = await page();
    const lost = bookingSend(ann, NOW);
    bookingSend({ ...ann, start: "2026-12-27T19:30:00Z" }, NOW).answered("already_booked", true);
    expect(unansweredBookings(NOW)).toEqual([bookingMark(ann)]);
    expect(bookingSend(ann, NOW).key).toBe(lost.key);
  });

  it("keeps a lost press where the refusal says nothing of it", async () => {
    const { bookingSend, unansweredBookings } = await page();
    bookingSend(ann, NOW);
    // Too many tries from here, and a cloud from before keys, which books whatever it has booked before.
    bookingSend(ann, NOW).answered("rate_limited", true);
    bookingSend(ann, NOW).answered("already_booked", false);
    expect(unansweredBookings(NOW)).toHaveLength(1);
  });

  it("keeps nothing for a first press the shop refuses", async () => {
    const { bookingSend, unansweredBookings } = await page();
    bookingSend(ann, NOW).answered("rate_limited", true);
    expect(unansweredBookings(NOW)).toEqual([]);
  });

  it("is kept for the visit where the phone keeps nothing", async () => {
    vi.stubGlobal("window", {});
    const { bookingSend } = await page();
    expect(bookingSend(ann, NOW).key).toBe(bookingSend(ann, NOW).key);
  });
});
