import crypto from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { toPay } from "./checkout";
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
