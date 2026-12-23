import crypto from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { cloud, cloudShopOn, cloudShopSkip, fakeSquare, makeCloudShop, onSquare, SQUARE_STUB, squareSkip, type CloudShop } from "./cloud-shop";

/**
 * Paying by card at a shop that takes cards on its own Square account
 * (DAN-98, DAN-243): Square's form on the bill, a card that is refused, a
 * payment whose answer is lost, the phone's wallet, and the order moved on by
 * Square. With the stand-in Square (e2e/fake-square.mjs), never the real one.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.skip(!fakeSquare, squareSkip);

type Told = { applicationId: string; locationId: string; details: { amount: string; intent: string; currencyCode: string } | null };
declare global {
  interface Window {
    squareAnswers: { status: string; token?: string }[];
    squareTold: Told[];
    squareForms: number;
    squareRequest: { total: { amount: string; label: string } };
  }
}

let shop: CloudShop;
let merchant: string;
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "square");
  merchant = await onSquare(request, shop);
  await request.dispose();
});

type Money = { amount: number };
type Taken = {
  orders: Record<string, { id: string; line_items: { name: string }[]; total_money: Money; fulfillments: { uid?: string; pickup_details?: { note?: string } }[] }>;
  payments: Record<string, { order_id: string; amount_money: Money; app_fee_money?: Money; location_id: string }>;
};
const taken = async (request: APIRequestContext) => (await (await request.get(`${fakeSquare}/__state?merchant=${merchant}`)).json()) as Taken;

/** Two egg fried rice, on the bill, up to its Pay button. */
async function toPay(page: Page) {
  await page.route("https://*.squarecdn.com/**", (route) => route.fulfill({ contentType: "application/javascript", body: SQUARE_STUB }));
  await page.goto(`/${shop.address}`);
  await page.getByRole("button", { name: /^Add: 81 / }).click();
  await page.getByRole("button", { name: /^Add: 81 / }).click();
  await page.getByTestId("basket-bar").click();
  const shown = page.getByTestId("checkout-step");
  for (let pressed = 0; pressed < 10 && (await shown.getAttribute("data-step")) !== "pay"; pressed++) {
    const step = await shown.getAttribute("data-step");
    if (step === "check-allergens") await page.getByTestId("allergen-confirm").check();
    if (step === "method") {
      await expect(page.getByTestId("checkout-step")).toContainText("through Square");
      await page.getByTestId("pay-card").check();
    }
    await page.getByTestId("checkout-next").click();
  }
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("stub-square-card")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("pay-button")).toHaveAttribute("data-state", "idle");
}

test("a card on Square: refused, then paid once for the whole bill, and Square moves the order on", async ({ page, request }) => {
  test.setTimeout(90_000);
  const before = Object.keys((await taken(request)).payments).length;
  await toPay(page);
  // One form, however often the page around it draws again.
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => window.squareForms)).toBe(1);

  const pay = page.getByTestId("pay-button");
  await page.evaluate(() => window.squareAnswers.push({ status: "OK", token: "cnon:declined" }));
  await pay.click();
  await expect(page.getByTestId("square-payment")).toContainText("The payment did not go through.");
  await expect(pay).toHaveAttribute("data-state", "idle");

  await pay.click();
  const status = page.getByTestId("order-status");
  await expect(status).toHaveAttribute("data-status", "new", { timeout: 20_000 });
  await expect(status).toHaveAttribute("data-payment", "paid");

  // Square's form was told what the customer's bank asks for.
  const told = await page.evaluate(() => window.squareTold.at(-1)!);
  expect(told).toMatchObject({ locationId: `L1_${merchant}`, details: { amount: "7.80", intent: "CHARGE", currencyCode: "GBP" } });
  const square = await taken(request);
  expect(Object.keys(square.payments)).toHaveLength(before + 1);
  const payment = Object.values(square.payments).at(-1)!;
  expect(payment).toMatchObject({ amount_money: { amount: 780 }, location_id: `L1_${merchant}` });
  expect(square.orders[payment.order_id].line_items[0].name).toContain("Egg fried rice");

  // The kitchen marks it ready on Square, and the customer's page follows.
  const body = JSON.stringify({ event_id: crypto.randomUUID(), type: "order.fulfillment.updated", merchant_id: merchant, created_at: new Date().toISOString(), data: { object: { order_fulfillment_updated: { order_id: payment.order_id } } } });
  await request.post(`${fakeSquare}/__fulfil?merchant=${merchant}&order=${payment.order_id}&state=PREPARED`);
  const signature = crypto.createHmac("sha256", process.env.DAN_E2E_SQUARE_SIGNATURE_KEY ?? "e2e-signature").update(`${cloud}/square/webhook${body}`).digest("base64");
  const noticed = await request.post(`${cloud}/square/webhook`, { headers: { "x-square-hmacsha256-signature": signature, "content-type": "application/json" }, data: body });
  expect(noticed.status()).toBe(200);
  await expect(status).toHaveAttribute("data-status", "ready", { timeout: 15_000 });
});

test("a payment whose answer is lost is never taken twice: the page says to wait, then that it is paid", async ({ page, request }) => {
  // The cloud asks Square how it went after a minute.
  test.setTimeout(180_000);
  const before = Object.keys((await taken(request)).payments).length;
  await toPay(page);
  await page.evaluate(() => window.squareAnswers.push({ status: "OK", token: "cnon:lost" }));
  await page.getByTestId("pay-button").click();
  await expect(page.getByTestId("payment-unsure")).toContainText("Do not pay again", { timeout: 60_000 });
  await expect(page.getByTestId("pay-button")).toHaveAttribute("data-state", "busy");
  await expect(page.getByTestId("order-status")).toHaveAttribute("data-payment", "paid", { timeout: 110_000 });
  expect(Object.keys((await taken(request)).payments)).toHaveLength(before + 1);
});

test("Google Pay, on a phone that has it: closing it is no failure, and it pays the bill", async ({ page }) => {
  test.setTimeout(60_000);
  await toPay(page);
  await expect(page.getByTestId("stub-google-pay")).toBeVisible();
  expect(await page.evaluate(() => window.squareRequest)).toMatchObject({ total: { amount: "7.80", label: shop.name } });
  await page.evaluate(() => window.squareAnswers.push({ status: "Cancel" }));
  await page.getByTestId("stub-google-pay").click();
  await expect(page.getByTestId("pay-button")).toHaveAttribute("data-state", "idle");
  await expect(page.getByTestId("square-payment")).not.toContainText("did not go through");
  await page.getByTestId("stub-google-pay").click();
  await expect(page.getByTestId("order-status")).toHaveAttribute("data-payment", "paid", { timeout: 20_000 });
});
