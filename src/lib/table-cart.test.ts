import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api-error";
import { lines } from "./basket";
import { COPY, errorKey } from "./i18n";
import type { MenuItem } from "./types";

const call = vi.fn();
const loadOrder = vi.fn();
vi.mock("./api", () => ({ call: (...args: unknown[]) => call(...args), loadOrder: (...args: unknown[]) => loadOrder(...args) }));

const cartModule = () => import("./table-cart");

const ana = { number: 1, name: "Ana" };
const ben = { number: 2, name: "" };
const line = (id: string, number: number, qty: number, by = ana) => ({ id, number, qty, options: [], addons: [], by });
const answer = (version: number, cartLines = [line("l1", 81, 1)], you = ana) => ({ you, cart: { version, lines: cartLines, sending: null, lastSent: null } });

const item = (number: number): MenuItem =>
  ({ id: `item-${number}`, number, categoryId: "rice", nameEn: `Dish ${number}`, nameZh: null, pricePence: 390, allergens: [], includes: [], soldOut: false, photo: null }) as unknown as MenuItem;

beforeEach(async () => {
  call.mockReset();
  loadOrder.mockReset();
  (await cartModule()).clearTableCart();
});

describe("a table's shared cart (DAN-136)", () => {
  it("keeps only what the site knows from the cloud's answer", async () => {
    const { readCart } = await cartModule();
    const read = readCart("tok", {
      you: { number: 2, name: "" },
      cart: {
        version: 4,
        lines: [line("l1", 81, 2), { ...line("bad id!", 82, 1) }, { ...line("l3", 83, 0) }, { id: "l4", number: 84, qty: 1, options: ["large", "NOT ok"], addons: [7], by: ben }, { id: "l5", number: 85, qty: 1 }],
        sending: { number: 1, name: "Ana" },
        lastSent: { by: { number: 2, name: "" }, number: 12, at: "2026-12-09T12:00:00Z" },
        // What the shop took off because it is no longer served at this time of day (DAN-166).
        takenOff: [{ number: 12, nameEn: "Full English", nameZh: "全英式早餐" }, { number: 14, nameEn: "Porridge", nameZh: "" }, { number: 0, nameEn: "No number" }, "not an item"],
      },
    });
    expect(read).toEqual({
      token: "tok",
      version: 4,
      lines: [line("l1", 81, 2), { id: "l4", number: 84, qty: 1, options: ["large"], addons: [], by: ben }],
      sending: ana,
      paying: false,
      paymentAtBank: false,
      refused: [],
      lastSent: { by: ben, number: 12, at: "2026-12-09T12:00:00Z" },
      takenOff: [
        { number: 12, nameEn: "Full English", nameZh: "全英式早餐" },
        { number: 14, nameEn: "Porridge", nameZh: "Porridge" },
      ],
      you: ben,
    });
    // Asked for with the cart, every time.
    expect((await cartModule()).cartFields()).toContain("takenOff { number itemId nameEn nameZh reason }");
    // A cart nothing came off has an empty list.
    expect(readCart("tok", answer(1))?.takenOff).toEqual([]);
    // A closed table, or a cloud from before the cart: none.
    expect(readCart("tok", {})).toBeNull();
    expect(readCart("tok", { cart: { version: -1, lines: [] } })).toBeNull();
  });

  it("puts each guest's line on the bill as its own, even of the same dish taken the same way", async () => {
    const { basketOf, readCart } = await cartModule();
    const cart = readCart("tok", answer(2, [line("a", 81, 1, ana), line("b", 81, 3, ben)]))!;
    const rows = lines(basketOf(cart), [item(81)]);
    expect(rows.map((row) => [row.key, row.qty, row.entry.by?.number])).toEqual([
      ["a", 1, 1],
      ["b", 3, 2],
    ]);
  });

  it("calls a guest by the name they gave, or by their place at the table", async () => {
    const { guestLabel, sameGuest } = await cartModule();
    expect(guestLabel(ana, COPY.en.guestN)).toBe("Ana");
    expect(guestLabel(ben, COPY.en.guestN)).toBe("Guest 2");
    expect(guestLabel({ number: 3, name: "  " }, COPY["zh-Hant"].guestN)).toBe("客人 3");
    expect(sameGuest(ana, { number: 1, name: "" })).toBe(true);
    expect(sameGuest(ana, ben)).toBe(false);
    expect(sameGuest(ana, null)).toBe(false);
  });

  it("never goes back to an older cart when answers cross", async () => {
    const { addToTableCart, setTableCart } = await cartModule();
    setTableCart("tok", answer(3, [line("l1", 81, 3)]));
    setTableCart("tok", answer(2, [line("l1", 81, 2)]));
    call.mockResolvedValueOnce({ addToTableCart: answer(4, [line("l1", 81, 4)]) });
    await addToTableCart("tok", { number: 81, options: [], addons: [] }, 1);
    // The add went at version 3: the older answer (2) was left.
    expect(call.mock.calls[0][1]).toEqual({ token: "tok", version: 3, line: { number: 81, qty: 1, options: [], addons: [] } });
  });

  it("adds again on top of a cart that moved on, once", async () => {
    const { addToTableCart, setTableCart } = await cartModule();
    setTableCart("tok", answer(1));
    call
      .mockRejectedValueOnce(new ApiError("cart_changed", "moved on"))
      .mockResolvedValueOnce({ table: answer(2, [line("l1", 81, 1), line("l2", 82, 1, ben)]) })
      .mockResolvedValueOnce({ addToTableCart: answer(3) });
    await addToTableCart("tok", { number: 81, options: [], addons: [] }, 1);
    expect(call.mock.calls.map((args) => [String(args[0]).match(/(addToTableCart|table)\(/)?.[1], (args[1] as { version?: number }).version])).toEqual([
      ["addToTableCart", 1],
      ["table", undefined],
      ["addToTableCart", 2],
    ]);
  });

  it("does not change a line of a cart that moved on: it reads the cart again and says so", async () => {
    const { setTableCartLine, setTableCart } = await cartModule();
    setTableCart("tok", answer(5));
    call.mockRejectedValueOnce(new ApiError("cart_changed", "moved on")).mockResolvedValueOnce({ table: answer(6, []) });
    await expect(setTableCartLine("tok", "l1", 0)).rejects.toMatchObject({ code: "cart_changed" });
    expect(call).toHaveBeenCalledTimes(2);
    expect(call.mock.calls[0][1]).toEqual({ token: "tok", version: 5, lineId: "l1", qty: 0 });
  });

  it("sends one change at a time, each at the version the one before left", async () => {
    const { addToTableCart, setTableCart } = await cartModule();
    setTableCart("tok", answer(0, []));
    let release: (value: unknown) => void = () => undefined;
    call.mockImplementationOnce(() => new Promise((resolve) => (release = resolve))).mockResolvedValueOnce({ addToTableCart: answer(2, [line("l1", 81, 2)]) });
    const first = addToTableCart("tok", { number: 81, options: [], addons: [] }, 1);
    const second = addToTableCart("tok", { number: 81, options: [], addons: [] }, 1);
    await Promise.resolve();
    expect(call).toHaveBeenCalledTimes(1);
    release({ addToTableCart: answer(1) });
    await Promise.all([first, second]);
    expect(call.mock.calls.map((args) => (args[1] as { version: number }).version)).toEqual([0, 1]);
  });

  it("says each refusal of the cart in English and Chinese", () => {
    for (const code of ["cart_changed", "cart_sending", "cart_paying", "cart_sent", "cart_empty", "cart_full", "already_paid"]) {
      expect(errorKey(code), code).not.toBe("errGeneric");
      expect(COPY.en[errorKey(code)]).toBeTruthy();
      expect(COPY["zh-Hant"][errorKey(code)]).toBeTruthy();
    }
  });
});

describe("a table's cart waits for its card payment (DAN-145)", () => {
  const paying = (version: number, by = ana) => ({ you: ben, cart: { version, lines: [line("l1", 81, 1)], sending: by, paying: true, lastSent: null } });

  it("knows who is paying for the cart, and only while someone is sending it", async () => {
    const { readCart } = await cartModule();
    expect(readCart("tok", paying(3))).toMatchObject({ sending: ana, paying: true });
    // Paying with nobody sending it is a cloud mistake: nothing is held.
    expect(readCart("tok", { you: ben, cart: { version: 3, lines: [], sending: null, paying: true } })).toMatchObject({ sending: null, paying: false });
    // A cloud from before DAN-145 says nothing: not paying.
    expect(readCart("tok", answer(3))).toMatchObject({ paying: false });
  });

  it("knows that a bank is still working on a payment, held or not, and reads an answer without it as no (DAN-211, text 05)", async () => {
    const { cartFields, readCart } = await cartModule();
    const said = (cart: object) => readCart("tok", { you: ben, cart: { version: 3, lines: [], sending: null, ...cart } })?.paymentAtBank;
    expect(cartFields()).toContain(" paymentAtBank ");
    // It stays true after the cart is let go.
    expect(said({ paying: false, paymentAtBank: true })).toBe(true);
    expect(said({ paymentAtBank: false })).toBe(false);
    // A cloud from before the field, or an answer kept on the phone.
    expect(said({})).toBe(false);
    expect(said({ paymentAtBank: "yes" })).toBe(false);
  });

  it("goes back to the bill: the shop gives the cart back, as it was, at a new version", async () => {
    const { cancelTablePayment, setTableCart, setTableCartLine } = await cartModule();
    setTableCart("tok", paying(3, ben));
    call.mockResolvedValueOnce({ cancelTablePayment: answer(4, [line("l1", 81, 1)], ben) });
    await cancelTablePayment("tok");
    expect(call).toHaveBeenCalledWith(expect.stringContaining("cancelTablePayment(token: $token)"), { token: "tok" });
    expect(call.mock.calls[0][0]).toContain("paying");
    // The cart is the one given back: the next change goes at its version.
    call.mockResolvedValueOnce({ setTableCartLine: answer(5, [line("l1", 81, 2)], ben) });
    await setTableCartLine("tok", "l1", 2);
    expect(call.mock.calls[1][1]).toEqual({ token: "tok", version: 4, lineId: "l1", qty: 2 });
  });

  it("passes on why it could not go back, and changes nothing", async () => {
    const { cancelTablePayment, setTableCart, setTableCartLine } = await cartModule();
    setTableCart("tok", paying(3, ben));
    call.mockRejectedValueOnce(new ApiError("payment_unavailable", "We could not stop the payment just now."));
    await expect(cancelTablePayment("tok")).rejects.toMatchObject({ code: "payment_unavailable" });
    call.mockRejectedValueOnce(new ApiError("cart_paying", "Guest 2 is paying for the table's order now."));
    await expect(setTableCartLine("tok", "l1", 2)).rejects.toMatchObject({ code: "cart_paying" });
    expect(call.mock.calls[1][1]).toMatchObject({ version: 3 });
  });

  it("tells a bank still at work from any other way the payment could not be stopped (DAN-211, text 05)", async () => {
    const { whyNotStopped } = await cartModule();
    expect(whyNotStopped(new ApiError("payment_processing", "Your bank is still working on this payment."))).toBe("bank");
    for (const code of ["payment_unavailable", "unreachable", "rate_limited", "table_closed", "error"]) {
      expect(whyNotStopped(new ApiError(code, code)), code).toBe("failed");
    }
    expect(whyNotStopped(new Error("anything else"))).toBe("failed");
    expect(COPY.en.payAtBank).toBe("Your bank is still working on this payment. It may still go through: wait a moment before you pay again.");
    expect(COPY["zh-Hant"].payAtBank).toBe("銀行仍在處理這筆付款，可能仍會成功，請稍候，不要重複付款。");
    expect(COPY.en.payNotStopped).toBe("We could not stop the payment just now. Try again in a moment.");
    expect(COPY["zh-Hant"].payNotStopped).toBe("暫時未能停止這筆付款，請稍後再試。");
  });

  it("says who is paying, and going back, in English and Chinese", () => {
    expect(COPY.en.cartPayingBy.replace("{name}", "Ana")).toBe("Ana is paying for the table’s order.");
    expect(COPY["zh-Hant"].cartPayingBy.replace("{name}", "Ana")).toBe("Ana 正在為這張枱付款。");
    expect(COPY.en.backToBill).toBe("Back to the bill");
    expect(COPY["zh-Hant"].backToBill).toBe("返回賬單");
  });
});

describe("giving a table's payment up (DAN-211, text 05)", () => {
  const paying = { you: ana, cart: { version: 3, lines: [line("l1", 81, 1)], sending: ana, paying: true, lastSent: null } };
  const refusing = (code: string) => call.mockRejectedValueOnce(new ApiError(code, code));
  const giveUp = async (order: string | null = "ord") => (await cartModule()).giveUpTablePayment("tok", order);

  it("gives the cart back", async () => {
    call.mockResolvedValueOnce({ cancelTablePayment: answer(4) });
    expect(await giveUp()).toEqual({ kind: "back" });
    expect(loadOrder).not.toHaveBeenCalled();
  });

  it("says a payment that went through did, with the order where it can be read", async () => {
    refusing("already_paid");
    loadOrder.mockResolvedValueOnce({ status: "new" });
    expect(await giveUp()).toEqual({ kind: "paid", order: { status: "new" } });
    // The shop's word that it went through is enough, where the order cannot be read or is not known here.
    refusing("already_paid");
    loadOrder.mockRejectedValueOnce(new ApiError("unreachable", "unreachable"));
    expect(await giveUp()).toEqual({ kind: "paid", order: null });
    refusing("already_paid");
    expect(await giveUp(null)).toEqual({ kind: "paid", order: null });
    // No longer waiting, so it went through, though the shop said only that no payment waits.
    refusing("not_paying");
    loadOrder.mockResolvedValueOnce({ status: "accepted" });
    expect(await giveUp()).toEqual({ kind: "paid", order: { status: "accepted" } });
  });

  it("says that the table is closed, or has a new code (DAN-274)", async () => {
    for (const code of ["table_closed", "table_code_old"]) {
      refusing(code);
      expect(await giveUp(), code).toEqual({ kind: "closed" });
    }
    expect(loadOrder).not.toHaveBeenCalled();
  });

  it("says when the time to pay ran out", async () => {
    for (const code of ["not_paying", "already_paid"]) {
      refusing(code);
      loadOrder.mockResolvedValueOnce({ status: "expired" });
      expect(await giveUp(), code).toEqual({ kind: "lapsed" });
    }
  });

  it("says why nothing was given up, and reads the cart again", async () => {
    const { setTableCart } = await cartModule();
    setTableCart("tok", paying);
    refusing("payment_processing");
    call.mockResolvedValueOnce({ table: paying });
    expect(await giveUp()).toEqual({ kind: "kept", why: "bank", ended: false });
    await vi.waitFor(() => expect(call.mock.calls.at(-1)![0]).toContain("query Table"));
    refusing("payment_unavailable");
    expect(await giveUp()).toEqual({ kind: "kept", why: "failed", ended: false });
    // Ended, and nothing says the order went through or ran out of time.
    refusing("not_paying");
    loadOrder.mockResolvedValueOnce({ status: "awaiting_payment" });
    expect(await giveUp()).toEqual({ kind: "kept", why: "failed", ended: true });
    refusing("not_paying");
    expect(await giveUp(null)).toEqual({ kind: "kept", why: "failed", ended: true });
  });

  it("says the bank is still working, not to try again, once the cart was let go with the bank at work", async () => {
    const { setTableCart } = await cartModule();
    setTableCart("tok", { you: ana, cart: { version: 3, lines: [line("l1", 81, 1)], sending: null, paying: false, paymentAtBank: true, lastSent: null } });
    refusing("not_paying");
    loadOrder.mockResolvedValueOnce({ status: "awaiting_payment" });
    expect(await giveUp()).toEqual({ kind: "kept", why: "bank", ended: true });
    // A fault of the line is still only that.
    refusing("payment_unavailable");
    expect(await giveUp()).toEqual({ kind: "kept", why: "failed", ended: false });
  });

  it("says a payment went through where the shop had heard of it first and only the cart, read again, shows it sent", async () => {
    const { setTableCart } = await cartModule();
    const sent = (at: string, by = ana) => ({ by, number: 7, at });
    const behind = { you: ana, cart: { ...paying.cart, lastSent: sent("2026-12-25T18:00:00Z") } };
    const now = (version: number, lastSent: ReturnType<typeof sent>) => ({ table: { you: ana, cart: { version, lines: [], sending: null, lastSent } } });
    // This phone's cart is behind, and it no longer knows the order.
    setTableCart("tok", behind);
    refusing("not_paying");
    call.mockResolvedValueOnce(now(4, sent("2026-12-25T19:00:00Z")));
    expect(await giveUp(null)).toEqual({ kind: "paid", order: null });
    // It knows the order, which cannot be read just then.
    setTableCart("tok", { you: ana, cart: { ...behind.cart, version: 5, lastSent: sent("2026-12-25T19:00:00Z") } });
    refusing("not_paying");
    loadOrder.mockRejectedValueOnce(new ApiError("unreachable", "unreachable"));
    call.mockResolvedValueOnce(now(6, sent("2026-12-25T20:00:00Z")));
    expect(await giveUp()).toEqual({ kind: "paid", order: null });
    // A payment that lapsed leaves the last send as it was, and another guest's send is not this guest's payment.
    for (const [version, lastSent] of [[8, sent("2026-12-25T20:00:00Z")], [10, sent("2026-12-25T21:00:00Z", { number: 2, name: "" })]] as const) {
      setTableCart("tok", { you: ana, cart: { ...behind.cart, version: version - 1, lastSent: sent("2026-12-25T20:00:00Z") } });
      refusing("not_paying");
      call.mockResolvedValueOnce(now(version, lastSent));
      expect(await giveUp(null), lastSent.at).toEqual({ kind: "kept", why: "failed", ended: true });
    }
  });

  it("keeps the word that it went through until it is closed or someone adds to the cart again", async () => {
    const { sayWentThrough, setTableCart, wentThroughAt, clearTableCart } = await cartModule();
    setTableCart("tok", paying);
    sayWentThrough("tok");
    expect(wentThroughAt("tok")).toBe(true);
    expect(wentThroughAt("other")).toBe(false);
    // The cart read again is empty: it is still said.
    setTableCart("tok", answer(4, []));
    expect(wentThroughAt("tok")).toBe(true);
    setTableCart("tok", answer(5));
    expect(wentThroughAt("tok")).toBe(false);
    sayWentThrough("tok");
    sayWentThrough(null);
    expect(wentThroughAt("tok")).toBe(false);
    sayWentThrough("tok");
    clearTableCart();
    expect(wentThroughAt("tok")).toBe(false);
  });

  it("drops the word where somebody else has added before this phone saw the cart empty", async () => {
    const { sayWentThrough, setTableCart, wentThroughAt } = await cartModule();
    setTableCart("tok", paying);
    sayWentThrough("tok");
    // The same cart read again, as it stands: still said.
    setTableCart("tok", paying);
    expect(wentThroughAt("tok")).toBe(true);
    // Sent and paid, and added to again, both since this phone last read it: the empty cart is never seen.
    setTableCart("tok", answer(5, [line("l2", 81, 1, ben)]));
    expect(wentThroughAt("tok")).toBe(false);
  });
});

describe("what somebody else did to it (DAN-211, text 44)", () => {
  const sent = (version: number, by: { number: number; name: string }) => ({ you: ana, cart: { version, lines: [], sending: null, lastSent: { by, number: 7, at: "2026-12-24T12:00:00Z" } } });
  const two = [line("l1", 81, 1), line("l2", 82, 1, ben)];

  it("tells another guest's change from this phone's own, whichever way the news of its own comes first", async () => {
    const { addToTableCart, othersDid, setTableCart, setTableCartLine } = await cartModule();
    setTableCart("tok", answer(1));
    expect(othersDid("tok")).toEqual({ changes: 0, before: "", emptied: false });
    setTableCart("tok", answer(2, two));
    const first = othersDid("tok");
    expect(first).toMatchObject({ changes: 1, emptied: false });
    expect(first.before).not.toBe("");

    // Its own add: the table's channel says so before the answer does.
    call.mockImplementationOnce(async () => {
      setTableCart("tok", answer(3, [...two, line("l3", 83, 1)]));
      return { addToTableCart: answer(3, [...two, line("l3", 83, 1)]) };
    });
    await addToTableCart("tok", { number: 83, options: [], addons: [] }, 1);
    expect(othersDid("tok").changes).toBe(1);

    // Its own, and another guest's right behind it in the same news.
    call.mockImplementationOnce(async () => {
      setTableCart("tok", answer(5, [line("l1", 81, 1)]));
      return { setTableCartLine: answer(4, two) };
    });
    await setTableCartLine("tok", "l3", 0);
    expect(othersDid("tok").changes).toBe(2);
  });

  it("does not blame another guest for a change of its own whose answer was lost, nor for a table that only started sending", async () => {
    const { addToTableCart, othersDid, setTableCart } = await cartModule();
    setTableCart("tok", answer(1));
    call.mockImplementationOnce(async () => {
      setTableCart("tok", answer(2, two));
      throw new ApiError("unreachable", "", {});
    });
    await expect(addToTableCart("tok", { number: 82, options: [], addons: [] }, 1)).rejects.toThrow();
    setTableCart("tok", { you: ana, cart: { ...answer(3, two).cart, sending: ben } });
    expect(othersDid("tok").changes).toBe(0);
  });

  it("says that the last of it was taken off, until there is something on it again; not when it was sent, ran out of hours, or was taken off here", async () => {
    const { othersDid, setTableCart, setTableCartLine } = await cartModule();
    setTableCart("tok", answer(1));
    setTableCart("tok", answer(2, []));
    expect(othersDid("tok")).toMatchObject({ changes: 1, emptied: true });
    setTableCart("tok", answer(3));
    expect(othersDid("tok").emptied).toBe(false);
    setTableCart("tok", sent(4, ben));
    expect(othersDid("tok")).toMatchObject({ changes: 2, emptied: false });
    setTableCart("tok", { ...answer(5), cart: { ...answer(5).cart, lastSent: sent(4, ben).cart.lastSent } });
    setTableCart("tok", { ...answer(6), cart: { ...sent(6, ben).cart, takenOff: [{ number: 81, nameEn: "Full English", nameZh: "" }] } });
    expect(othersDid("tok").emptied).toBe(false);

    setTableCart("tok", { ...answer(7), cart: { ...answer(7).cart, lastSent: sent(4, ben).cart.lastSent } });
    call.mockResolvedValueOnce({ setTableCartLine: sent(8, ben) });
    await setTableCartLine("tok", "l1", 0);
    expect(othersDid("tok").emptied).toBe(false);
  });
});

describe("why a dish came off the table's cart (DAN-261)", () => {
  const off = (reason?: unknown) => ({ ...answer(3), cart: { ...answer(3).cart, takenOff: [{ number: 13, nameEn: "Won ton soup", nameZh: "雲吞湯", reason }] } });

  it("reads each reason the cloud gives, and one it does not know as no longer available", async () => {
    const { readCart } = await cartModule();
    const read = (reason?: unknown) => readCart("tok", off(reason))!.takenOff[0].reason;
    expect(["NOT_SERVED", "SOLD_OUT", "OFF_MENU", "CHANGED", "SOMETHING_NEW"].map(read)).toEqual(["not_served", "sold_out", "off_menu", "changed", "off_menu"]);
    // A cloud from before the reason takes off only what is no longer served.
    expect(read()).toBeUndefined();
  });

  it("asks a cloud that does not know the reason again without it, and does not ask for it after", async () => {
    const { cartFields, reloadTableCart } = await cartModule();
    call.mockRejectedValueOnce(new ApiError("error", 'Unknown field "reason" on type "TableCartTakenOff".'));
    call.mockResolvedValue({ table: answer(2) });
    await reloadTableCart("tok");
    await reloadTableCart("tok");
    expect(call.mock.calls.map(([query]) => (query as string).includes("reason"))).toEqual([true, false, false]);
    expect(cartFields()).toContain("takenOff { number itemId nameEn nameZh }");
  });

  it("asks a change again the same way: a cloud that refused the question made no change", async () => {
    const { addToTableCart, setTableCart } = await cartModule();
    setTableCart("tok", answer(1));
    call.mockRejectedValueOnce(new ApiError("error", 'Unknown field "reason" on type "TableCartTakenOff".'));
    call.mockResolvedValue({ addToTableCart: answer(2) });
    await addToTableCart("tok", { number: 81, options: [], addons: [] }, 1);
    expect(call).toHaveBeenCalledTimes(2);
    expect(call.mock.calls[1][0]).not.toContain("reason");
  });
});

describe("a dish that came off the table's cart before the send arrived (DAN-261)", () => {
  const sent = [{ number: 42, qty: 1, options: [], addons: [] }];
  const off = (number: number, reason?: string) => ({ number, nameEn: `Dish ${number}`, nameZh: "", reason });
  const read = (cartLines: ReturnType<typeof line>[], ...takenOff: ReturnType<typeof off>[]) => ({ ...answer(3), cart: { ...answer(3, cartLines).cart, takenOff } });

  it("is the one to say nothing went for, where it was sold out and has left the cart with nothing", async () => {
    const { setTableCart, soldOutUnder } = await cartModule();
    setTableCart("tok", read([], off(81, "SOLD_OUT"), off(42, "SOLD_OUT")));
    expect(soldOutUnder("tok", sent)).toEqual({ number: 42 });
    expect(soldOutUnder("another", sent)).toBeNull();
  });

  it("is none while the cart still has lines, where nothing sent was sold out, or where the cloud does not say why", async () => {
    const { clearTableCart, setTableCart, soldOutUnder } = await cartModule();
    expect(soldOutUnder("tok", sent)).toBeNull();
    for (const table of [read([line("l1", 81, 1)], off(42, "SOLD_OUT")), read([]), read([], off(81, "SOLD_OUT")), read([], off(42, "OFF_MENU")), read([], off(42))]) {
      clearTableCart();
      setTableCart("tok", table);
      expect(soldOutUnder("tok", sent)).toBeNull();
    }
  });
});

describe("a dish on the table's cart stays the dish that was chosen (DAN-211, text 81)", () => {
  const unknown = (field: string, type: string) => new ApiError("error", `Unknown field "${field}" on type "${type}".`);
  const withId = { ...line("l1", 81, 1), itemId: "rice" };

  it("asks for the id of each line and of each dish that came off, and keeps it", async () => {
    const { cartFields, readCart, basketOf } = await cartModule();
    expect(cartFields()).toContain("lines { id number itemId qty options addons by { number name } }");
    const read = readCart("tok", { you: ana, cart: { version: 1, lines: [withId, { ...line("l2", 42, 1), itemId: null }], takenOff: [{ number: 5, itemId: "gone", nameEn: "", nameZh: "", reason: "OFF_MENU" }] } });
    expect(read?.lines).toEqual([withId, line("l2", 42, 1)]);
    expect(read && basketOf(read).map((entry) => entry.itemId)).toEqual(["rice", undefined]);
    expect(read?.takenOff).toEqual([{ number: 5, itemId: "gone", nameEn: "", nameZh: "", reason: "off_menu" }]);
  });

  it("adds a dish by its id and its number", async () => {
    const { addToTableCart, setTableCart } = await cartModule();
    setTableCart("tok", answer(1));
    call.mockResolvedValue({ addToTableCart: answer(2) });
    await addToTableCart("tok", { number: 81, itemId: "rice", options: [], addons: [] }, 2);
    expect(call.mock.calls[0][1]).toMatchObject({ line: { number: 81, itemId: "rice", qty: 2 } });
  });

  it("asks a cloud from before the ids again without them, and keeps the reason", async () => {
    const { cartFields, reloadTableCart } = await cartModule();
    call.mockRejectedValueOnce(unknown("itemId", "TableCartLine"));
    call.mockResolvedValue({ table: answer(2) });
    await reloadTableCart("tok");
    await reloadTableCart("tok");
    expect(call.mock.calls.map(([query]) => (query as string).includes("itemId"))).toEqual([true, false, false]);
    expect(cartFields()).toContain("takenOff { number nameEn nameZh reason }");
  });

  it("goes without both for a cloud from before either, and without neither for any other error", async () => {
    const { cartFields, reloadTableCart } = await cartModule();
    call.mockRejectedValueOnce(new ApiError("error", "The shop could not do that."));
    await reloadTableCart("tok").catch(() => undefined);
    expect(cartFields()).toContain("itemId");
    call.mockRejectedValueOnce(unknown("itemId", "TableCartLine")).mockRejectedValueOnce(unknown("reason", "TableCartTakenOff"));
    call.mockResolvedValue({ table: answer(2) });
    await reloadTableCart("tok");
    expect(cartFields()).not.toMatch(/itemId|reason/);
  });

  it("says a dish sold out under the send only where it is the one that was sent", async () => {
    const { setTableCart, soldOutUnder } = await cartModule();
    setTableCart("tok", { you: ana, cart: { version: 3, lines: [], takenOff: [{ number: 81, itemId: "newer", nameEn: "Newer", nameZh: "", reason: "SOLD_OUT" }] } });
    const sent = (itemId: string) => [{ number: 81, itemId, qty: 1, options: [], addons: [] }];
    expect(soldOutUnder("tok", sent("rice"))).toBeNull();
    // With its id: the note about it was perhaps closed before, and is remembered by that.
    expect(soldOutUnder("tok", sent("newer"))).toEqual({ number: 81, itemId: "newer" });
  });
});

describe("+ and - on the bill, tapped faster than the shop answers (DAN-211, text 60)", () => {
  const sent = () => call.mock.calls.filter(([query]) => String(query).includes("setTableCartLine")).map(([, variables]) => (variables as { qty: number; version: number }).qty);
  const set = (version: number, qty: number, more: ReturnType<typeof line>[] = []) => ({ setTableCartLine: answer(version, [...(qty ? [line("l1", 81, qty)] : []), ...more]) });

  it("counts two taps before the first answer as two", async () => {
    const { setTableCart, tapTableCartLine } = await cartModule();
    setTableCart("tok", answer(1));
    call.mockResolvedValueOnce(set(2, 2)).mockResolvedValueOnce(set(3, 3));
    await Promise.all([tapTableCartLine("tok", "l1", 1, 1, 20), tapTableCartLine("tok", "l1", 1, 1, 20)]);
    expect(sent()).toEqual([2, 3]);
  });

  it("drops the taps still waiting when one is refused, says it under the dish, and counts from the shop's number again", async () => {
    const { lineProblemCopy, setTableCart, tapTableCartLine } = await cartModule();
    setTableCart("tok", answer(1));
    call.mockRejectedValueOnce(new ApiError("unreachable", "no")).mockResolvedValueOnce({ table: answer(1) });
    const first = tapTableCartLine("tok", "l1", 1, 1, 20);
    const second = tapTableCartLine("tok", "l1", 1, 1, 20);
    await expect(first).rejects.toMatchObject({ code: "unreachable" });
    await second;
    expect(sent()).toEqual([2]);
    expect(lineProblemCopy("unreachable")).toBe("lineNotChanged");
    expect(lineProblemCopy("cart_changed")).toBe("cartChangedRetry");
    call.mockResolvedValueOnce(set(2, 2));
    await tapTableCartLine("tok", "l1", 1, 1, 20);
    expect(sent()).toEqual([2, 2]);
  });

  it("says nothing of a change the shop took when only its answer was lost", async () => {
    const { heldLineProblems, setTableCart, tapTableCartLine } = await cartModule();
    setTableCart("tok", answer(1));
    call.mockRejectedValueOnce(new ApiError("unreachable", "no")).mockResolvedValueOnce({ table: answer(2, [line("l1", 81, 2)]) });
    await expect(tapTableCartLine("tok", "l1", 1, 1, 20)).rejects.toMatchObject({ code: "unreachable" });
    expect(heldLineProblems()).toEqual({ l1: "unreachable" });
    await vi.waitFor(() => expect(heldLineProblems()).toEqual({}));
  });

  it("does not undo a change somebody else made while a tap waited", async () => {
    const { setTableCart, tapTableCartLine } = await cartModule();
    setTableCart("tok", answer(1));
    let answerFirst!: (value: unknown) => void;
    call.mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)));
    const first = tapTableCartLine("tok", "l1", 1, 1, 20);
    const second = tapTableCartLine("tok", "l1", 1, 1, 20);
    await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    // A friend's change arrives on the live line before the first answer.
    setTableCart("tok", answer(3, [line("l1", 81, 7)]));
    answerFirst(set(2, 2));
    await first;
    await expect(second).rejects.toMatchObject({ code: "cart_changed" });
    expect(sent()).toEqual([2]);
  });

  it("counts on top of what this phone added meanwhile, and stops at the largest number and at none", async () => {
    const { addToTableCart, setTableCart, tapTableCartLine } = await cartModule();
    setTableCart("tok", answer(1));
    call.mockResolvedValueOnce({ addToTableCart: answer(2, [line("l1", 81, 2)]) }).mockResolvedValueOnce(set(3, 1));
    await Promise.all([addToTableCart("tok", { number: 81, options: [], addons: [] }, 1), tapTableCartLine("tok", "l1", -1, 1, 20)]);
    // The - was one fewer than the line had when its turn came.
    expect(sent()).toEqual([1]);
    call.mockClear();
    await tapTableCartLine("tok", "l1", 1, 20, 20);
    expect(call).not.toHaveBeenCalled();
    call.mockResolvedValueOnce(set(4, 0));
    await Promise.all([tapTableCartLine("tok", "l1", -1, 1, 20), tapTableCartLine("tok", "l1", -1, 1, 20), tapTableCartLine("tok", "l1", 1, 1, 20)]);
    expect(sent()).toEqual([0]);
  });
});

