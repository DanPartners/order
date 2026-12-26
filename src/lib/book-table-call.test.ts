import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* What Book asks the cloud, and what a cloud from before is asked (DAN-211, texts 53 and 57). */
const booked = { token: "a".repeat(64), booking: { number: 1, name: "Ann", party: 2, start: "2026-12-27T19:00:00Z", minutes: 90, state: "booked", cancelledBy: null, canCancel: true } };
const input = { party: 2, start: "2026-12-27T19:00:00Z", name: "Ann Lee", phone: "07700 900123", email: "ann@example.com", note: null, locale: "en" as const };

type Sent = { query: string; variables: { input: Record<string, unknown> } };
let sent: Sent[] = [];

/** A cloud that answers each request with the next of these. */
function cloud(...answers: unknown[]) {
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body) as Sent);
    return { ok: true, json: async () => answers[Math.min(sent.length, answers.length) - 1] };
  });
}
const took = { data: { bookTable: booked } };
const refusal = (message: string, code?: string) => ({ errors: [{ message, ...(code ? { extensions: { code } } : {}) }] });

beforeEach(() => {
  vi.resetModules();
  sent = [];
  vi.stubEnv("NEXT_PUBLIC_DAN_CLOUD_URL", "http://cloud.test");
  vi.stubEnv("NEXT_PUBLIC_DAN_SHOP", "golden");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Book", () => {
  it("asks whether the email went", async () => {
    cloud({ data: { bookTable: { ...booked, booking: { ...booked.booking, emailFailed: true } } } });
    const { bookTable } = await import("./bookings");
    expect((await bookTable(input)).booking.emailFailed).toBe(true);
    expect(sent[0].query).toContain("canCancel emailFailed");
  });

  it("asks a cloud from before without it, and goes on asking without it", async () => {
    cloud(refusal('Unknown field "emailFailed" on type "PublicBooking".'), took);
    const { bookTable } = await import("./bookings");
    expect((await bookTable(input)).token).toBe(booked.token);
    await bookTable(input);
    expect(sent.map((request) => request.query.includes("emailFailed"))).toEqual([true, false, false]);
  });

  it("asks once where the shop refuses the booking", async () => {
    cloud(refusal("That time has just gone.", "slot_taken"));
    const { bookTable } = await import("./bookings");
    await expect(bookTable(input)).rejects.toMatchObject({ code: "slot_taken" });
    expect(sent).toHaveLength(1);
  });

  it("sends the press's key", async () => {
    cloud(took);
    const { bookTable, knowsBookingKeys } = await import("./bookings");
    await bookTable({ ...input, sendKey: "k".repeat(32) });
    expect(sent[0].variables.input.sendKey).toBe("k".repeat(32));
    expect(knowsBookingKeys()).toBe(true);
  });

  it("books without the key at a cloud from before, and leaves an order's key alone", async () => {
    cloud(refusal('Invalid value for argument "input", unknown field "sendKey" of type "BookTableInput"'), took, took, took);
    const { bookTable, knowsBookingKeys } = await import("./bookings");
    const { call } = await import("./api");
    expect((await bookTable({ ...input, sendKey: "k".repeat(32) })).token).toBe(booked.token);
    await bookTable({ ...input, sendKey: "k".repeat(32) });
    expect(sent.map((request) => "sendKey" in request.variables.input)).toEqual([true, false, false]);
    expect(knowsBookingKeys()).toBe(false);
    // Such a cloud does take an order's key: it still goes.
    await call("mutation Order($input: X!) { order(input: $input) }", { input: { sendKey: "o".repeat(32) } });
    expect(sent[3].variables.input.sendKey).toBe("o".repeat(32));
  });
});
