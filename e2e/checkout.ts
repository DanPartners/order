import { expect, type Page } from "@playwright/test";

type PayWay = "card" | "at_shop" | "bank_transfer";

/** The last step, for this way to pay. */
export const payingWith = (page: Page, way: PayWay) => page.locator(`[data-testid="checkout-step"][data-step="pay"][data-pay="${way}"]`);

/** The checkout's second step (DAN-218), with the allergens ticked where the order has them to confirm: the note and the ways to pay are under it. */
export async function toCheck(page: Page) {
  const shown = page.getByTestId("checkout-step");
  if ((await shown.getAttribute("data-step")) === "order") await page.getByTestId("checkout-next").click();
  await expect(shown).toHaveAttribute("data-step", "check");
  const tick = page.getByTestId("allergen-confirm");
  if (await tick.count()) await tick.check();
}

/**
 * From the order to paying for it, the checkout's three steps (DAN-218): the
 * allergens ticked, the way to pay tapped (card, unless another is asked
 * for), and the name and phone typed where this order asks for them
 * (DAN-165). An order with nothing to pay goes on by the bill's button.
 */
export async function toPay(page: Page, { payWith = "card", name = "", phone = "" }: { payWith?: PayWay; name?: string; phone?: string } = {}) {
  await toCheck(page);
  if (await page.getByTestId("checkout-method").count()) {
    await page.getByTestId(`pay-${payWith}`).click();
    await expect(payingWith(page, payWith)).toHaveCount(1);
  } else {
    await page.getByTestId("checkout-next").click();
    await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "pay");
  }
  if (name && (await page.getByTestId("checkout-details").count())) {
    await page.getByLabel("Name").fill(name);
    await page.getByLabel("Phone number").fill(phone);
  }
}
