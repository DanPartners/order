import { describe, expect, it } from "vitest";
import { bankCopyText, copyToClipboard } from "./bank";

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
