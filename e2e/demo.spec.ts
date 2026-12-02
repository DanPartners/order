import { expect, test, type Page } from "@playwright/test";

/**
 * The demo shop, Takoyaki Party (DAN-100), from the menu to Ready, in a real
 * browser. It needs no shop server: point DAN_E2E_DEMO_URL at a copy of this
 * site serving the demo (for example `NEXT_PUBLIC_DAN_SHOP=demo npm run dev`,
 * then DAN_E2E_DEMO_URL=http://localhost:3001). Nothing may leave the site.
 */
const base = process.env.DAN_E2E_DEMO_URL;

test.describe("the demo shop", () => {
  test.skip(!base, "Set DAN_E2E_DEMO_URL to a copy of the site serving the demo.");

  async function fresh(page: Page) {
    await page.goto(base!);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await expect(page.getByTestId("shop-hero")).toContainText("Takoyaki Party");
  }

  test("orders, pays with the demo card, and follows the order to Ready", async ({ page }) => {
    const outside: string[] = [];
    page.on("request", (request) => {
      if (new URL(request.url()).origin !== new URL(base!).origin) outside.push(request.url());
    });
    await fresh(page);
    await expect(page.getByTestId("demo-ribbon")).toBeVisible();
    await expect(page.getByTestId("allergens-1")).toContainText("Gluten");

    // 8 pieces of the classic, two of them: £8.50 each.
    await page.getByTestId("choose-1").click();
    const sheet = page.getByTestId("dish-chooser");
    await sheet.getByTestId("choice-eight").check();
    await expect(sheet.getByTestId("chooser-price")).toHaveText("£8.50");
    await sheet.getByRole("button", { name: "Add", exact: true }).click();
    await expect(sheet.getByTestId("chooser-qty")).toHaveText("2");
    await sheet.getByTestId("chooser-add").click();
    await expect(sheet).toBeHidden();
    await expect(page.getByTestId("in-order-1")).toHaveText("2 in your order");

    await page.getByTestId("basket-bar").click();
    await expect(page.getByTestId("checkout-total")).toHaveText("£17.00");
    await page.getByTestId("checkout-next").click();
    await page.getByTestId("allergen-confirm").check();
    await page.getByTestId("checkout-next").click();
    await page.getByLabel("Name").fill("Mei");
    await page.getByLabel("Phone number").fill("07700 900123");
    await page.getByTestId("checkout-next").click();
    await page.getByTestId("pay-card").check();
    await page.getByTestId("send-order").click();

    // The demo's card step: no card fields, and Stripe is never loaded.
    const status = page.getByTestId("order-status");
    await expect(status).toHaveAttribute("data-status", "awaiting_payment");
    await expect(page.getByTestId("card-payment").locator("input")).toHaveCount(0);
    await page.getByTestId("pay-button").click();
    await expect(page.getByTestId("order-placed")).toHaveAttribute("data-kind", "paid");
    await expect(page.getByTestId("order-number")).toHaveText("#1");

    // Being prepared, with an estimate, then on to Ready.
    await expect(status).toHaveAttribute("data-status", "preparing", { timeout: 10_000 });
    await expect(page.getByTestId("order-wait")).toContainText("min");
    await page.getByTestId("demo-skip").click();
    await expect(status).toHaveAttribute("data-status", "ready");
    await expect(page.getByTestId("order-ready")).toContainText("#1");
    await expect(page).toHaveTitle(/Ready · #1/);

    // The menu finds the order again.
    await page.getByRole("link", { name: /Takoyaki Party/ }).click();
    await expect(page.getByTestId("your-order")).toHaveAttribute("data-status", "ready");
    expect(outside).toEqual([]);
  });

  test("pays at the shop: numbered at once, and starts again from the ribbon", async ({ page }) => {
    await fresh(page);
    await page.getByTestId("choose-3").click();
    await page.getByTestId("chooser-add").click();
    await page.getByTestId("basket-bar").click();
    await page.getByTestId("checkout-next").click();
    await page.getByTestId("allergen-confirm").check();
    await page.getByTestId("checkout-next").click();
    await page.getByLabel("Name").fill("Sam");
    await page.getByLabel("Phone number").fill("07700 900456");
    await page.getByTestId("checkout-next").click();
    await page.getByTestId("pay-at_shop").check();
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("order-placed")).toHaveAttribute("data-kind", "sent");
    await expect(page.getByTestId("order-number")).toHaveText("#1");
    await expect(page.getByTestId("order-payment")).toContainText("Pay at the shop");

    await page.getByTestId("demo-start-again").click();
    await expect(page.getByTestId("shop-hero")).toBeVisible();
    await expect(page.getByTestId("your-order")).toHaveCount(0);
  });
});