describe("the code and the charges of a table's bill are the table's (DAN-211, text 83)", () => {
  const extras = { promoCode: { code: "LUNCH10", by: ana }, addons: ["box"], addonsSet: [{ id: "service", ticked: false, by: ben }], promoTakenOff: null };
  const withExtras = (version: number, more: Record<string, unknown> = {}, cartLines = [line("l1", 81, 1)]) => ({ you: ana, cart: { ...answer(version, cartLines).cart, ...extras, ...more } });

  it("reads what the shop keeps on the cart, and nothing from a cloud that keeps none", async () => {
    const { cartFields, readCart } = await cartModule();
    expect(cartFields()).toContain("promoCode { code by { number name } } addons addonsSet { id ticked by { number name } } promoTakenOff { code reason }");
    expect(readCart("tok", withExtras(1))!.extras).toEqual({ code: { code: "LUNCH10", by: ana }, ticked: ["box"], set: [{ id: "service", ticked: false, by: ben }], promoOff: null });
    expect(readCart("tok", withExtras(2, { promoCode: null, promoTakenOff: { code: "LUNCH10", reason: "promo_ended" } }))!.extras).toMatchObject({ code: null, promoOff: { code: "LUNCH10", reason: "promo_ended" } });
    expect(readCart("tok", answer(1))!.extras).toBeUndefined();
  });

  it("asks a cloud that keeps none again without them, and keeps asking why a dish came off", async () => {
    const { cartFields, reloadTableCart } = await cartModule();
    call.mockRejectedValueOnce(new ApiError("error", 'Unknown field "promoCode" on type "TableCart".'));
    call.mockResolvedValue({ table: answer(2) });
    await reloadTableCart("tok");
    expect(call).toHaveBeenCalledTimes(2);
    expect(cartFields()).not.toContain("addonsSet");
    expect(cartFields()).toContain("reason");
  });

  it("sends only what was changed, at the version this phone saw", async () => {
    const { setTableCart, setTableCartExtras } = await cartModule();
    setTableCart("tok", withExtras(3));
    call.mockResolvedValue({ setTableCartExtras: withExtras(4) });
    await setTableCartExtras("tok", { promoCode: "" });
    expect(call.mock.calls[0][0]).toContain("setTableCartExtras(token: $token, version: $version, addons: $addons, promoCode: $promoCode)");
    expect(call.mock.calls[0][1]).toEqual({ token: "tok", version: 3, promoCode: "" });
  });

  it("reads the bill again when somebody else changed it first", async () => {
    const { setTableCart, setTableCartExtras } = await cartModule();
    setTableCart("tok", withExtras(3));
    call.mockRejectedValueOnce(new ApiError("cart_changed", "changed"));
    call.mockResolvedValue({ table: withExtras(5) });
    await expect(setTableCartExtras("tok", { addons: [] })).rejects.toMatchObject({ code: "cart_changed" });
    expect(call.mock.calls[1][0]).toContain("query Table");
  });

  it("counts another guest's code or tick as a change to the order, and not a code the shop took off", async () => {
    const { cartSays, othersDid, readCart, setTableCart } = await cartModule();
    const says = (more: Record<string, unknown>) => cartSays(readCart("tok", withExtras(1, more))!);
    expect(says({ promoCode: null })).not.toBe(says({}));
    expect(says({ addons: [] })).not.toBe(says({}));
    setTableCart("tok", withExtras(1));
    setTableCart("tok", withExtras(2, { addons: [] }));
    expect(othersDid("tok").changes).toBe(1);
    setTableCart("tok", withExtras(3, { addons: [], promoCode: null, promoTakenOff: { code: "LUNCH10", reason: "promo_ended" } }));
    expect(othersDid("tok").changes).toBe(1);
  });

  it("does not say a dish was taken off a cart that had none", async () => {
    const { othersDid, setTableCart } = await cartModule();
    setTableCart("tok", withExtras(1, {}, []));
    setTableCart("tok", withExtras(2, { promoCode: null }, []));
    expect(othersDid("tok").emptied).toBe(false);
  });
});

