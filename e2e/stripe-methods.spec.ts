import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { toCheck, toPay } from "./checkout";
import { cardAsked, cardPaid, cloud, cloudShopOn, cloudShopSkip, fakeStripe, itemId, loseAnswers, makeCloudShop, owner, serving, standInStripe, STRIPE_STUB, type CloudShop } from "./cloud-shop";

/**
 * Stripe's own ways to pay on the checkout's last step (DAN-242), against a
 * real Dan cloud with Stripe stood in for, in the browser (`STRIPE_STUB`) and
 * at the cloud (e2e/fake-stripe.mjs): asked for once the customer comes to pay
 * online (DAN-286), one button among the ways to pay (DAN-218), and paid from
 * the button that sends the order.
 */
test.skip(!cloudShopOn, cloudShopSkip);

let shop: CloudShop;
const save = "mutation($s: OrderingSettingsInput!, $b: BankDetailsInput) { updateOrderingSettings(settings: $s, bank: $b) { __typename } }";
const every = (service: "collection" | "table") => {
  const all = { inPerson: true, card: true, bankTransfer: true };
  return { ...serving(service), bankTransfer: true, payments: { table: all, collection: all, delivery: { inPerson: false, card: true, bankTransfer: true } } };
};
const bank = { accountName: "Mei Chan Kitchen", sortCode: "123456", accountNumber: "12345678", referencePrefix: "MC" };

test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "stripe");
  await owner(request, shop.token, save, { s: every("collection"), b: bank });
  await request.dispose();
});

type Seen = { opened: { key: string; options: { stripeAccount?: string } | null }[]; made: { mode?: string; amount?: number; currency?: string; locale?: string }[]; updates: { amount?: number; locale?: string }[]; submits: number; confirms: string[]; wallet: string[]; decline: string | null };
const seen = (page: Page) => page.evaluate(() => (window as unknown as { stubStripe: Seen }).stubStripe);
const decline = (page: Page, words: string | null) => page.evaluate((said) => void ((window as unknown as { stubStripe: Seen }).stubStripe.decline = said), words);
const intents = async (request: APIRequestContext) =>
  ((await (await request.get(`${fakeStripe}/__state`)).json()) as { intents: { id: string; account: string; amount: string }[]; cancelled: string[] });
const mine = async (request: APIRequestContext) => (await intents(request)).intents.filter((entry) => entry.account === shop.account);

