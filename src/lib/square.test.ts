import { describe, expect, it, vi } from "vitest";
import { GET } from "../app/.well-known/apple-developer-merchantid-domain-association/route";
import { afterRefusal, poundsText, verificationFor } from "./square";

describe("paying by card on Square (DAN-243)", () => {
  it("tells the customer's bank who pays and how much", () => {
    expect(verificationFor({ totalPence: 1250, customerName: " Alex  Mei Wong ", phone: "07700 900123" })).toEqual({
      amount: "12.50",
      currencyCode: "GBP",
      intent: "CHARGE",
      customerInitiated: true,
      sellerKeyedIn: false,
      billingContact: { givenName: "Alex", familyName: "Mei Wong", phone: "07700 900123", countryCode: "GB" },
    });
    // An order sent from a table may have no name and no phone.
    expect(verificationFor({ totalPence: 5, customerName: "", phone: "" }).billingContact).toEqual({ countryCode: "GB" });
    expect(poundsText(5)).toBe("0.05");
  });

  it("lets a customer pay again only when they were not charged", () => {
    expect(afterRefusal("card_declined")).toBe("again");
    expect(afterRefusal("payment_failed")).toBe("again");
    expect(afterRefusal("card_unavailable")).toBe("off");
    // The answer never came, or a payment is still going through.
    for (const code of ["payment_unconfirmed", "payment_in_progress", "unreachable", "error"]) expect(afterRefusal(code)).toBe("wait");
  });
});

describe("the file Apple reads before Apple Pay shows (DAN-243)", () => {
  it("is Square's own, passed on", async () => {
    const asked = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("7B2270737..."));
    const file = await GET();
    expect(asked.mock.calls[0][0]).toMatch(/^https:\/\/app\.squareup\.com\/digital-wallets\/apple-pay\//);
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toMatch(/^text\/plain/);
    expect(await file.text()).toBe("7B2270737...");
  });

  it("is never an empty or a wrong file when Square cannot be reached", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("offline"));
    const file = await GET();
    expect(file.status).toBe(502);
    expect(file.headers.get("cache-control")).toBe("no-store");
  });
});
