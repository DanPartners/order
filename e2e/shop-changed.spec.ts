import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { toPay } from "./checkout";
import { cloud, cloudShopOn, cloudShopSkip, itemId, makeCloudShop, owner, serving, standInStripe, stripeThere, type CloudShop } from "./cloud-shop";

/*
 * What the owner changes while a page is open is read again before anything is said of it (DAN-277), against the real
 * cloud: a price, a way to pay, the shop closing and opening.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.use({ viewport: { width: 390, height: 844 } });

const NEW_TOTAL = { en: "The total is now £9.90. If that is right, press Place order.", zh: "總額現在是 £9.90。如無問題，請按「落單」。" };
const PAY_CHANGED = { en: "The shop has changed how you can pay. Choose again.", zh: "店舖更改了付款方式，請重新選擇。" };

const SAVE = "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }";
const save = (request: APIRequestContext, shop: CloudShop, s: unknown) => owner(request, shop.token, SAVE, { s });
const counterOff = { ...serving("collection"), payments: { ...serving("collection").payments, collection: { inPerson: false, card: true, bankTransfer: false } } };

async function open(page: Page, shop: CloudShop, language: "en" | "zh") {
  const caller = `10.123.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  await page.route(`${cloud}/graphql**`, (route) => route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } }));
  await standInStripe(page);
  await page.goto(`/${shop.address}`);
  await expect(page.getByTestId("dish-81")).toBeVisible();
  if (language === "zh") await page.getByRole("button", { name: "中文", exact: true }).first().click();
}
/** The rice on the bill, up to the last step, paying at the counter with a name and a phone. */
async function toCounter(page: Page) {
  await page.getByTestId("add-81").click();
  await page.getByTestId("basket-bar").click();
  await toPay(page, { payWith: "at_shop" });
  await page.locator('input[autocomplete="name"]').fill("Sam");
  await page.locator('input[autocomplete="tel"]').fill(`07700 9${String(Math.floor(Math.random() * 100_000)).padStart(5, "0")}`);
}
const orders = async (request: APIRequestContext, shop: CloudShop) => (await owner<{ orders: { totalPence: number }[] }>(request, shop.token, "{ orders { totalPence } }")).orders.map((order) => order.totalPence);
const step = (page: Page) => page.getByTestId("checkout-step");

for (const language of ["en", "zh"] as const) {
  test(`a price that moved is asked about before an order to pay at the counter is placed (${language})`, async ({ page, request }) => {
    const shop = await makeCloudShop(request, "dearer");
    await open(page, shop, language);
    await toCounter(page);
    await owner(request, shop.token, "mutation($id: ID!, $p: ItemPatch!) { updateItem(id: $id, patch: $p) { id } }", { id: await itemId(request, shop, 81), p: { pricePence: 990 } });
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("bill")).toContainText(NEW_TOTAL[language]);
    expect(await orders(request, shop)).toEqual([]);
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });
    expect(await orders(request, shop)).toEqual([990]);
  });

  test(`a way to pay switched off at the last step leads back to the ways there are now (${language})`, async ({ page, request }) => {
    const shop = await makeCloudShop(request, "nocounter");
    await open(page, shop, language);
    await toCounter(page);
    await save(request, shop, counterOff);
    await page.getByTestId("send-order").click();
    await expect(step(page)).toHaveAttribute("data-step", "check", { timeout: 10_000 });
    await expect(page.getByTestId("pay-changed")).toHaveText(PAY_CHANGED[language]);
    await expect(page.getByTestId("pay-at_shop")).toHaveCount(0);
    await expect(page.getByTestId("pay-card")).toBeVisible();
  });
}

test("a closed shop is looked at again by hand", async ({ page, request }) => {
  const shop = await makeCloudShop(request, "shut");
  // A shop opens only with a phone number.
  await owner(request, shop.token, "mutation($p: ShopPatch!) { updateShop(patch: $p) { phone } }", { p: { phone: "020 7946 0000" } });
  const openIs = (to: boolean) => owner(request, shop.token, "mutation($o: Boolean!) { setOpen(open: $o) { open } }", { o: to });
  await openIs(false);
  await open(page, shop, "en");
  await expect(page.getByTestId("add-81")).toHaveCount(0);
  await openIs(true);
  await page.getByTestId("look-again").click();
  await expect(page.getByTestId("add-81")).toBeVisible();
  await expect(page.getByTestId("not-ordering")).toHaveCount(0);

});

test("coming back to the page reads the shop, and leaves a typed card where it was", async ({ page, request }) => {
  const shop = await makeCloudShop(request, "typed");
  await open(page, shop, "en");
  await page.getByTestId("add-81").click();
  await page.getByTestId("basket-bar").click();
  await toPay(page);
  await stripeThere(page);
  const card = page.getByLabel("Stand-in card number");
  await card.fill("4242424242424242");
  await page.waitForTimeout(1100);
  const read = page.waitForResponse((response) => (response.request().postData() ?? "").includes("query Shop"));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await read;
  await page.waitForTimeout(500);
  await expect(step(page)).toHaveAttribute("data-step", "pay");
  await expect(card).toHaveValue("4242424242424242");
});