/** A phone of its own, as the cloud takes 5 orders from one address in 10 minutes; Stripe.js stood in for. */
async function phone(page: Page, { stripe = true } = {}): Promise<string> {
  const caller = `10.112.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  await page.route(`${cloud}/graphql**`, (route) => route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } }));
  if (stripe) await standInStripe(page);
  await page.setViewportSize({ width: 390, height: 844 });
  return caller;
}

/** Two egg fried rice (£7.80) on the bill, and the bill up. */
async function rice(page: Page, path = `/${shop.address}`) {
  await page.goto(path);
  await page.getByRole("button", { name: /^Add: 81 / }).click();
  await page.getByRole("button", { name: /^Add: 81 / }).click();
  await page.getByTestId("basket-bar").click();
  await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "order");
}

test("Stripe is asked what the shop accepts as the customer comes to pay online, and Back leads to the ways to pay to choose again", async ({ page }) => {
  await phone(page);
  await rice(page);
  await expect(page.getByTestId("checkout-total")).toContainText("£7.80");
  // Nothing to go back to: the way back is not seen, not even faintly.
  await expect(page.locator("button[aria-hidden]", { hasText: "Back" })).toHaveCSS("opacity", "0");

  // A button for each way: everything Stripe takes is one, and the bank transfer says it is by hand.
  await toCheck(page);
  const ways = page.getByTestId("checkout-method").getByRole("button");
  await expect(ways).toHaveCount(3);
  for (const [at, name] of ["Pay online", "Pay at the counter", "Bank transfer (manual)"].entries()) await expect(ways.nth(at)).toContainText(name);
  // They are the way on: the bill's foot has the total alone.
  await expect(page.getByTestId("checkout-bar").getByRole("button")).toHaveCount(0);
  await expect(page.getByTestId("checkout-total")).toContainText("£7.80");
  // Stripe has heard nothing of this customer yet, who may pay another way.
  expect(await page.evaluate(() => "stubStripe" in window)).toBe(false);

  await toPay(page);
  // It has the shop's account, the amount and the currency, for its form and for the wallet's buttons.
  await expect.poll(async () => (await seen(page))?.made.length).toBe(2);
  expect((await seen(page)).made[0]).toMatchObject({ mode: "payment", amount: 780, currency: "gbp" });
  expect((await seen(page)).opened[0].options).toEqual({ stripeAccount: shop.account });
  await expect(page.getByTestId("checkout-step").getByRole("heading", { level: 2 })).toHaveText("Pay online");
  const methods = page.getByTestId("stripe-methods");
  await expect(methods.getByRole("button", { name: "Card" })).toBeVisible();
  await expect(methods.getByRole("button", { name: "Pay By Bank App" })).toBeVisible();
  const send = page.getByTestId("send-order");
  await expect(send).toContainText("Pay £7.80");

  // Another way: Back, and its button. The bank transfer says how it works, and sends the order.
  await page.getByTestId("checkout-back").click();
  await toPay(page, { payWith: "bank_transfer" });
  // Stripe's form is kept with what is typed in it, and is out of sight (DAN-211, text 44).
  await expect(page.getByTestId("stripe-methods")).toBeHidden();
  await expect(page.getByTestId("checkout-step")).toContainText("You will see the shop’s bank details and a reference.");
  await expect(send).toContainText("Place order and pay £7.80 by bank transfer");

  // Back to the order and one more: the same form of Stripe's, for the new amount.
  await page.getByTestId("checkout-back").click();
  await page.getByTestId("checkout-back").click();
  await page.getByTestId("checkout-line").getByRole("button", { name: "Add: 81" }).click();
  await expect(page.getByTestId("checkout-total")).toContainText("£11.70");
  await toPay(page);
  await expect(page.getByTestId("stub-card-form")).toBeVisible();
  await expect(send).toContainText("Pay £11.70");
  expect((await seen(page)).made).toHaveLength(2);
  expect((await seen(page)).updates.filter((change) => change.amount).at(-1)).toEqual({ amount: 1170 });
});

test("on a short screen, ticking the allergens brings the ways to pay up", async ({ page }) => {
  await phone(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`/${shop.address}`);
  await page.getByRole("button", { name: /^Add: 81 / }).click();
  await page.getByTestId("checkout-next").click();
  const first = page.getByTestId("checkout-method").getByRole("button").first();
  await expect(first).not.toBeInViewport();
  await page.getByTestId("allergen-confirm").check();
  // All of it, but for a part of a pixel: a smooth scroll can stop that much short.
  await expect(first).toBeInViewport({ ratio: 0.99 });
});

test("a payment Stripe refuses is paid again on the same page, for the same order", async ({ page, request }) => {
  await phone(page);
  await rice(page);
  await toPay(page);
  const before = (await mine(request)).length;
  await expect(page.getByTestId("send-order")).toBeEnabled();
  await decline(page, "Your card was declined.");
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("pay-failed")).toHaveText("Your card was declined.");
  // The page is where it was, with the form and the total; what the order was sent with can no longer be changed.
  await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "pay");
  await expect(page.getByTestId("stub-card-form")).toBeVisible();
  // "Back" stays: it gives the order up, to pay another way (DAN-211, text 05).
  await expect(page.getByTestId("checkout-back")).toBeEnabled();
  const send = page.getByTestId("send-order");
  await expect(send).toContainText("Pay £7.80");
  await expect(send).toBeEnabled();

  await decline(page, null);
  await send.click();
  await expect(send).toHaveAttribute("data-state", "busy");
  await expect(page.getByTestId("pay-failed")).toHaveCount(0);
  await cardAsked(page, 2);
  await cardPaid(request, shop);
  await expect(page.getByTestId("bill-stamp")).toHaveAttribute("data-kind", "paid", { timeout: 15_000 });
  await expect(send).toContainText("Paid");
  await expect(page.getByTestId("order-status")).toHaveAttribute("data-status", "new", { timeout: 15_000 });
  // One order, one payment, asked for twice.
  expect(await mine(request)).toHaveLength(before + 1);
  const { confirms } = await seen(page);
  expect(confirms).toHaveLength(2);
  expect(new Set(confirms).size).toBe(1);
});

test("a card order whose answer is lost is paid for on the second press, once (DAN-257)", async ({ page, request }) => {
  const caller = await phone(page);
  const sent = await loseAnswers(page, caller);
  await rice(page);
  await toPay(page);
  const before = (await mine(request)).length;
  const send = page.getByTestId("send-order");
  await expect(send).toBeEnabled();
  await send.click();
  await expect(page.getByText("We could not hear back from the shop.")).toBeVisible();
  // The shop is waiting for its payment, and nothing was charged.
  expect(await mine(request)).toHaveLength(before + 1);
  expect((await seen(page)).confirms).toHaveLength(0);
  await expect(send).toBeEnabled();
  await send.click();
  await cardAsked(page);
  await cardPaid(request, shop);
  await expect(page.getByTestId("bill-stamp")).toHaveAttribute("data-kind", "paid", { timeout: 15_000 });
  await expect(page.getByTestId("order-status")).toHaveAttribute("data-status", "new", { timeout: 15_000 });
  // One order and one payment, sent for with one key.
  expect(await mine(request)).toHaveLength(before + 1);
  expect(sent).toHaveLength(2);
  expect(sent[1].sendKey).toBe(sent[0].sendKey);
});

test("nobody is charged a total they were not shown", async ({ page, request }) => {
  await phone(page);
  await rice(page);
  await toPay(page);
  await expect(page.getByTestId("send-order")).toContainText("Pay £7.80");
  // The shop puts its price up while the customer is paying.
  const id = await itemId(request, shop, 81);
  const price = "mutation($id: ID!, $c: ItemPatch!) { updateItem(id: $id, patch: $c) { id } }";
  await owner(request, shop.token, price, { id, c: { pricePence: 450 } });
  try {
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("pay-failed")).toHaveText("The total is now £9.00. Nothing has been charged. If that is right, press Pay.");
    await expect(page.getByTestId("checkout-total")).toContainText("£9.00");
    expect((await seen(page)).confirms).toHaveLength(0);
    // Agreed to: paid, at the total shown.
    await expect(page.getByTestId("send-order")).toContainText("Pay £9.00");
    await page.getByTestId("send-order").click();
    await expect.poll(async () => (await seen(page)).confirms.length).toBe(1);
    expect((await seen(page)).updates.filter((change) => change.amount).at(-1)).toEqual({ amount: 900 });
    expect((await mine(request)).at(-1)!.amount).toBe("900");
  } finally {
    await owner(request, shop.token, price, { id, c: { pricePence: 390 } });
  }
});

test("at a table, a payment refused can be given up: back to the bill, with the cart as it was (DAN-145)", async ({ page, request }) => {
  await owner(request, shop.token, save, { s: every("table"), b: bank });
  try {
    const { saveFloorPlan } = await owner<{ saveFloorPlan: { tables: { id: string }[] } }>(request, shop.token, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id } } }", {
      p: { areas: [], tables: [{ id: `tstripe${Date.now()}`, name: "Window 3", areaId: null }] },
    });
    const { tableCodes } = await owner<{ tableCodes: { tableId: string; code: string }[] }>(request, shop.token, "{ tableCodes { tableId code } }");
    const code = tableCodes.find((entry) => entry.tableId === saveFloorPlan.tables[0].id)!.code;
    await phone(page);
    await page.goto(`/${shop.address}/t/${code}`);
    await expect(page.getByTestId("ordering-for")).toHaveText(/Window 3/);
    await page.getByRole("button", { name: /^Add: 81 / }).click();
    await page.getByTestId("basket-bar").click();
    await toPay(page);
    await expect(page.getByTestId("send-order")).toBeEnabled();
    await decline(page, "Your card was declined.");
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("pay-failed")).toHaveText("Your card was declined.");
    const payment = (await mine(request)).at(-1)!.id;
    await page.getByTestId("pay-back-to-bill").click();
    await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "order", { timeout: 10_000 });
    await expect(page.getByTestId("checkout-line")).toHaveCount(1);
    await expect.poll(async () => (await intents(request)).cancelled).toContain(payment);
    // The cart is the table's again: paid at the counter this time.
    await toPay(page, { payWith: "at_shop" });
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
    await owner(request, shop.token, "mutation($t: String!) { closeTable(tableId: $t) }", { t: saveFloorPlan.tables[0].id });
  } finally {
    await owner(request, shop.token, save, { s: every("collection"), b: bank });
  }
});

test("the bill's own card form says what it said before for every fault: Stripe's sentence, or the page's where there is none (DAN-262)", async ({ page, request }) => {
  await owner(request, shop.token, save, { s: every("table"), b: bank });
  try {
    // Beside whatever table is there: one with an order still open cannot be taken off the plan.
    const id = `tbill${Date.now()}`;
    const { floorPlan } = await owner<{ floorPlan: { tables: { id: string; name: string }[] } }>(request, shop.token, "{ floorPlan { tables { id name } } }");
    await owner(request, shop.token, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id } } }", {
      p: { areas: [], tables: [...floorPlan.tables, { id, name: "Window 4" }].map((table) => ({ ...table, areaId: null })) },
    });
    const { tableCodes } = await owner<{ tableCodes: { tableId: string; code: string }[] }>(request, shop.token, "{ tableCodes { tableId code } }");
    const code = tableCodes.find((entry) => entry.tableId === id)!.code;
    const caller = await phone(page);
    // The answer to the order is lost, so the bill takes the order it finds, with its own form to pay on.
    await loseAnswers(page, caller);
    await page.goto(`/${shop.address}/t/${code}`);
    await page.getByRole("button", { name: /^Add: 81 / }).click();
    await page.getByTestId("basket-bar").click();
    await toPay(page);
    await expect(page.getByTestId("send-order")).toBeEnabled();
    await page.getByTestId("send-order").click();
    const bill = page.getByTestId("bill-paying");
    await expect(bill).toBeVisible({ timeout: 20_000 });
    const pay = page.getByTestId("pay-button");
    await expect(pay).toBeEnabled({ timeout: 15_000 });
    const tries = (how: object) => page.evaluate((said) => void Object.assign((window as unknown as { stubStripe: object }).stubStripe, said), how);
    await tries({ decline: "A sentence of Stripe's about its connection.", declineType: "api_connection_error" });
    await pay.click();
    await expect(bill.getByRole("alert").filter({ hasText: "A sentence of Stripe's about its connection." })).toBeVisible();
    await expect(pay).toBeEnabled();
    await tries({ decline: null, reject: true });
    await pay.click();
    await expect(bill.getByRole("alert").filter({ hasText: "The payment did not go through. Check the details, or choose another card." })).toBeVisible();
    await expect(pay).toBeEnabled();
    await owner(request, shop.token, "mutation($t: String!) { closeTable(tableId: $t) }", { t: id });
  } finally {
    await owner(request, shop.token, save, { s: every("collection"), b: bank });
  }
});

test("the phone's wallet sends the order and pays for it, with the card form left empty; refused, it pays for the same order (DAN-101)", async ({ page, request }) => {
  await phone(page);
  await page.addInitScript(() => void ((window as unknown as { stubWallet: boolean }).stubWallet = true));
  await rice(page);
  await toPay(page);
  const before = (await mine(request)).length;
  const wallet = page.getByTestId("wallet-buttons").getByRole("button");
  await expect(wallet).toBeVisible();
  await decline(page, "Your bank refused it.");
  await wallet.click();
  await expect(page.getByTestId("pay-failed")).toHaveText("Your bank refused it.");
  expect((await seen(page)).wallet).toEqual(["opened", "failed"]);
  await decline(page, null);
  await wallet.click();
  await expect.poll(async () => (await seen(page)).confirms.length).toBe(2);
  await cardPaid(request, shop);
  await expect(page.getByTestId("bill-stamp")).toHaveAttribute("data-kind", "paid", { timeout: 15_000 });
  expect(await mine(request)).toHaveLength(before + 1);
  expect(new Set((await seen(page)).confirms).size).toBe(1);
  expect((await seen(page)).wallet).toEqual(["opened", "failed", "opened"]);
});

test("the wallet does not open while something the order needs is missing", async ({ page, request }) => {
  await owner(request, shop.token, save, { s: { ...every("collection"), delivery: true, deliveryFeePence: 200, deliveryMinimumPence: 0 }, b: bank });
  try {
    await phone(page);
    await page.addInitScript(() => void ((window as unknown as { stubWallet: boolean }).stubWallet = true));
    await rice(page);
    await page.getByRole("radio", { name: /^Delivery/ }).check();
    await toPay(page);
    await page.getByTestId("wallet-buttons").getByRole("button").click();
    await expect.poll(async () => (await seen(page)).wallet).toEqual(["rejected"]);
    await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "pay");
    expect((await seen(page)).confirms).toHaveLength(0);
  } finally {
    await owner(request, shop.token, save, { s: every("collection"), b: bank });
  }
});

test("Stripe does not load: the page says so, another way still works, and it can be tried again", async ({ page }) => {
  await phone(page, { stripe: false });
  let up = false;
  await page.route("https://js.stripe.com/**", (route) => (up ? route.fulfill({ contentType: "application/javascript", body: STRIPE_STUB }) : route.abort()));
  await rice(page);
  await toPay(page);
  await expect(page.getByTestId("stripe-failed")).toContainText("The payment form did not load. Check your connection and try again.");
  await expect(page.getByTestId("send-order")).toBeDisabled();
  await page.getByTestId("checkout-back").click();
  await toPay(page, { payWith: "at_shop" });
  await expect(page.getByTestId("send-order")).toBeEnabled();
  await page.getByTestId("checkout-back").click();
  await toPay(page);
  up = true;
  await page.getByTestId("stripe-failed").getByRole("button").click();
  await expect(page.getByTestId("stub-card-form")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("stripe-failed")).toHaveCount(0);
});

test("Stripe's form does not load: gone back from and come back to, the page still stands, and can be tried again", async ({ page }) => {
  await phone(page);
  await page.addInitScript(() => void ((window as unknown as { stubBroken: boolean }).stubBroken = true));
  await rice(page);
  await toPay(page);
  await expect(page.getByTestId("stripe-failed")).toBeVisible();
  await page.getByTestId("checkout-back").click();
  await toPay(page);
  await expect(page.getByTestId("stripe-failed")).toBeVisible();
  await expect(page.getByTestId("send-order")).toBeDisabled();
  await page.evaluate(() => void ((window as unknown as { stubBroken: boolean }).stubBroken = false));
  await page.getByTestId("stripe-failed").getByRole("button").click();
  await expect(page.getByTestId("stub-card-form")).toBeVisible();
  await expect(page.getByTestId("send-order")).toBeEnabled();
});

test("in Chinese: the manual transfer is marked, and Stripe's form is in the page's language", async ({ page }) => {
  await phone(page);
  await page.goto(`/${shop.address}`);
  await page.getByRole("button", { name: "中文", exact: true }).click();
  await page.getByRole("button", { name: /^加入.*81 / }).click();
  await page.getByTestId("basket-bar").click();
  await toCheck(page);
  await expect(page.getByTestId("checkout-method").getByRole("heading")).toHaveText("選擇付款方式");
  await expect(page.getByTestId("checkout-method")).toContainText("網上付款");
  await expect(page.getByTestId("checkout-method")).toContainText("銀行轉賬（手動）");
  await toPay(page);
  await expect(page.getByTestId("stub-card-form")).toBeVisible();
  await expect(page.getByTestId("send-order")).toContainText("£3.90");
  expect((await seen(page)).made.at(-1)).toMatchObject({ locale: "zh-HK", amount: 390 });
});

test("the language changed beside an open bill: the form Stripe has follows it", async ({ page }) => {
  await phone(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/${shop.address}`);
  await page.getByRole("button", { name: /^Add: 81 / }).click();
  await toPay(page);
  await expect(page.getByTestId("stub-card-form")).toBeVisible();
  await page.getByRole("button", { name: "中文", exact: true }).click();
  await expect.poll(async () => (await seen(page)).updates.at(-1)).toEqual({ locale: "zh-HK" });
  expect((await seen(page)).made).toHaveLength(2);
});
