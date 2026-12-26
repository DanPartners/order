import crypto from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { pressDown, toCheck, toPay } from "./checkout";
import { cloud, cloudShopOn, cloudShopSkip, fakeSquare, itemId, loseAnswers, makeCloudShop, onSquare, owner, serving, SQUARE_STUB, squareSkip, type CloudShop } from "./cloud-shop";

/**
 * Paying by card at a shop that takes cards on its own Square account
 * (DAN-98, DAN-243): Square's form on the checkout's last step, with the way
 * back to choose again (DAN-218), a card that is refused, an order or a
 * payment whose answer is lost, the phone's wallet, and the order moved on by
 * Square. With the stand-in Square (e2e/fake-square.mjs), never the real one.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.skip(!fakeSquare, squareSkip);

type Told = { applicationId: string; locationId: string; details: { amount: string; intent: string; currencyCode: string } | null };
type Answer = { status: string; token?: string };
declare global {
  interface Window {
    squareAnswers: (Answer | Promise<Answer>)[];
    squareTold: Told[];
    squareForms: number;
    squareTyped: () => void;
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

/** Two egg fried rice, on the bill, up to its Pay button: Square's form is there before anything is sent (DAN-218). */
async function toPayAtSquare(page: Page) {
  await page.route("https://*.squarecdn.com/**", (route) => route.fulfill({ contentType: "application/javascript", body: SQUARE_STUB }));
  await page.goto(`/${shop.address}`);
  await page.getByRole("button", { name: /^Add: 81 / }).click();
  await page.getByRole("button", { name: /^Add: 81 / }).click();
  await page.getByTestId("basket-bar").click();
  await toPay(page, { payWith: "card" });
  await expect(page.getByTestId("checkout-step")).toContainText("Through Square");
  await expect(page.getByTestId("stub-square-card")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("send-order")).toBeEnabled();
  await expect(page.getByTestId("send-order")).toContainText("Pay £7.80");
}

test("another way to pay can be chosen from Square's form, and a card not typed whole places no order", async ({ page }) => {
  let placed = 0;
  page.on("request", (asked) => {
    if ((asked.postData() ?? "").includes("placeOrder")) placed += 1;
  });
  await toPayAtSquare(page);
  // Square says the card is not whole: nothing is sent, and the way back is there still.
  await page.evaluate(() => window.squareAnswers.push({ status: "INVALID" }));
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("pay-failed")).toContainText("The payment did not go through.");
  expect(placed).toBe(0);
  await page.getByTestId("checkout-back").click();
  await expect(page.getByTestId("stub-square-card")).toHaveCount(0);
  await toCheck(page);
  await expect(page.getByTestId("pay-card")).toContainText("Pay now by card");
  await expect(page.getByTestId("pay-failed")).toHaveCount(0);
  // Chosen again, the form is there again, once.
  await toPay(page);
  await expect(page.getByTestId("stub-square-card")).toHaveCount(1);
  await expect(page.getByTestId("send-order")).toBeEnabled();
  expect(placed).toBe(0);
  await expect(page.getByTestId("card-again")).toHaveCount(0);
  // Square's form is a new one each time: a card typed in the one before has to be typed again, and the page says so (DAN-211, text 44).
  await page.evaluate(() => window.squareTyped());
  await page.getByTestId("checkout-back").click();
  await toPay(page);
  await expect(page.getByTestId("card-again")).toHaveText("The payment form has loaded again. Enter your card details again.");
});

test("the card form is a new one once the tablet is turned: the page says to type the card again, until it is (DAN-211, text 28)", async ({ page }) => {
  await page.setViewportSize({ width: 834, height: 1194 });
  await toPayAtSquare(page);
  // Nothing typed yet: nothing to type again.
  await page.setViewportSize({ width: 1194, height: 834 });
  await expect.poll(() => page.evaluate(() => window.squareForms)).toBe(2);
  await expect(page.getByTestId("send-order")).toBeEnabled();
  await expect(page.getByTestId("card-again")).toHaveCount(0);
  await page.evaluate(() => window.squareTyped());
  await page.setViewportSize({ width: 834, height: 1194 });
  await expect(page.getByTestId("card-again")).toHaveText("The payment form has loaded again. Enter your card details again.");
  await expect.poll(() => page.evaluate(() => window.squareForms)).toBe(3);
  await expect(page.getByTestId("send-order")).toBeEnabled();
  await page.evaluate(() => window.squareTyped());
  await expect(page.getByTestId("card-again")).toHaveCount(0);
});

