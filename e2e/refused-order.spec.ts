import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { toPay } from "./checkout";
import { cloud, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, type CloudShop } from "./cloud-shop";
import { spills } from "./spills";

/**
 * An order the shop turns down is said to everybody at the table (DAN-276):
 * on each phone until its guest closes the note, also on one that closed the
 * note about the sending and with a new dish on the table's bill since. On a
 * shop of the spec's own in a local Dan cloud (e2e/cloud-shop.ts). No payment.
 *
 * With DAN_PICTURES=<folder>, the screens are saved at 320 x 568 and
 * 390 x 844, in both languages.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.setTimeout(180_000);

const SMALL = { width: 320, height: 568 };
const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 800 };

let shop: CloudShop;
let path: string;
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "refusedtable");
  await owner(request, shop.token, "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", { s: serving("table") });
  const table = `refused${Date.now()}`;
  await owner(request, shop.token, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id } } }", { p: { areas: [], tables: [{ id: table, name: "1", areaId: null }] } });
  const { tableCodes } = await owner<{ tableCodes: { tableId: string; code: string }[] }>(request, shop.token, "{ tableCodes { tableId code } }");
  path = `/${shop.address}/t/${tableCodes.find((entry) => entry.tableId === table)!.code}`;
  await request.dispose();
});

async function guest(browser: Browser) {
  const context = await browser.newContext({ baseURL: "http://localhost:3001", viewport: PHONE });
  const page = await context.newPage();
  const caller = `10.119.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  await page.route(`${cloud}/graphql**`, (route) => route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } }));
  await page.goto(path);
  await expect(page.getByTestId("ordering-for")).toBeVisible({ timeout: 15_000 });
  return { context, page };
}

const refused = (page: Page) => page.getByTestId("table-refused");
const sentNote = (page: Page) => page.getByTestId("cart-sent-note");
const addRice = (page: Page) => page.getByTestId("add-81").click();
const speak = (page: Page, language: "en" | "zh") => page.getByRole("button", { name: language === "en" ? "EN" : "中文", exact: true }).first().click();
const menu = async (page: Page) => {
  await page.goto(`/${shop.address}`);
  await expect(page.getByTestId("ordering-for")).toBeVisible({ timeout: 15_000 });
};

/** The table's bill, sent from this phone to be paid at the counter. */
async function send(page: Page) {
  await page.getByTestId("basket-bar").click();
  await toPay(page, { payWith: "at_shop" });
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
}

/** The shop turns down its newest order, as it does from the dashboard, and says its number. */
async function turnDown(request: APIRequestContext): Promise<string> {
  const { orders } = await owner<{ orders: { id: string; number: number }[] }>(request, shop.token, "{ orders { id number } }");
  const newest = orders.reduce((one, other) => (other.number > one.number ? other : one));
  await owner(request, shop.token, "mutation($id: ID!) { rejectOrder(id: $id) { id } }", { id: newest.id });
  return `#${String(newest.number).padStart(4, "0")}`;
}

const words = (number: string) => `The shop could not take order ${number}. Ask a member of staff.`;

async function pictures(page: Page, name: string) {
  const folder = process.env.DAN_PICTURES;
  if (!folder) return;
  for (const size of [SMALL, PHONE]) {
    await page.setViewportSize(size);
    for (const language of ["en", "zh"] as const) {
      await speak(page, language);
      await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running" || animation.effect?.getComputedTiming().iterations === Infinity));
      await page.screenshot({ path: `${folder}/${name}-${size.width}-${language}.png` });
    }
    await speak(page, "en");
  }
  await page.setViewportSize(PHONE);
}

/** The bill up: the language is changed with it down, as the header is out of reach under it. */
async function billPictures(page: Page, name: string) {
  const folder = process.env.DAN_PICTURES;
  if (!folder) return;
  for (const size of [SMALL, PHONE]) {
    await page.setViewportSize(size);
    for (const language of ["en", "zh"] as const) {
      await menu(page);
      await speak(page, language);
      await page.getByTestId("basket-bar").click();
      await expect(page.getByTestId("checkout-step")).toBeVisible();
      await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running" || animation.effect?.getComputedTiming().iterations === Infinity));
      await page.screenshot({ path: `${folder}/${name}-${size.width}-${language}.png` });
    }
  }
  await menu(page);
  await speak(page, "en");
  await page.setViewportSize(PHONE);
  await page.getByTestId("basket-bar").click();
}

test("an order the shop turns down is said to every phone at the table, until each guest closes it", async ({ browser, request }) => {
  const sender = await guest(browser);
  const other = await guest(browser);
  await addRice(sender.page);
  await send(sender.page);
  await menu(sender.page);
  await expect(sentNote(other.page)).toContainText("sent the table’s order as #", { timeout: 15_000 });

  const first = await turnDown(request);
  await expect(refused(other.page)).toHaveText(words(first), { timeout: 15_000 });
  await expect(sentNote(other.page)).toHaveCount(0);
  // The phone that sent it has its own line too.
  await expect(refused(sender.page)).toHaveText(words(first), { timeout: 15_000 });
  await expect(sender.page.getByTestId("your-order-state")).toHaveText("The shop could not take your order", { timeout: 15_000 });
  await sender.page.setViewportSize(SMALL);
  expect(await spills(sender.page)).toEqual([]);
  const close = (await sender.page.getByTestId("table-refused-close").boundingBox())!;
  expect(Math.min(close.width, close.height)).toBeGreaterThanOrEqual(44);
  await pictures(sender.page, "sender");
  await speak(other.page, "zh");
  await expect(refused(other.page)).toHaveText(`店舖未能接訂單 ${first}，請向員工查詢。`);
  await pictures(other.page, "other-phone");
  // The phone keeps its language when the page is loaded again (DAN-231): the rest is read in English.
  await speak(other.page, "en");

  // Closed, it stays closed after a reload, and the note that the order was sent does not come back.
  await other.page.getByTestId("table-refused-close").click();
  await expect(refused(other.page)).toHaveCount(0);
  await menu(other.page);
  await expect(other.page.getByTestId("table-guest").or(other.page.getByTestId("shop-hero")).first()).toBeVisible();

  // The next order: this phone closes the note about the sending, and puts a new dish on the table's bill.
  await addRice(sender.page);
  await send(sender.page);
  await menu(sender.page);
  await sentNote(other.page).getByTestId("cart-sent-close").click();
  await expect(sentNote(other.page)).toHaveCount(0);
  await expect(refused(other.page)).toHaveCount(0);
  await addRice(other.page);
  await expect(other.page.getByTestId("basket-bar")).toBeVisible();

  const second = await turnDown(request);
  // The new number alone: the first one was read here.
  await expect(refused(other.page)).toHaveText(words(second), { timeout: 15_000 });
  await pictures(other.page, "with-a-dish-since");

  // On the bill, and beside the menu on a wide screen, it is in the bill itself.
  await other.page.getByTestId("basket-bar").click();
  await expect(refused(other.page)).toHaveText(words(second));
  await billPictures(other.page, "on-the-bill");
  await other.page.setViewportSize(WIDE);
  await expect(refused(other.page)).toHaveCount(1);
  await expect(refused(other.page)).toBeVisible();

  await sender.context.close();
  await other.context.close();
});