describe("an order of this sitting that the shop turned down or cancelled (DAN-276)", () => {
  const sent = { by: ben, number: 2, at: "2026-12-26T12:00:00Z" };
  const table = (cart: object) => ({ you: ana, cart: { version: 3, lines: [], sending: null, ...cart } });

  it("is read off the cart, and an answer without the list is an empty one", async () => {
    const { cartFields, readCart } = await cartModule();
    expect(cartFields()).toContain(" refused ");
    expect(readCart("tok", table({ refused: [1, 4] }))?.refused).toEqual([1, 4]);
    expect(readCart("tok", table({}))?.refused).toEqual([]);
    expect(readCart("tok", table({ refused: ["1", 0, -2, 1.5, null, 3] }))?.refused).toEqual([3]);
  });

  it("is said until this phone closes it, and a new number is said again", async () => {
    const { closeRefused, readCart, refusedRead, refusedToTell } = await cartModule();
    const one = readCart("tok", table({ refused: [1] }));
    expect(refusedToTell(one, refusedRead("tok"))).toEqual([1]);
    closeRefused("tok", [1]);
    expect(refusedToTell(one, refusedRead("tok"))).toEqual([]);
    expect(refusedToTell(readCart("tok", table({ refused: [1, 2] })), refusedRead("tok"))).toEqual([2]);
    closeRefused("tok", [2]);
    expect(refusedRead("tok")).toEqual([1, 2]);
    // Another sitting of this phone's numbers nothing as read.
    expect(refusedRead("other")).toEqual([]);
    expect(refusedToTell(null, [])).toEqual([]);
  });

  it("stays closed after the page is loaded again", async () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("window", { location: { host: "order.dan.partners", pathname: "/goldendragon" }, sessionStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) } });
    try {
      vi.resetModules();
      (await cartModule()).closeRefused("tok", [1]);
      vi.resetModules();
      expect((await cartModule()).refusedRead("tok")).toEqual([1]);
      kept.set([...kept.keys()][0]!, "rubbish");
      vi.resetModules();
      expect((await cartModule()).refusedRead("tok")).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });

  it("takes the place of the note that the order was sent", async () => {
    const { readCart, sentToSay } = await cartModule();
    expect(sentToSay(readCart("tok", table({ lastSent: sent, refused: [] }))!)).toEqual(sent);
    expect(sentToSay(readCart("tok", table({ lastSent: sent, refused: [2] }))!)).toBeNull();
    // Another order refused, sent before this one: this one was still sent. So was one that has no number yet.
    expect(sentToSay(readCart("tok", table({ lastSent: sent, refused: [1] }))!)).toEqual(sent);
    expect(sentToSay(readCart("tok", table({ lastSent: { ...sent, number: null }, refused: [1] }))!)).toEqual({ ...sent, number: null });
  });
});