test("a card on Square: refused, then paid once for the whole bill, and Square moves the order on", async ({ page, request }) => {
  test.setTimeout(90_000);
  const before = Object.keys((await taken(request)).payments).length;
  await toPayAtSquare(page);
  // One form, however often the page around it draws again.
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => window.squareForms)).toBe(1);

  const pay = page.getByTestId("send-order");
  await page.evaluate(() => window.squareAnswers.push({ status: "OK", token: "cnon:declined" }));
  await pay.click();
  await expect(page.getByTestId("pay-failed")).toContainText("The payment did not go through.");
  await expect(pay).toHaveAttribute("data-state", "idle");
  // The order is with the shop now, waiting for its payment: it is that one that is paid. "Back" would give it up (DAN-211, text 05).
  await expect(page.getByTestId("checkout-back")).toBeEnabled();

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

test("a card order whose answer is lost is paid for on Square on the second press, once (DAN-257)", async ({ page, request }) => {
  const sent = await loseAnswers(page, "10.113.25.7");
  await toPayAtSquare(page);
  const before = Object.keys((await taken(request)).payments).length;
  const pay = page.getByTestId("send-order");
  await pay.click();
  await expect(page.getByText("We could not hear back from the shop.")).toBeVisible();
  // The shop is waiting for its payment, and nothing was charged.
  expect(Object.keys((await taken(request)).payments)).toHaveLength(before);
  await expect(pay).toHaveAttribute("data-state", "idle");
  await pay.click();
  await expect(page.getByTestId("order-status")).toHaveAttribute("data-payment", "paid", { timeout: 20_000 });
  // One payment, for the order that was sent for twice with one key.
  expect(Object.keys((await taken(request)).payments)).toHaveLength(before + 1);
  expect(sent).toHaveLength(2);
  expect(sent[1].sendKey).toBe(sent[0].sendKey);
});

test("gone back from while the bank is still asking, a card is not charged and no order is placed", async ({ page, request }) => {
  let placed = 0;
  page.on("request", (asked) => {
    if ((asked.postData() ?? "").includes("placeOrder")) placed += 1;
  });
  await toPayAtSquare(page);
  const before = Object.keys((await taken(request)).payments).length;
  // The bank's check stays open, and the phone's back is pressed under it. Then the bank says yes.
  await page.evaluate(() => {
    const late = new Promise((done) => Object.assign(window, { bankSaysYes: () => done({ status: "OK", token: "cnon:late" }) }));
    window.squareAnswers.push(late as never);
  });
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("send-order")).toHaveAttribute("data-state", "busy");
  await page.goBack();
  await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "check");
  await page.evaluate(() => (window as unknown as { bankSaysYes: () => void }).bankSaysYes());
  // Another way to pay is there to choose, and the late answer has sent nothing.
  await toPay(page, { payWith: "at_shop" });
  await expect(page.getByTestId("send-order")).toBeEnabled();
  expect(placed).toBe(0);
  expect(Object.keys((await taken(request)).payments)).toHaveLength(before);
});

test("nobody is charged a total they were not shown on Square either", async ({ page, request }) => {
  await toPayAtSquare(page);
  const before = Object.keys((await taken(request)).payments).length;
  // The shop puts its price up while the customer is paying.
  const id = await itemId(request, shop, 81);
  const price = "mutation($id: ID!, $c: ItemPatch!) { updateItem(id: $id, patch: $c) { id } }";
  await owner(request, shop.token, price, { id, c: { pricePence: 450 } });
  try {
    const pay = page.getByTestId("send-order");
    await pay.click();
    await expect(page.getByTestId("pay-failed")).toHaveText("The total is now £9.00. Nothing has been charged. If that is right, press Pay.");
    await expect(pay).toContainText("Pay £9.00");
    expect(Object.keys((await taken(request)).payments)).toHaveLength(before);
    // Agreed to: the same order is paid, once, and the customer's bank is told the new total.
    await pay.click();
    await expect(page.getByTestId("order-status")).toHaveAttribute("data-payment", "paid", { timeout: 20_000 });
    expect((await page.evaluate(() => window.squareTold)).map((told) => told.details?.amount)).toEqual(["7.80", "9.00"]);
    const { payments } = await taken(request);
    expect(Object.keys(payments)).toHaveLength(before + 1);
    expect(Object.values(payments).at(-1)!.amount_money).toMatchObject({ amount: 900 });
  } finally {
    await owner(request, shop.token, price, { id, c: { pricePence: 390 } });
  }
});

test("a payment whose answer is lost is never taken twice: the page says to wait, then that it is paid", async ({ page, request }) => {
  // The cloud asks Square how it went after a minute.
  test.setTimeout(180_000);
  const before = Object.keys((await taken(request)).payments).length;
  await toPayAtSquare(page);
  await page.evaluate(() => window.squareAnswers.push({ status: "OK", token: "cnon:lost" }));
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("payment-unsure")).toContainText("Do not pay again", { timeout: 60_000 });
  await expect(page.getByTestId("send-order")).toHaveAttribute("data-state", "busy");
  await expect(page.getByTestId("order-status")).toHaveAttribute("data-payment", "paid", { timeout: 110_000 });
  expect(Object.keys((await taken(request)).payments)).toHaveLength(before + 1);
});

