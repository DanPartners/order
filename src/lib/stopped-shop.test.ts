import { describe, expect, it } from "vitest";
import { copyFor, errorKey } from "./i18n";
import { offerFor, takesSquare, takesStripe } from "./ordering";
import { stoppedShop } from "./stopped-shop";

describe("a shop Dan has stopped (DAN-211, text 64)", () => {
  const shop = stoppedShop({ name: "Golden Dragon", nameZh: "金龍", phone: "020 7946 0018", address: "1 High Street", city: "Watford" });

  it("takes no order and no payment, and emails no bill", () => {
    expect(offerFor(shop.ordering, null)).toMatchObject({ open: false, ways: [] });
    expect(takesStripe(shop)).toBe(false);
    expect(takesSquare(shop)).toBe(false);
    expect(shop.emailBills).toBe(false);
  });

  it("says so of an order, and whom to ask, in the brief's words", () => {
    expect(copyFor("en", false).shopStopped).toBe("This shop has stopped taking orders on Dan. For this order or a refund, call the shop.");
    expect(copyFor("zh-Hant", false).shopStopped).toBe("這間店舖已停止在 Dan 接單。查詢這張訂單或退款，請致電店舖。");
    expect(copyFor("en", true).shopStopped).toBe("This shop has stopped taking orders on Dan. Ask the shop for help with this order.");
    expect(copyFor("zh-Hant", true).shopStopped).toBe("這間店舖已停止在 Dan 接單。請向店舖查詢這張訂單。");
  });

  it("says nothing was charged of an order that was not taken, and asks nobody to call and order", () => {
    for (const noPhone of [false, true]) {
      expect(copyFor("en", noPhone)[errorKey("shop_stopped")]).toBe("This shop has stopped taking orders on Dan. Nothing was charged.");
      expect(copyFor("zh-Hant", noPhone)[errorKey("shop_stopped")]).toBe("這間店舖已停止在 Dan 接單。沒有收費。");
    }
  });
});
