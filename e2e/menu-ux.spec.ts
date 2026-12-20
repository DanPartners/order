import { expect, test, type Page } from "@playwright/test";
import { cloud } from "./cloud-shop";

const menuUxOn = Boolean(cloud || process.env.DAN_E2E_DEMO);
const menuUxSkip = "Set DAN_E2E_CLOUD to a local Dan cloud, or DAN_E2E_DEMO=1 when the demo shops can be opened.";

/**
 * Mobile ordering UX on a demo shop: search on a collection menu, the shop
 * bar hiding on a scroll down, the peeking bill leaving the last cards
 * reachable, and a plain item's − qty + on its card where the demo has one.
 *
 * Runs against a local Dan cloud with its demo shops, like demo.spec.ts, or
 * against the demo shops when DAN_E2E_DEMO=1. These tests add to the basket
 * and do not send an order.
 */
test.describe("menu UX on a phone", () => {
  test.skip(!menuUxOn, menuUxSkip);

  async function openDemo(page: Page) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/demo");
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await expect(page.getByTestId("shop-hero")).toContainText("Takoyaki Party");
  }

  test("collection menus can be searched, and the shop bar hides on a scroll down", async ({ page }) => {
    await openDemo(page);
    await expect(page.getByTestId("menu-search-open")).toBeVisible();
    await page.getByTestId("menu-search-open").click();
    await page.getByTestId("menu-search").fill("Osaka");
    await expect(page.getByTestId("dish-1")).toBeVisible();
    await expect(page.getByTestId("dish-2")).toHaveCount(0);
    await page.getByTestId("menu-search-close").click();
    await expect(page.getByTestId("dish-2")).toBeVisible();

    const bar = page.getByTestId("site-bar");
    await expect(bar).not.toHaveAttribute("data-hidden");
    await page.evaluate(() => window.scrollTo(0, 480));
    await expect(bar).toHaveAttribute("data-hidden", "true");
    await expect.poll(async () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--site-bar").trim())).toBe("0px");
    await page.evaluate(() => window.scrollTo(0, 80));
    await expect(bar).not.toHaveAttribute("data-hidden");
  });

  test("the peeking bill leaves the last card's price and add control reachable", async ({ page }) => {
    await openDemo(page);
    await page.getByTestId("choose-1").click();
    await page.getByTestId("chooser-add").click();
    await expect(page.getByTestId("bill")).toHaveAttribute("data-bill-state", "peek");
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const last = page.locator("[data-testid^=dish-]").last();
    await expect(last).toBeVisible();
    const price = last.locator("span.font-display").last();
    const add = last.getByRole("button", { name: /^(Add|Choose):/ });
    const bill = page.getByTestId("bill");
    const billBox = await bill.boundingBox();
    const priceBox = await price.boundingBox();
    const addBox = await add.boundingBox();
    expect(billBox && priceBox && addBox).toBeTruthy();
    expect(priceBox!.y + priceBox!.height).toBeLessThanOrEqual(billBox!.y + 1);
    expect(addBox!.y + addBox!.height).toBeLessThanOrEqual(billBox!.y + 1);
  });
});

test.describe("a plain item's quantity on its card", () => {
  test.skip(!menuUxOn, menuUxSkip);

  test("Mill Lane Café: a plain item shows − qty + on the card", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/mill-lane");
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await expect(page.getByTestId("shop-hero")).toBeVisible();
    const add = page.getByRole("button", { name: /^Add: / }).first();
    test.skip((await add.count()) === 0, "This demo has no plain item to add in one tap.");
    const name = (await add.getAttribute("aria-label")) ?? "";
    const number = name.match(/^Add: (\d+)/)?.[1];
    expect(number).toBeTruthy();
    await add.click();
    await expect(page.getByTestId(`stepper-${number}`)).toBeVisible();
    await expect(page.getByTestId(`qty-${number}`)).toHaveText("1");
    await page.getByTestId(`more-${number}`).click();
    await expect(page.getByTestId(`qty-${number}`)).toHaveText("2");
    await page.getByTestId(`less-${number}`).click();
    await expect(page.getByTestId(`qty-${number}`)).toHaveText("1");
    await page.getByTestId(`less-${number}`).click();
    await expect(page.getByTestId(`stepper-${number}`)).toHaveCount(0);
  });
});

test.describe("sold-out items stay on the menu", () => {
  test.skip(!menuUxOn, menuUxSkip);

  test("Elm & Co: a sold-out dish stays visible and cannot be added", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/elm-and-co");
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await expect(page.getByTestId("shop-hero")).toBeVisible();
    const sold = page.getByTestId("dish-12");
    test.skip((await sold.count()) === 0, "Lemon posset is not on this menu now.");
    await expect(sold).toBeVisible();
    await expect(sold).toContainText("Sold out");
    await expect(sold.getByRole("button", { name: /^Add/ })).toHaveCount(0);
  });
});