test("Google Pay, on a phone that has it: closing it is no failure, and it pays the bill", async ({ page }) => {
  test.setTimeout(60_000);
  await toPayAtSquare(page);
  await expect(page.getByTestId("stub-google-pay")).toBeVisible();
  expect(await page.evaluate(() => window.squareRequest)).toMatchObject({ total: { amount: "7.80", label: shop.name } });
  await page.evaluate(() => window.squareAnswers.push({ status: "Cancel" }));
  await page.getByTestId("stub-google-pay").click();
  await expect(page.getByTestId("send-order")).toHaveAttribute("data-state", "idle");
  await expect(page.getByTestId("pay-failed")).toHaveCount(0);
  await page.getByTestId("stub-google-pay").click();
  await expect(page.getByTestId("order-status")).toHaveAttribute("data-payment", "paid", { timeout: 20_000 });
});

test("at a table, a friend's dish added while Pay is pressed or the wallet's sheet is open is not charged for (DAN-211, text 44)", async ({ page, browser, request }) => {
  test.setTimeout(120_000);
  const save = "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }";
  const before = Object.keys((await taken(request)).payments).length;
  await owner(request, shop.token, save, { s: serving("table") });
  const id = `tsquare${Date.now()}`;
  await owner(request, shop.token, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { __typename } }", { p: { areas: [], tables: [{ id, name: "1", areaId: null }] } });
  const { tableCodes } = await owner<{ tableCodes: { tableId: string; code: string }[] }>(request, shop.token, "{ tableCodes { tableId code } }");
  const card = `/${shop.address}/t/${tableCodes.find((entry) => entry.tableId === id)!.code}`;
  const ben = await (await browser.newContext()).newPage();
  try {
    let orders = 0;
    page.on("request", (asked) => void ((asked.postData() ?? "").includes("placeOrder") && (orders += 1)));
    await page.route("https://*.squarecdn.com/**", (route) => route.fulfill({ contentType: "application/javascript", body: SQUARE_STUB }));
    for (const one of [page, ben]) {
      await one.goto(card);
      await expect(one.getByTestId("ordering-for")).toBeVisible();
    }
    const rice = ben.getByRole("button", { name: /^Add: 81 / }).first();
    await page.getByRole("button", { name: /^Add: 81 / }).first().click();
    await toPay(page);
    const total = page.getByTestId("checkout-total");
    await expect(total).toHaveText("£3.90");

    // The card in Square's form: it is not even asked for.
    // A press in the first half second of the step is not taken (DAN-263).
    await expect(page.getByTestId("send-order")).toHaveCSS("pointer-events", "auto");
    await pressDown(page, "send-order");
    await rice.click();
    await expect(total).toHaveText("£7.80");
    await page.waitForTimeout(600);
    await page.mouse.up();
    await expect(page.getByTestId("pay-failed")).toHaveText("The total is now £7.80. Nothing has been charged. If that is right, press Pay.");
    expect(await page.evaluate(() => window.squareTold.length)).toBe(0);
    expect(orders).toBe(0);

    // The wallet's sheet, open at £7.80 while the friend adds another: the cloud refuses the cart as it was, and the customer is taken to the dishes.
    await page.evaluate(() => window.squareAnswers.push(new Promise((done) => Object.assign(window, { squareAgree: () => done({ status: "OK", token: "cnon:ok" }) }))));
    await page.getByTestId("stub-google-pay").click();
    await expect(page.getByTestId("send-order")).toHaveAttribute("data-state", "busy");
    expect(await page.evaluate(() => window.squareRequest.total.amount)).toBe("7.80");
    await rice.click();
    await expect(total).toHaveText("£11.70");
    await page.evaluate(() => (window as unknown as { squareAgree: () => void }).squareAgree());
    await expect(page.getByTestId("checkout-refused")).toHaveText("Someone at your table changed the order. Check it and send it again.");
    await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "order");
    expect(Object.keys((await taken(request)).payments)).toHaveLength(before);
    expect(orders).toBe(1);

    // Agreed to, it is paid, once, at what is shown.
    await toPay(page);
    await expect(page.getByTestId("send-order")).toContainText("Pay £11.70");
    await page.getByTestId("send-order").click();
    await expect.poll(async () => Object.keys((await taken(request)).payments).length, { timeout: 20_000 }).toBe(before + 1);
    expect(Object.values((await taken(request)).payments).at(-1)!.amount_money).toMatchObject({ amount: 1170 });
  } finally {
    await ben.context().close();
    await owner(request, shop.token, save, { s: serving("collection") });
  }
});