describe("a dish added on weak Wi-Fi (DAN-279)", () => {
  const rice = { number: 81, itemId: "item-81", options: [], addons: [] };
  const lost = () => new ApiError("unreachable", "The shop could not be reached.");
  const table = (version: number, cartLines: ReturnType<typeof line>[]) => ({ table: answer(version, cartLines) });
  const added = (version: number, cartLines: ReturnType<typeof line>[]) => ({ addToTableCart: answer(version, cartLines) });
  // Of the same copy of the module as the cart's, which earlier tests may have loaded anew.
  const changed = async () => new (await import("./api-error")).ApiError("cart_changed", "The order changed.");
  const sends = () => call.mock.calls.filter(([query]) => String(query).includes("addToTableCart")).length;

  it("says every failure anew, also the same one again", async () => {
    const { sayCartProblem, dropCartProblem, cartProblem } = await cartModule();
    sayCartProblem("cart_full");
    const first = cartProblem()!.id;
    dropCartProblem(first);
    expect(cartProblem()).toBeNull();
    sayCartProblem("cart_full");
    expect(cartProblem()!.id).not.toBe(first);
  });

  it("is not called failed when the cart read since has it", async () => {
    const { addToTableCart, setTableCart } = await cartModule();
    setTableCart("tok", answer(1, []));
    call.mockRejectedValueOnce(lost()).mockResolvedValueOnce(table(2, [line("l1", 81, 1)]));
    await expect(addToTableCart("tok", rice, 1)).resolves.toBeUndefined();
    expect(sends()).toBe(1);
  });

  it("counts only this guest's own, as they were taken", async () => {
    const { addToTableCart, setTableCart } = await cartModule();
    setTableCart("tok", answer(1, []));
    call.mockRejectedValueOnce(lost()).mockResolvedValueOnce(table(2, [line("l1", 81, 1, ben)]));
    await expect(addToTableCart("tok", rice, 1)).rejects.toMatchObject({ code: "unreachable" });
  });

  it("is not sent a second time once the first has arrived late", async () => {
    const { addToTableCart, setTableCart } = await cartModule();
    setTableCart("tok", answer(1, []));
    call.mockRejectedValueOnce(lost()).mockResolvedValueOnce(table(1, []));
    await expect(addToTableCart("tok", rice, 1)).rejects.toBeInstanceOf(ApiError);
    call.mockResolvedValueOnce(table(2, [line("l1", 81, 1)]));
    await addToTableCart("tok", rice, 1);
    expect(sends()).toBe(1);
  });

  it("is sent again when the cart still has none of it, and not twice if the first lands in between", async () => {
    const { addToTableCart, setTableCart } = await cartModule();
    setTableCart("tok", answer(1, []));
    call.mockRejectedValueOnce(lost()).mockResolvedValueOnce(table(1, []));
    await expect(addToTableCart("tok", rice, 1)).rejects.toBeInstanceOf(ApiError);
    call
      .mockResolvedValueOnce(table(1, []))
      .mockRejectedValueOnce(await changed())
      .mockResolvedValueOnce(table(2, [line("l1", 81, 1)]));
    await addToTableCart("tok", rice, 1);
    expect(sends()).toBe(2);
  });

  it("is not sent when the cart cannot be read first", async () => {
    const { addToTableCart, setTableCart } = await cartModule();
    setTableCart("tok", answer(1, []));
    call.mockRejectedValueOnce(lost()).mockRejectedValueOnce(lost());
    await expect(addToTableCart("tok", rice, 1)).rejects.toBeInstanceOf(ApiError);
    call.mockRejectedValueOnce(lost());
    await expect(addToTableCart("tok", rice, 1)).rejects.toBeInstanceOf(ApiError);
    expect(sends()).toBe(1);
  });

  it("takes its note back when it turns up", async () => {
    const { addToTableCart, addKey, sayCartProblem, setTableCart, cartProblem } = await cartModule();
    setTableCart("tok", answer(1, []));
    call.mockRejectedValueOnce(lost()).mockResolvedValueOnce(table(1, []));
    await expect(addToTableCart("tok", rice, 1)).rejects.toBeInstanceOf(ApiError);
    sayCartProblem("unreachable", { key: addKey(rice), number: 81, nameEn: "Boiled rice", nameZh: "白飯" });
    setTableCart("tok", answer(2, [line("l1", 81, 1)]));
    expect(cartProblem()).toBeNull();
  });

  it("adds on top of a cart that moved on, as before", async () => {
    const { addToTableCart, setTableCart } = await cartModule();
    setTableCart("tok", answer(1, []));
    call
      .mockRejectedValueOnce(await changed())
      .mockResolvedValueOnce(table(2, []))
      .mockResolvedValueOnce(added(3, [line("l1", 81, 1)]));
    await addToTableCart("tok", rice, 1);
    expect(sends()).toBe(2);
  });
});
