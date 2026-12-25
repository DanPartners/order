import crypto from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { toCheck, toPay } from "./checkout";
import { cloud, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";

/**
 * The last step of the checkout (DAN-263), against a real Dan cloud with
 * Stripe and Square stood in for: only the button sends.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.describe.configure({ timeout: 180_000 });

const SMALL = { width: 320, height: 568 };
const PHONE = { width: 390, height: 844 };
const SAVE = "mutation($s: OrderingSettingsInput!, $b: BankDetailsInput) { updateOrderingSettings(settings: $s, bank: $b) { __typename } }";
// Made-up details: a test shop's, never a real account.
const BANK = { accountName: "Mei Chan Kitchen", sortCode: "123456", accountNumber: "12345678", referencePrefix: "MC" };
const table = serving("table");
const all = {
  ...table, collection: true, delivery: true, deliveryFeePence: 250, deliveryMinimumPence: 0,
  bankTransfer: true, payments: { ...table.payments, table: { inPerson: true, card: true, bankTransfer: true }, collection: { inPerson: true, card: true, bankTransfer: true }, delivery: { inPerson: false, card: true, bankTransfer: true } },
};

/** Tables of the shop's own, and the code on each one's card. A table keeps its cart, so a test that leaves dishes on one has its own. */
async function seats(request: APIRequestContext, shop: CloudShop, count = 1): Promise<string[]> {
  const tables = Array.from({ length: count }, (_, at) => ({ id: `tpay${crypto.randomBytes(6).toString("hex")}`, name: String(at + 1), areaId: null }));
  await owner(request, shop.token, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id } } }", { p: { areas: [], tables } });
  const { tableCodes } = await owner<{ tableCodes: { tableId: string; code: string }[] }>(request, shop.token, "{ tableCodes { tableId code } }");
  return tables.map((table) => tableCodes.find((entry) => entry.tableId === table.id)!.code);
}

/** A phone of its own, on an address of its own. Gives how many orders it has sent. */
async function phone(page: Page, size = PHONE) {
  const caller = `10.117.${crypto.randomInt(1, 250)}.${crypto.randomInt(1, 250)}`;
  const sent = { orders: 0 };
  await page.route(`${cloud}/graphql**`, (route) => {
    if ((route.request().postData() ?? "").includes("placeOrder")) sent.orders += 1;
    return route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } });
  });
  await standInStripe(page);
  await page.setViewportSize(size);
  return sent;
}

const step = (page: Page) => page.getByTestId("checkout-step");
const send = (page: Page) => page.getByTestId("send-order");
const add = (page: Page, number: number) => page.getByRole("button", { name: new RegExp(`^(Add: |加入.*)${number} `) }).first().click();
/** The cloud takes 3 orders from one number in 10 minutes. */
const anyPhone = () => `07700 900${crypto.randomInt(100, 1000)}`;
/** The bill, up: a phone's is opened from its bar, a wide screen's is beside the menu. */
async function openBill(page: Page) {
  if (await page.getByTestId("basket-bar").isVisible()) await page.getByTestId("basket-bar").click();
  await expect(page.getByTestId("checkout-line").first()).toBeVisible();
}

test.describe("only the button sends", () => {
  let shop: CloudShop;
  test.beforeAll(async ({ playwright }) => {
    const request = await playwright.request.newContext();
    shop = await makeCloudShop(request, "paystep");
    await owner(request, shop.token, SAVE, { s: all, b: BANK });
    await request.dispose();
  });

  /** One egg fried rice, on the last step, with everything that step asks filled in. */
  async function filled(page: Page, way: "collection" | "delivery", payWith: "card" | "at_shop" | "bank_transfer") {
    await page.goto(`/${shop.address}`);
    await add(page, 81);
    await openBill(page);
    await page.getByTestId(`way-${way}`).check();
    await toPay(page, { payWith });
    if (way === "delivery") {
      await page.locator("#address").fill("4 Mill Lane, Flat 2");
      await page.locator("#postcode").fill("RG1 1AA");
    }
    await page.locator("#name").fill("Bea Jones");
    await page.locator("#phone").fill(anyPhone());
  }

  /** Return in this field: the keyboard is put away, and nothing is sent. */
  async function returnSendsNothing(page: Page, id: string, sent: { orders: number }) {
    const field = page.locator(`#${id}`);
    await field.press("Enter");
    // An order sent by the key would have left by now.
    await page.waitForTimeout(600);
    expect(sent.orders).toBe(0);
    await expect(field).not.toBeFocused();
    await expect(field).toHaveAttribute("enterkeyhint", "done");
  }

  /** The button then sends one order, which also shows that the orders are counted. */
  async function buttonSendsOne(page: Page, sent: { orders: number }) {
    await send(page).click();
    await expect.poll(() => sent.orders).toBe(1);
  }

  test("return in the address of a delivery paid by card sends nothing, and the button then sends one order", async ({ page }) => {
    const sent = await phone(page);
    await filled(page, "delivery", "card");
    await returnSendsNothing(page, "address", sent);
    await buttonSendsOne(page, sent);
  });

  for (const [id, way, payWith] of [
    ["phone", "collection", "at_shop"],
    ["name", "collection", "at_shop"],
    ["postcode", "delivery", "bank_transfer"],
  ] as const) {
    test(`return in the ${id} field sends nothing (${payWith})`, async ({ page }) => {
      const sent = await phone(page, SMALL);
      await filled(page, way, payWith);
      await returnSendsNothing(page, id, sent);
      await buttonSendsOne(page, sent);
    });
  }

  test("a return that only accepts characters being composed is left alone", async ({ page }) => {
    const sent = await phone(page);
    await filled(page, "delivery", "card");
    const field = page.locator("#address");
    await field.focus();
    const key = { key: "Enter", code: "Enter", bubbles: true, cancelable: true };
    await field.dispatchEvent("keydown", { ...key, isComposing: true });
    await expect(field).toBeFocused();
    expect(sent.orders).toBe(0);
    // The same key once the characters are in puts the keyboard away: the one above did reach the field.
    await field.dispatchEvent("keydown", key);
    await expect(field).not.toBeFocused();
    expect(sent.orders).toBe(0);
  });

  test("a keyboard's Tab to the button, and Enter there, still sends one order", async ({ page }) => {
    const sent = await phone(page);
    await filled(page, "collection", "at_shop");
    await page.locator("#phone").focus();
    for (let presses = 0; presses < 8 && !(await send(page).evaluate((button) => button === document.activeElement)); presses += 1) await page.keyboard.press("Tab");
    await expect(send(page)).toBeFocused();
    // A key does not wait for the button as a click does: in the step's first half second it is not taken.
    await expect(send(page)).toHaveCSS("pointer-events", "auto");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 20_000 });
    expect(sent.orders).toBe(1);
  });
});

