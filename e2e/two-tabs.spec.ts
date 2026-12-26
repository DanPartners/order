import { expect, test, type Page } from "@playwright/test";
import { toPay } from "./checkout";
import { cloudShopOn, cloudShopSkip, makeCloudShop, standInStripe, type CloudShop } from "./cloud-shop";

/*
 * Two tabs of a shop keep one bill (DAN-279), against the real cloud: what one adds is on the other's, an order sent in
 * one is not waiting to be sent in the other, and each tab keeps its own language.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.use({ viewport: { width: 390, height: 844 } });

let shop: CloudShop;
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "tabs");
  await request.dispose();
});

async function open(page: Page) {
  await standInStripe(page);
  await page.goto(`/${shop.address}`);
  await expect(page.getByTestId("dish-81")).toBeVisible();
}
const dish = (page: Page, number: number) => page.getByTestId(`add-${number}`).or(page.getByTestId(`more-${number}`));

test("an order sent in one tab is gone from the other's checkout, which shows Your order; each keeps its language", async ({ page, context }) => {
  await open(page);
  await dish(page, 81).click();
  const other = await context.newPage();
  await open(other);
  await expect(other.getByTestId("qty-81")).toHaveText("1");
  await other.getByRole("button", { name: "中文", exact: true }).first().click();
  await dish(page, 81).click();
  await expect(other.getByTestId("qty-81")).toHaveText("2");
  await expect(page.getByRole("button", { name: /^Add: 81 / }).first()).toBeVisible();

  // The other tab is on the last step when this one sends.
  await other.getByTestId("basket-bar").click();
  await toPay(other, { payWith: "at_shop" });
  await expect(other.getByTestId("send-order")).toBeVisible();
  await page.getByTestId("basket-bar").click();
  await toPay(page, { payWith: "at_shop" });
  await page.getByLabel("Name").fill("Sam");
  await page.getByLabel("Phone number").fill("07700 900123");
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });

  // The other's bill goes down by itself: nothing there to send or pay, and the menu leads to the order.
  await expect(other.getByTestId("bill")).toHaveAttribute("data-bill-state", "away");
  await expect(other.getByTestId("send-order")).toBeHidden();
  await expect(other.getByTestId("your-order")).toHaveCount(1);
  await expect(other.getByTestId("qty-81")).toHaveCount(0);
  await other.screenshot({ path: "test-results/two-tabs-empty.png", animations: "disabled" });
});
