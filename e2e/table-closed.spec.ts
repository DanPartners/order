import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { toPay } from "./checkout";
import { cloud, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";

/**
 * A table closed while guests still use it (DAN-274): an order's own page
 * stays. Each test has a shop of its own in a local Dan cloud, so that the
 * cloud does not close it for being unwatched before the test is done.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.setTimeout(150_000);

/** A shop that takes orders from its table 1 and for collection, with the path on the table's card. */
async function shopWithTable(request: APIRequestContext) {
  const shop = await makeCloudShop(request, "closed");
  await owner(request, shop.token, "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", { s: { ...serving("table"), collection: true } });
  const tableId = `tc${Date.now()}`;
  await owner(request, shop.token, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { __typename } }", { p: { areas: [], tables: [{ id: tableId, name: "1", areaId: null }] } });
  const { tableCodes } = await owner<{ tableCodes: { tableId: string; code: string }[] }>(request, shop.token, "{ tableCodes { tableId code } }");
  const card = `/${shop.address}/t/${tableCodes.find((entry) => entry.tableId === tableId)!.code}`;
  return { shop, tableId, card };
}

const closeTable = (request: APIRequestContext, shop: CloudShop, tableId: string) => owner(request, shop.token, "mutation($t: String!) { closeTable(tableId: $t) }", { t: tableId });

/** A phone with a caller address of its own, on a phone's screen. */
async function aPhone(page: Page) {
  const caller = `10.113.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  await page.route(`${cloud}/graphql**`, (route) => route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } }));
  await standInStripe(page);
  await page.setViewportSize({ width: 390, height: 844 });
}

/** Scans the table's card. */
async function sitDown(page: Page, card: string) {
  await page.goto(card);
  await expect(page.getByTestId("ordering-for")).toBeVisible({ timeout: 15_000 });
}

const notice = (page: Page) => page.getByTestId("table-notice");
const plus = (page: Page) => page.getByTestId("add-81");
const openBill = async (page: Page) => {
  await page.getByTestId("basket-bar").click();
  await expect(page.getByTestId("checkout-step")).toBeVisible();
};

for (const how of ["the table", "the shop"] as const) {
  test(`an order's own page stays open when ${how} closes (DAN-274)`, async ({ page, request }) => {
    const { shop, tableId, card } = await shopWithTable(request);
    await aPhone(page);
    await sitDown(page, card);
    await plus(page).click();
    await openBill(page);
    await toPay(page, { payWith: "at_shop" });
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 15_000 });
    const at = page.url();

    if (how === "the table") await closeTable(request, shop, tableId);
    else await owner(request, shop.token, "mutation { setOpen(open: false) { __typename } }");
    await expect(notice(page)).toHaveAttribute("data-notice", "closed", { timeout: 15_000 });
    // Long enough for the page to have been replaced, were it to be.
    await page.waitForTimeout(1500);
    expect(page.url()).toBe(at);
    await expect(page.getByTestId("order-status")).toBeVisible();
    await expect(page.getByTestId("pay-at-counter")).toBeVisible();
  });
}