test.describe("no press in the first half second of the last step", () => {
  test.use({ hasTouch: true });
  let shop: CloudShop;
  let card: string;
  test.beforeAll(async ({ playwright }) => {
    const request = await playwright.request.newContext();
    shop = await makeCloudShop(request, "payhalf");
    await owner(request, shop.token, SAVE, { s: all, b: BANK });
    [card] = await seats(request, shop);
    await request.dispose();
  });

  /** From here the page's clock moves only as far as it is told to. */
  const stopClock = async (page: Page) => page.clock.pauseAt((await page.evaluate(() => Date.now())) + 500);

  /** A finger, or a mouse, on the spot where the button is: no tool's wait for the button to take it. */
  async function onTheButton(page: Page, how: "tap" | "click") {
    const box = (await send(page).boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await (how === "tap" ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  }

  /** The press was not taken: nothing sent, and nothing said or shown about it. */
  async function nothingCameOfIt(page: Page, sent: { orders: number }) {
    await page.waitForTimeout(400);
    expect(sent.orders).toBe(0);
    await expect(step(page)).toHaveAttribute("data-step", "pay");
    await expect(send(page)).toHaveAttribute("data-state", "idle");
    await expect(page.getByTestId("bill").getByRole("alert")).toHaveCount(0);
  }

  test("a tablet held sideways at a table: two quick taps on Pay at the counter show step 3 and send nothing", async ({ page }) => {
    const sent = await phone(page, { width: 1180, height: 820 });
    await page.clock.install();
    await page.goto(`/${shop.address}/t/${card}`);
    await expect(page.getByTestId("ordering-for")).toBeVisible();
    await add(page, 81);
    await openBill(page);
    await toCheck(page);
    await stopClock(page);

    await page.getByTestId("pay-at_shop").tap();
    await expect(step(page)).toHaveAttribute("data-step", "pay");
    await page.clock.runFor(170);
    await onTheButton(page, "tap");
    await nothingCameOfIt(page, sent);
    await expect(send(page)).toHaveCSS("pointer-events", "none");
    // A click that reaches the button all the same, as a browser's late one does.
    await send(page).dispatchEvent("click");
    await nothingCameOfIt(page, sent);

    // Back and on again, the half second starts again, however long the step was up before.
    await page.clock.runFor(2_000);
    await page.getByTestId("checkout-back").tap();
    await expect(step(page)).toHaveAttribute("data-step", "check");
    // The page hears that it has arrived back by a timer of its own.
    await page.clock.runFor(50);
    await page.getByTestId("pay-at_shop").tap();
    await expect(step(page)).toHaveAttribute("data-step", "pay");
    await send(page).focus();
    await page.keyboard.press("Enter");
    await nothingCameOfIt(page, sent);
    await page.clock.runFor(500);
    await expect(send(page)).toHaveCSS("pointer-events", "auto");
    await send(page).tap();
    await page.clock.resume();
    await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 20_000 });
    expect(sent.orders).toBe(1);
  });

  test("a double click of a mouse on Bank transfer, for a collection, shows step 3 and sends nothing", async ({ page }) => {
    const sent = await phone(page, { width: 1280, height: 900 });
    await page.clock.install();
    await page.goto(`/${shop.address}`);
    await add(page, 81);
    await openBill(page);
    await page.getByTestId("way-collection").check();
    await toCheck(page);
    await stopClock(page);

    await page.getByTestId("pay-bank_transfer").click();
    await expect(step(page)).toHaveAttribute("data-step", "pay");
    await page.clock.runFor(170);
    await onTheButton(page, "click");
    await nothingCameOfIt(page, sent);

    // The half second over (500ms from when the step was shown), one press sends one order.
    await page.clock.runFor(330);
    await send(page).click();
    await page.clock.resume();
    await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 20_000 });
    expect(sent.orders).toBe(1);
  });

  test("a click made the moment step 3 appears waits for the button, and sends one order", async ({ page }) => {
    const sent = await phone(page);
    await page.goto(`/${shop.address}`);
    await add(page, 81);
    await openBill(page);
    await page.getByTestId("way-collection").check();
    await toCheck(page);
    await page.getByTestId("pay-bank_transfer").click();
    await send(page).click();
    await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 20_000 });
    expect(sent.orders).toBe(1);
  });
});
