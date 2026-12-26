import { expect, test, type Page, type Route } from "@playwright/test";
import { toPay } from "./checkout";
import { cloud, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";

/**
 * A guest's seat at a table (DAN-211, texts 60 and 52): a second round from the order's page, + and - that count, a
 * phone that keeps its seat, a card scanned while the guest cannot be seated, and a party moved to another table.
 * Against the real cloud; only the phone's own line is made slow or cut.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.describe.configure({ timeout: 150_000 });

const SAVE = "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }";

let shop: CloudShop;
/** The card of each table, the first for table 1. */
let cards: string[];
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "seat");
  await owner(request, shop.token, SAVE, { s: { ...serving("table"), collection: true } });
  const tables = [1, 2, 3, 4, 5, 6].map((n) => ({ id: `tseat${Date.now()}${n}`, name: String(n), areaId: null }));
  await owner(request, shop.token, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id } } }", { p: { areas: [], tables } });
  const { tableCodes } = await owner<{ tableCodes: { tableId: string; code: string }[] }>(request, shop.token, "{ tableCodes { tableId code } }");
  cards = tables.map((table) => tableCodes.find((entry) => entry.tableId === table.id)!.code);
  // A shop with no phone number cannot be closed and opened again.
  await owner(request, shop.token, 'mutation { updateShop(patch: { phone: "020 7946 0000" }) { __typename } }');
  await request.dispose();
});

