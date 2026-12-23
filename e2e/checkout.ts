import { expect, type Page } from "@playwright/test";

type PayWay = "card" | "at_shop" | "bank_transfer";

/** The way to pay the order goes with: the one chosen, or the only one the shop takes. By card, it may be Stripe's own form (DAN-242). */
export const payingWith = (page: Page, way: PayWay) =>
  page.locator(`[data-testid="pay-${way}"]:checked, [data-testid="paying-by"][data-pay="${way}"]${way === "card" ? ', [data-testid="stripe-methods"][data-chosen]' : ""}`);

/**
 * From the order to paying for it, the checkout's two pages (DAN-218): the
 * allergens ticked where the order has them to confirm, "Go to payment", the
 * way to pay chosen where there is a choice, and the name and phone typed
 * where this order asks for them (DAN-165).
 */
export async function toPay(page: Page, { payWith, name = "", phone = "" }: { payWith?: PayWay; name?: string; phone?: string } = {}) {
  const tick = page.getByTestId("allergen-confirm");
  if (await tick.count()) await tick.check();
  await page.getByTestId("checkout-next").click();
  await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "pay");
  if (payWith) {
    const choice = page.getByTestId(`pay-${payWith}`);
    if (await choice.count()) await choice.check();
    await expect(payingWith(page, payWith)).toHaveCount(1);
  }
  if (name && (await page.getByTestId("checkout-details").count())) {
    await page.getByLabel("Name").fill(name);
    await page.getByLabel("Phone number").fill(phone);
  }
}
