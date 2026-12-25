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

/**
 * The mouse goes down on the bill's button and stays down; `page.mouse.up()` ends the press. The button is still first, so
 * that the press lands on it: beside the menu the bill grows as it gets a dish (DAN-211, text 44).
 */
export async function pressDown(page: Page, testId: "checkout-next" | "send-order") {
  const button = page.getByTestId(testId);
  await expect(button).toBeEnabled();
  let at = (await button.boundingBox())!;
  await expect
    .poll(async () => {
      const before = at.y;
      await page.waitForTimeout(150);
      at = (await button.boundingBox())!;
      return Math.abs(at.y - before);
    })
    .toBeLessThan(0.5);
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  return at;
}

/** Every line the bill's head shows from now on under the shop's name, in order: under the stamp each is there for only a second. */
export async function readHead(page: Page): Promise<() => Promise<string[]>> {
  // What was just added stands in its place for a moment first.
  await expect
    .poll(() => page.getByTestId("bill-about").evaluateAll((lines) => lines.some((line) => line.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))))
    .toBe(true);
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { headSeen: string[] }).headSeen = seen;
    const look = () => {
      const said = [...document.querySelectorAll<HTMLElement>("[data-testid=bill-about]")].find((line) => line.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))?.textContent ?? "";
      if (said && said !== seen.at(-1)) seen.push(said);
    };
    look();
    new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  });
  return () => page.evaluate(() => (window as unknown as { headSeen: string[] }).headSeen);
}