/** A phone on an address of its own, at the size of the smallest one, counting how often it joins a table. */
async function phone(page: Page) {
  const caller = `10.121.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  const net = { joins: 0, cut: null as string | null, slow: null as string | null };
  await page.context().route(`${cloud}/graphql**`, async (route: Route) => {
    const asked = route.request().postData() ?? "";
    if (net.cut && asked.includes(net.cut)) return route.abort("connectionreset");
    if (asked.includes("joinTable(")) net.joins += 1;
    if (net.slow && asked.includes(net.slow)) await new Promise((done) => setTimeout(done, 1500));
    return route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } });
  });
  await standInStripe(page);
  await page.setViewportSize({ width: 320, height: 568 });
  return net;
}
const at = (table: number) => `/${shop.address}/t/${cards[table - 1]}`;
const add = (page: Page, number: number) => page.getByRole("button", { name: new RegExp(`^(Add: |加入.*)${number} `) }).first().click();
/** A picture in each language, and nothing sideways in either. The switch is pressed where it stands, under the bill too. */
async function shots(page: Page, name: string) {
  for (const [button, suffix] of [["中文", "zh"], ["EN", "en"]] as const) {
    await page.getByRole("button", { name: button, exact: true, includeHidden: true }).first().dispatchEvent("click");
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await page.screenshot({ path: `${process.env.DAN_PICTURES ?? test.info().outputDir}/${name}-${suffix}.png` });
  }
}

test("a second round from the order's page, the same seat from a closed page, and collection that stays", async ({ page, context }) => {
  const net = await phone(page);
  await page.goto(at(1));
  await expect(page.getByTestId("ordering-for")).toContainText("1");
  await add(page, 81);
  await page.getByTestId("basket-bar").click();
  await toPay(page, { payWith: "at_shop" });
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
  const more = page.getByTestId("order-more");
  await expect(more).toHaveText("Order more");
  await more.scrollIntoViewIfNeeded();
  await shots(page, "order-more");
  await more.click();
  await expect(page.getByTestId("table-name")).toContainText("1");

  // A new tab, as a phone's camera opens it: the same guest, with no second join.
  const again = await context.newPage();
  await again.setViewportSize({ width: 320, height: 568 });
  await again.goto(at(1));
  await expect(again.getByTestId("table-name")).toContainText("1");
  await expect(again).toHaveURL(/\?t=.*&k=/);
  expect(net.joins).toBe(1);
  // And the shop's own address finds the table.
  const home = await context.newPage();
  await home.goto(`/${shop.address}`);
  await expect(home.getByTestId("ordering-for")).toContainText("1");

  // "Not at a table?" ends it: a reload, and a new tab, stay with collection.
  await again.getByTestId("not-at-table").click();
  await expect(again).not.toHaveURL(/\?t=/);
  await again.reload();
  await expect(again.getByTestId("ordering-for")).toContainText("collection");
  const later = await context.newPage();
  await later.goto(`/${shop.address}`);
  await expect(later.getByTestId("ordering-for")).toContainText("collection");
  expect(net.joins).toBe(1);
});

test("taps on + before the shop answers each count, and one that fails says so under its dish", async ({ page }) => {
  const net = await phone(page);
  await page.goto(at(2));
  await expect(page.getByTestId("ordering-for")).toContainText("2");
  await add(page, 81);
  await page.getByTestId("basket-bar").click();
  const line = page.getByTestId("checkout-line");
  const more = line.getByRole("button", { name: "Add: 81" });
  net.slow = "setTableCartLine";
  await more.click();
  await more.click();
  await expect(line.getByTestId("line-qty")).toHaveText("3", { timeout: 10_000 });
  net.slow = null;
  net.cut = "setTableCartLine";
  await more.click();
  await expect(line.getByTestId("line-not-changed")).toHaveText("Not changed. Check your connection and try again.");
  await line.getByTestId("line-not-changed").scrollIntoViewIfNeeded();
  await shots(page, "not-changed");
  net.cut = null;
  await line.getByRole("button").last().click();
  await expect(line.getByTestId("line-qty")).toHaveText("4");
  await expect(line.getByTestId("line-not-changed")).toHaveCount(0);
});

test("a card scanned as the line drops, or before the shop opens, keeps the table", async ({ page, request }) => {
  const net = await phone(page);
  net.cut = "joinTable(";
  await page.goto(at(3));
  const waiting = page.getByTestId("table-waiting");
  await expect(waiting).toContainText("We could not seat you at your table yet. Try again.");
  await expect(page.getByTestId("table-wait-collection")).toBeVisible();
  await shots(page, "not-seated");
  // It asks again by itself.
  net.cut = null;
  await expect(page.getByTestId("table-name")).toContainText("3", { timeout: 40_000 });

  const open = (is: boolean) => owner(request, shop.token, "mutation($o: Boolean!) { setOpen(open: $o) { __typename } }", { o: is });
  await page.getByTestId("not-at-table").click();
  await open(false);
  try {
    await page.goto(at(4));
    await expect(waiting).toContainText("The shop is not taking orders yet. This page carries on by itself once it does.");
    await shots(page, "not-taking");
    await page.getByTestId("table-see-menu").click();
    await expect(page.getByTestId("table-notice")).toContainText("When the shop opens, scan the code on your table again to order from your table.");
    await shots(page, "scan-when-open");
  } finally {
    await open(true);
  }
});

test("a party moved to another table goes on where it was, and is told", async ({ page, context, request }) => {
  const net = await phone(page);
  await page.goto(at(5));
  await expect(page.getByTestId("ordering-for")).toContainText("5");
  await add(page, 81);
  await page.getByTestId("basket-bar").click();
  await expect(page.getByTestId("checkout-line")).toHaveCount(1);
  await owner(request, shop.token, 'mutation { moveParty(from: "5", to: "6") { to } }');
  // Over the open bill.
  const told = page.getByTestId("party-moved");
  await expect(told).toContainText("Your party has moved to table 6.", { timeout: 10_000 });
  await shots(page, "moved");
  await page.getByTestId("party-moved-close").click();
  await expect(told).toHaveCount(0);
  await expect(page.getByTestId("checkout-line")).toHaveCount(1);
  await page.reload();
  await expect(page.getByTestId("table-name")).toContainText("6");
  await expect(page).toHaveURL(/\?t=tseat\d+6&k=/);
  // The new table's card is this guest's own seat.
  const again = await context.newPage();
  await again.goto(at(6));
  await expect(again.getByTestId("table-name")).toContainText("6");
  expect(net.joins).toBe(1);
  // Moved back with the bill down: the message keeps its button once the bill is up, which shuts what is behind it.
  await owner(request, shop.token, 'mutation { moveParty(from: "6", to: "5") { to } }');
  await expect(again.getByTestId("party-moved")).toContainText("Your party has moved to table 5.", { timeout: 10_000 });
  await again.getByTestId("basket-bar").click();
  await again.getByTestId("party-moved-close").click({ timeout: 5_000 });
  await expect(again.getByTestId("party-moved")).toHaveCount(0);
  await expect(again.getByTestId("checkout-line")).toHaveCount(1);
});
