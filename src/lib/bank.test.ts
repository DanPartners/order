import { describe, expect, it } from "vitest";
import { bankChanged, bankCopyText, copyToClipboard } from "./bank";
import { copyFor } from "./i18n";

const details = { accountName: "Golden Dragon Ltd", sortCode: "12-34-56", accountNumber: "12345678", reference: "GD-0042", amountPence: 775 };

describe("what each row of the bank transfer card copies (DAN-163)", () => {
  it("the sort code as six digits, with no dashes, for a banking app's field", () => {
    expect(bankCopyText("sortCode", details)).toBe("123456");
    expect(bankCopyText("sortCode", { ...details, sortCode: "123456" })).toBe("123456");
  });

  it("the amount as pounds and pence, with no £", () => {
    expect(bankCopyText("amount", details)).toBe("7.75");
    expect(bankCopyText("amount", { ...details, amountPence: 1000 })).toBe("10.00");
    expect(bankCopyText("amount", { ...details, amountPence: 123456 })).toBe("1234.56");
  });

  it("everything else exactly as shown", () => {
    expect(bankCopyText("name", details)).toBe("Golden Dragon Ltd");
    expect(bankCopyText("account", details)).toBe("12345678");
    expect(bankCopyText("reference", details)).toBe("GD-0042");
  });
});

describe("copying (DAN-163)", () => {
  it("says it copied when the browser takes the text", async () => {
    const taken: string[] = [];
    expect(await copyToClipboard("123456", { writeText: async (text: string) => void taken.push(text) })).toBe(true);
    expect(taken).toEqual(["123456"]);
  });

  it("says it did not when the browser refuses or has no clipboard, so the page selects the value", async () => {
    expect(await copyToClipboard("123456", { writeText: () => Promise.reject(new Error("denied")) })).toBe(false);
    expect(await copyToClipboard("123456", undefined)).toBe(false);
  });
});

describe("bank details the shop has changed (DAN-211, text 46)", () => {
  const order = (changedAt: string | null | undefined) => ({ createdAt: "2026-12-26T10:00:00.000Z", bankTransfer: { changedAt } });

  it("is said of an order sent before the change, and of no other", () => {
    expect(bankChanged(order("2026-12-26T10:00:00.001Z"))).toBe(true);
    expect(bankChanged(order("2026-12-26T10:00:00.000Z"))).toBe(false);
    expect(bankChanged(order("2026-12-25T10:00:00.000Z"))).toBe(false);
    expect(bankChanged(order(null))).toBe(false);
    expect(bankChanged(order(undefined))).toBe(false);
    expect(bankChanged({ createdAt: "2026-12-26T10:00:00.000Z", bankTransfer: null })).toBe(false);
  });

  it("says not to pay again, and to call only a shop with a number", () => {
    expect(copyFor("en", false).bankChanged).toBe("The shop has changed its bank details. Use the ones below. If you have already paid, do not pay again: call the shop.");
    expect(copyFor("zh-Hant", false).bankChanged).toBe("店舖已更改銀行資料，請使用以下資料。如你已付款，請勿再次付款，並請致電店舖。");
    expect(copyFor("en", true).bankChanged).toBe("The shop has changed its bank details. Use the ones below. If you have already paid, do not pay again: ask at the shop.");
    expect(copyFor("zh-Hant", true).bankChanged).toBe("店舖已更改銀行資料，請使用以下資料。如你已付款，請勿再次付款，並到店舖查詢。");
  });
});
