import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api-error";
import { lines } from "./basket";
import { COPY, errorKey } from "./i18n";
import type { MenuItem } from "./types";

const call = vi.fn();
vi.mock("./api", () => ({ call: (...args: unknown[]) => call(...args) }));

const cartModule = () => import("./table-cart");

const ana = { number: 1, name: "Ana" };
const ben = { number: 2, name: "" };
const line = (id: string, number: number, qty: number, by = ana) => ({ id, number, qty, options: [], addons: [], by });
const answer = (version: number, cartLines = [line("l1", 81, 1)], you = ana) => ({ you, cart: { version, lines: cartLines, sending: null, lastSent: null } });

const item = (number: number): MenuItem =>
  ({ id: `item-${number}`, number, categoryId: "rice", nameEn: `Dish ${number}`, nameZh: null, pricePence: 390, allergens: [], includes: [], soldOut: false, photo: null }) as unknown as MenuItem;

beforeEach(async () => {
  call.mockReset();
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

  it("says who is paying, and going back, in English and Chinese", () => {
    expect(COPY.en.cartPayingBy.replace("{name}", "Ana")).toBe("Ana is paying for the table's order.");
    expect(COPY["zh-Hant"].cartPayingBy.replace("{name}", "Ana")).toBe("Ana 正在為這張枱付款。");
    expect(COPY.en.backToBill).toBe("Back to the bill");
    expect(COPY["zh-Hant"].backToBill).toBe("返回帳單");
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
