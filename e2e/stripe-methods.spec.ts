import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { payingWith, toPay } from "./checkout";
import { cardAsked, cardPaid, cloud, cloudShopOn, cloudShopSkip, fakeStripe, itemId, makeCloudShop, owner, serving, standInStripe, STRIPE_STUB, type CloudShop } from "./cloud-shop";

/**
 * Stripe's own ways to pay on the checkout's pay page (DAN-242), against a
 * real Dan cloud with Stripe stood in for, in the browser (`STRIPE_STUB`) and
 * at the cloud (e2e/fake-stripe.mjs): asked for before the page is opened, one
 * choice among the others, and paid from the button that sends the order.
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
async function phone(page: Page, { stripe = true } = {}) {
  const caller = `10.112.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  await page.route(`${cloud}/graphql**`, (route) => route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } }));
  if (stripe) await standInStripe(page);
  await page.setViewportSize({ width: 390, height: 844 });
}

/** Two egg fried rice (£7.80) on the bill, and the bill up. */
async function rice(page: Page, path = `/${shop.address}`) {
  await page.goto(path);
  await page.getByRole("button", { name: /^Add: 81 / }).click();
  await page.getByRole("button", { name: /^Add: 81 / }).click();
  await page.getByTestId("basket-bar").click();
  await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "order");
}

test("Stripe is asked what the shop accepts before the pay page is opened, and its form is one choice among the others", async ({ page }) => {
  await phone(page);
  await rice(page);
  // Still on the order: Stripe has the shop's account, the amount and the currency already, for its form and for the wallet's buttons.
  await expect.poll(async () => page.evaluate(() => "stubStripe" in window)).toBe(true);
  await expect.poll(async () => (await seen(page)).made.length).toBe(2);
  expect((await seen(page)).made[0]).toMatchObject({ mode: "payment", amount: 780, currency: "gbp" });
  expect((await seen(page)).opened[0].options).toEqual({ stripeAccount: shop.account });
  await expect(page.getByTestId("stub-card-form")).toHaveCount(0);

  await toPay(page);
  await expect(page.getByTestId("checkout-progress")).toHaveText("Step 2 of 2");
  const methods = page.getByTestId("stripe-methods");
  await expect(methods.getByRole("button", { name: "Card" })).toBeVisible();
  await expect(methods.getByRole("button", { name: "Pay By Bank App" })).toBeVisible();
  await expect(payingWith(page, "card")).toHaveCount(1);
  // Dan's own Card choice is not there; the ways that are not Stripe's are, and the bank transfer says it is by hand.
  await expect(page.getByTestId("pay-card")).toHaveCount(0);
  await expect(page.getByTestId("checkout-method")).toContainText("Bank transfer (manual)");
  const send = page.getByTestId("send-order");
  await expect(send).toContainText("Pay £7.80");
  // Over Stripe's form, a line says that there are others under it, and leads to them by a tap or by the keyboard. It chooses nothing (DAN-255).
  const also = page.getByTestId("also-pay");
  await expect(also).toHaveText("You can also pay at the counter or by bank transfer.");
  expect((await also.boundingBox())!.y).toBeLessThan((await methods.boundingBox())!.y);
  for (const go of [() => also.click(), () => also.press("Enter")]) {
    await go();
    await expect(page.getByTestId("pay-at_shop")).toBeFocused();
    await expect(page.getByTestId("pay-bank_transfer")).toBeInViewport({ ratio: 1 });
  }
  await expect(payingWith(page, "card")).toHaveCount(1);
  // The note for the shop is under the ways to pay.
  const [ways, note] = [(await page.getByTestId("checkout-method").boundingBox())!, (await page.getByTestId("note").boundingBox())!];
  expect(note.y).toBeGreaterThanOrEqual(ways.y + ways.height);

  // Another way chosen: Stripe's form folds to its tabs. A tab opened takes the choice back.
  await page.getByTestId("pay-bank_transfer").check();
  await expect(page.getByTestId("stub-card-form")).toHaveAttribute("data-folded", "true");
  await expect(payingWith(page, "card")).toHaveCount(0);
  await expect(send).toContainText("Send");
  await methods.getByRole("button", { name: "Pay By Bank App" }).click();
  await expect(payingWith(page, "card")).toHaveCount(1);
  await expect(page.getByTestId("pay-bank_transfer")).not.toBeChecked();
  await expect(send).toContainText("Pay £7.80");

  // Back to the order and one more: the same form, for the new amount. The way chosen stays chosen.
  await page.getByTestId("pay-at_shop").check();
  await page.getByTestId("checkout-back").click();
  await page.getByTestId("checkout-line").getByRole("button", { name: "Add: 81" }).click();
  await expect(page.getByTestId("checkout-total")).toContainText("£11.70");
  await page.getByTestId("checkout-next").click();
  await expect(page.getByTestId("pay-at_shop")).toBeChecked();
  await expect(page.getByTestId("stub-card-form")).toHaveAttribute("data-folded", "true");
  await expect(page.getByTestId("pay-at_shop")).toBeChecked();
  expect((await seen(page)).made).toHaveLength(2);
  expect((await seen(page)).updates.filter((change) => change.amount).at(-1)).toEqual({ amount: 1170 });
});

test("a payment Stripe refuses is paid again on the same page, for the same order", async ({ page, request }) => {
  await phone(page);
  await rice(page);
  await toPay(page);
  await page.getByTestId("add-note").click();
  await page.getByLabel("Note for the shop").fill("No onions please");
  const before = (await mine(request)).length;
  await expect(page.getByTestId("send-order")).toBeEnabled();
  await decline(page, "Your card was declined.");
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("pay-failed")).toHaveText("Your card was declined.");
  // The page is where it was, with the form and the total; what the order was sent with can no longer be changed.
  await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "pay");
  await expect(page.getByTestId("stub-card-form")).toBeVisible();
  await expect(page.getByLabel("Note for the shop")).toHaveValue("No onions please");
  await expect(page.getByTestId("note")).toHaveAttribute("inert", "");
  await expect(page.getByTestId("also-pay")).toHaveCount(0);
  await expect(page.getByTestId("checkout-back")).toHaveCount(0);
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

test("the phone's wallet sends the order and pays for it, with the card form left empty; refused, it pays for the same order (DAN-101)", async ({ page, request }) => {
  await phone(page);
  await page.addInitScript(() => void ((window as unknown as { stubWallet: boolean }).stubWallet = true));
  await rice(page);
  await toPay(page);
  const before = (await mine(request)).length;
  const wallet = page.getByTestId("wallet-buttons").getByRole("button");
  // Another way was chosen: the wallet's button takes the choice up by itself.
  await page.getByTestId("pay-bank_transfer").check();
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
    // No cash on this shop's deliveries, so the line names the bank transfer alone (DAN-255).
    await expect(page.getByTestId("also-pay")).toHaveText("You can also pay by bank transfer.");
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
  await expect(page.getByTestId("also-pay")).toBeVisible();
  await expect(page.getByTestId("send-order")).toBeDisabled();
  await page.getByTestId("pay-at_shop").check();
  await expect(page.getByTestId("send-order")).toBeEnabled();
  // What is missing is what the customer is taken to, not what Stripe said.
  await page.getByTestId("send-order").click();
  await expect(page.getByText("Enter your name.")).toBeInViewport();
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
  await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "order");
  await page.getByTestId("checkout-next").click();
  await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "pay");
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
  await toPay(page);
  await expect(page.getByTestId("stub-card-form")).toBeVisible();
  await expect(page.getByTestId("checkout-method")).toContainText("銀行轉賬（手動）");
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
