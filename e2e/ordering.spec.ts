import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { orderLabel } from "../src/lib/format";
import { pressDown, payingWith, readHead, toCheck, toPay } from "./checkout";
import { cardAsked, cardPaid, cloud, cloudShopOn, cloudShopSkip, fakeStripe, itemId, loseAnswers, makeCloudShop, owner, refundSettled, serving, standInStripe, type CloudShop } from "./cloud-shop";

/**
 * The ordering site against a real Dan cloud, on a shop of its own made for
 * this file (e2e/cloud-shop.ts): its menu, the paper bill (DAN-101), an order
 * followed live as the owner moves it on, a table's order, and a card paid
 * through the stand-in Stripe. It changes that shop's data, and only that.
 */
test.skip(!cloudShopOn, cloudShopSkip);

let shop: CloudShop;
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "site");
  await request.dispose();
});

const site = () => `/${shop.address}`;
const call = <T>(request: APIRequestContext, query: string, variables: Record<string, unknown> = {}) => owner<T>(request, shop.token, query, variables);

async function freshMenu(page: Page, path = site()) {
  // Stripe's own script is replaced by a stand-in; its form is Stripe's to test.
  await standInStripe(page);
  await page.goto(path);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByTestId("dish-1")).toBeVisible();
}

/**
 * One duck and two egg fried rice, on the bill, through its three steps to sending the order (DAN-218). The details are
 * asked for only where the order needs them (DAN-165): paying at the counter for collection. Otherwise it goes without them.
 */
async function checkout(page: Page, payWith: "card" | "at_shop" | "bank_transfer", name: string, details = payWith === "at_shop") {
  await page.getByRole("button", { name: /^Add: 1 / }).click();
  await page.getByRole("button", { name: /^Add: 81 / }).click();
  await page.getByRole("button", { name: /^Add: 81 / }).click();
  await expect(page.getByTestId("basket-bar")).toContainText("3 items");
  await page.getByTestId("basket-bar").click();
  // The order first.
  const shown = page.getByTestId("checkout-step");
  await expect(shown).toHaveAttribute("data-step", "order");
  await expect(page.getByTestId("checkout-progress")).toHaveText("Step 1 of 3");
  await expect(page.getByTestId("allergen-check")).toHaveCount(0);
  await expect(page.getByTestId("checkout-back")).toHaveCount(0);
  await page.getByTestId("checkout-next").click();
  // Then what it contains, a note, and a button for each way to pay (RK, 23 Dec 2026), in that order. None goes on without the tick.
  await expect(shown).toHaveAttribute("data-step", "check");
  await expect(page.getByTestId("checkout-progress")).toHaveText("Step 2 of 3");
  await expect(page.getByTestId("allergen-check")).toContainText("Cereals containing gluten");
  await expect(page.getByTestId("checkout-method").getByRole("heading")).toHaveText("Select a payment method");
  const tops = await Promise.all(["allergen-check", "note", "checkout-method"].map(async (id) => (await page.getByTestId(id).boundingBox())!.y));
  expect(tops).toEqual([...tops].sort((a, b) => a - b));
  await page.getByTestId(`pay-${payWith}`).click();
  await expect(page.getByText("Tick the allergen check to go on.")).toBeInViewport();
  await expect(shown).toHaveAttribute("data-step", "check");
  await page.getByTestId("allergen-confirm").check();
  await page.getByTestId(`pay-${payWith}`).click();
  // Then the way tapped, with what it needs. How to pay comes before the details (DAN-165).
  await expect(page.getByTestId("checkout-progress")).toHaveText("Step 3 of 3");
  await expect(payingWith(page, payWith)).toHaveCount(1);
  if (details) {
    // Asked for with the way to pay, and the order does not go without them.
    await page.getByTestId("send-order").click();
    await expect(page.getByText("Enter your name.")).toBeInViewport();
    await page.getByLabel("Name").fill(name);
    await page.getByLabel("Phone number").fill(`07700 9${String(Date.now()).slice(-5)}`);
    // "Back" leads to the ways to pay, and then to the order. What was ticked and typed is kept.
    await page.getByTestId("checkout-back").click();
    await expect(shown).toHaveAttribute("data-step", "check");
    await expect(page.getByTestId("allergen-confirm")).toBeChecked();
    await page.getByTestId("checkout-back").click();
    await expect(shown).toHaveAttribute("data-step", "order");
    await page.getByTestId("checkout-next").click();
    await page.getByTestId(`pay-${payWith}`).click();
    await expect(payingWith(page, payWith)).toHaveCount(1);
    await expect(page.getByLabel("Name")).toHaveValue(name);
  }
  // Without them, the page says they can be added on the order page.
  await expect(page.getByTestId("details-later")).toHaveCount(details ? 0 : 1);
  await page.getByTestId("send-order").click();
}

/** A caller of its own, as in demo.spec.ts: the cloud takes 5 orders from one address in 10 minutes, and this file sends more. */
async function ownCaller(page: Page): Promise<string> {
  const caller = `10.111.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  await page.route(`${cloud}/graphql**`, (route) => route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } }));
  return caller;
}

/** Changes the shop to table service for a test, with a table of this name added to its floor plan: its id, and its card's code. */
async function layTable(request: APIRequestContext, name: string): Promise<{ tableId: string; code: string }> {
  await call(request, "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", { s: serving("table") });
  const tableId = `t${name.toLowerCase().replace(/\W+/g, "")}${Date.now()}`;
  // The tables already there stay: one may have an order an earlier test left open.
  const { floorPlan } = await call<{ floorPlan: { tables: { id: string; name: string }[] } }>(request, "{ floorPlan { tables { id name } } }");
  const tables = [...floorPlan.tables, { id: tableId, name }].map((table) => ({ ...table, areaId: null }));
  await call(request, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { __typename } }", { p: { areas: [], tables } });
  const { tableCodes } = await call<{ tableCodes: { tableId: string; code: string }[] }>(request, "{ tableCodes { tableId code } }");
  return { tableId, code: tableCodes.find((entry) => entry.tableId === tableId)!.code };
}
/** Collection again, as the rest of this file has it. */
const backToCollection = (request: APIRequestContext) =>
  call(request, "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", { s: serving("collection") });
/** Whether a table that pays at the counter pays at the end, as the owner sets it (DAN-239). A shop starts with it on. */
const tablePaysAtEnd = (request: APIRequestContext, atEnd: boolean) =>
  call(request, "mutation($e: Boolean!) { setTablePaysAtEnd(atEnd: $e) { tablePaysAtEnd } }", { e: atEnd });

/** Moves an order on, as the owner does from the board. */
const move = (request: APIRequestContext, id: string, status: string) =>
  call(request, "mutation($id: ID!, $s: OrderStatus!) { updateOrder(id: $id, status: $s) { id } }", { id, s: status });

/** The shop's order with this number. */
async function orderNumbered(request: APIRequestContext, number: number) {
  const { orders } = await call<{ orders: { id: string; number: number; fulfilment: string; table: string | null; customerName: string; phone: string }[] }>(
    request,
    "{ orders { id number fulfilment table customerName phone } }",
  );
  return orders.find((order) => order.number === number)!;
}

test("every page carries strict security headers with a fresh nonce", async ({ request }) => {
  const first = await request.get(site());
  const second = await request.get(site());
  const policy = first.headers()["content-security-policy"];
  expect(policy).toContain("frame-ancestors 'none'");
  expect(policy).toContain("object-src 'none'");
  expect(policy).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
  // The cloud's address is named; there is no API at the site's own address.
  expect(policy).toContain(new URL(cloud).origin);
  const nonce = (value: string) => value.match(/'nonce-([^']+)'/)?.[1];
  expect(nonce(policy)).not.toBe(nonce(second.headers()["content-security-policy"]));
  expect(first.headers()["referrer-policy"]).toBe("no-referrer");
  expect(first.headers()["x-frame-options"]).toBe("DENY");
});

test("the menu is painted with the shop's colour, set by the owner (DAN-92, DAN-100)", async ({ page, request }) => {
  const colour = (value: string | null) => call(request, "mutation($c: String) { setBrandColour(colour: $c) { colour } }", { c: value });
  await colour("#1f6f4a");
  await freshMenu(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "custom");
  // A real shop: the cloud does not say it is a demo, so there is no demo strip (DAN-110).
  await expect(page.getByTestId("demo-ribbon")).toHaveCount(0);
  const accent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--dan-accent").trim());
  expect(accent).toBe("#1f6f4a");
  await colour(null);
});

test("an address that is no page of the shop says so in the shop's own frame, with the way back (DAN-114)", async ({ page }) => {
  await page.goto(`${site()}/no-such-page`);
  const missing = page.getByTestId("page-missing");
  await expect(missing).toContainText("Page not found");
  // The shop's bar is over it, and the language switch works on it.
  await expect(page.getByRole("banner")).toContainText(shop.name);
  await page.getByRole("button", { name: "中文" }).click();
  await expect(missing).toContainText("返回餐牌");
  await missing.getByRole("link").click();
  await expect(page.getByTestId("dish-1")).toBeVisible();
});

test("a sold-out item cannot be added", async ({ page, request }) => {
  const id = await itemId(request, shop, 2);
  await call(request, "mutation($id: ID!) { updateItem(id: $id, patch: { soldOut: true }) { id } }", { id });
  await freshMenu(page);
  const dish = page.getByTestId("dish-2");
  await expect(dish).toContainText("Sold out");
  await expect(dish.getByRole("button", { name: /^Add/ })).toHaveCount(0);
  // It can still be looked at: its sheet says what it is, and offers no way to add it.
  await dish.getByRole("button").first().click();
  const sheet = page.getByTestId("dish-chooser");
  await expect(sheet.getByTestId("chooser-allergens")).toBeVisible();
  await expect(sheet.getByTestId("chooser-add")).toHaveCount(0);
  await sheet.getByRole("button", { name: "Close" }).first().click();
  await expect(sheet).toBeHidden();
  // The card says there are allergens; the sheet says which.
  await expect(page.getByTestId("allergens-1")).toHaveText("Allergens");
  await page.getByTestId("dish-1").getByRole("button").first().click();
  await expect(page.getByTestId("dish-chooser").getByTestId("chooser-allergens")).toBeVisible();
  await page.getByTestId("dish-chooser").getByRole("button", { name: "Close" }).first().click();
  await call(request, "mutation($id: ID!) { updateItem(id: $id, patch: { soldOut: false }) { id } }", { id });
});

test("an item that sells out while the customer is paying: they are taken back to the order, told by it, and the rest can be sent (DAN-218)", async ({ page, request }) => {
  const id = await itemId(request, shop, 81);
  const soldOut = (is: boolean) => call(request, "mutation($id: ID!, $is: Boolean!) { updateItem(id: $id, patch: { soldOut: $is }) { id } }", { id, is });
  await ownCaller(page);
  await freshMenu(page);
  await page.getByRole("button", { name: /^Add: 1 / }).click();
  await page.getByRole("button", { name: /^Add: 81 / }).click();
  await page.getByTestId("basket-bar").click();
  await expect(page.getByTestId("checkout-line")).toHaveCount(2);
  await toPay(page, { payWith: "at_shop", name: `Late ${Date.now()}`, phone: `07700 9${String(Date.now()).slice(-5)}` });
  // The page has not heard of it: the shop says so when the order is sent.
  await soldOut(true);
  try {
    await page.getByTestId("send-order").click();
    // Told which, on the order (DAN-261): no line of its own about the refusal beside it.
    const refused = page.getByTestId("checkout-refused");
    const note = page.getByTestId("taken-off");
    await expect(note).toHaveText("Just sold out, so taken off your order: 81 Egg fried rice.");
    await expect(note).toBeInViewport();
    await expect(refused).toHaveCount(0);
    await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "order");
    // It is off the order, and what is left can go: the tick still stands, as nothing new is in it.
    await expect(page.getByTestId("checkout-line")).toHaveCount(1);
    await page.getByTestId("checkout-next").click();
    await expect(page.getByTestId("allergen-confirm")).toBeChecked();
    await page.getByTestId("pay-at_shop").click();
    await expect(payingWith(page, "at_shop")).toHaveCount(1);
    await expect(refused).toHaveCount(0);
    await expect(page.getByTestId("checkout-total")).toHaveText("£11.80");
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });
  } finally {
    await soldOut(false);
  }
});

test("a pay-at-the-counter order waits to be paid, then is followed live until it is collected", async ({ page, request }) => {
  await freshMenu(page);
  await checkout(page, "at_shop", `Live ${Date.now()}`);
  // Sent from the bill: stamped, then the order's own page.
  const status = page.getByTestId("order-status");
  await expect(status).toBeVisible({ timeout: 10_000 });
  await expect(status).toHaveAttribute("data-status", "new");
  // Paid first (DAN-118): one card has the number, what to pay and one sentence (DAN-219); nothing says it is paid yet.
  const card = page.getByRole("region", { name: "Order", exact: true });
  await expect(card.getByTestId("pay-at-counter")).toHaveText(/^Pay at the counter\s*£\d+\.\d{2}$/);
  await expect(card.getByTestId("order-message")).toHaveText("Sent. The shop starts it once you have paid.");
  await expect(card.getByText("Pay at the counter")).toHaveCount(1);
  // The bill under it is a copy to keep, so it says on its own that nothing is paid yet, and where to pay (DAN-313).
  await expect(status.getByTestId("bill-not-proof")).toHaveText("Not paid yet. Pay at the counter.");
  await expect(page.getByTestId("bill-payment")).toHaveCount(0);
  await expect(page.getByTestId("order-payment")).toHaveCount(0);
  // The cloud numbers an order as it is placed (DAN-94).
  await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });
  const number = Number((await page.getByTestId("order-number").textContent())?.replace("#", ""));
  expect(number).toBeGreaterThan(0);

  // Mark the page, so a reload would show: every update below must arrive without one.
  await page.evaluate(() => ((window as unknown as { untouched: boolean }).untouched = true));
  const { id } = await orderNumbered(request, number);
  // The shop marks it paid: the page shows it as a card payment is shown, paid, with the payment on the bill.
  await call(request, "mutation($id: ID!) { markOrderPaid(id: $id) { id } }", { id });
  await expect(status).toHaveAttribute("data-payment", "paid", { timeout: 5000 });
  await expect(page.getByTestId("pay-at-counter")).toHaveCount(0);
  await expect(page.getByTestId("order-message")).toHaveText("Sent. Waiting for the shop to accept it.");
  await expect(page.getByTestId("bill-payment")).toContainText("Paid at the shop");
  const step = async (next: string, words: string) => {
    await move(request, id, next);
    await expect(status).toHaveAttribute("data-status", next, { timeout: 5000 });
    await expect(page.getByTestId("order-message")).toContainText(words);
  };
  // Back on the menu, in another tab, the order is there to find again (DAN-89).
  const menu = await page.context().newPage();
  await menu.goto(site());
  await expect(menu.getByTestId("your-order")).toContainText(orderLabel(number));
  await step("preparing", "being prepared");
  await expect(menu.getByTestId("your-order")).toHaveAttribute("data-status", "preparing");
  await step("ready", "Ready to collect");
  // Ready: said big at the top, with the number to show, and in the tab's title.
  await expect(page.getByTestId("order-ready")).toContainText(orderLabel(number));
  await expect(page).toHaveTitle(`Ready · ${orderLabel(number)}`);
  await expect(menu.getByTestId("your-order")).toHaveAttribute("data-status", "ready");
  await expect(menu.getByTestId("your-order-state")).toHaveText("Ready");
  await step("completed", "Collected");
  await expect(page.getByTestId("order-ready")).toHaveCount(0);
  // Collected, the menu forgets it.
  await expect(menu.getByTestId("your-order")).toHaveCount(0);
  await menu.reload();
  await expect(menu.getByTestId("dish-1")).toBeVisible();
  await expect(menu.getByTestId("your-order")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { untouched?: boolean }).untouched)).toBe(true);
});

test("a bank transfer order: each detail on a row of its own, copied as a bank app wants it (DAN-163)", async ({ page, request, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const settings = serving("collection");
  const save = "mutation($s: OrderingSettingsInput!, $b: BankDetailsInput) { updateOrderingSettings(settings: $s, bank: $b) { __typename } }";
  // Made-up details: a test shop's, never a real account.
  const bank = { accountName: "Mei Chan Kitchen", sortCode: "123456", accountNumber: "12345678", referencePrefix: "MC" };
  await call(request, save, { s: { ...settings, bankTransfer: true, payments: { ...settings.payments, collection: { inPerson: true, card: true, bankTransfer: true } } }, b: bank });
  try {
    await freshMenu(page);
    await checkout(page, "bank_transfer", `Bank ${Date.now()}`);
    const card = page.getByTestId("bank-transfer");
    await expect(card).toBeVisible({ timeout: 10_000 });
    // The sent bill has lifted off the page.
    await expect(page.locator(".slip-away")).toHaveCount(0);
    // Each row: its label over its value, and a button that copies it.
    await expect(card.getByTestId("bank-name")).toHaveText("Mei Chan Kitchen");
    await expect(card.getByTestId("bank-sort-code")).toHaveText("12-34-56");
    await expect(card.getByTestId("bank-account")).toHaveText("12345678");
    await expect(card.getByTestId("bank-amount")).toHaveText("£19.60");
    await expect(card.getByTestId("bank-reference")).toHaveText(/^MC/);
    const reference = (await card.getByTestId("bank-reference").textContent()) ?? "";
    await expect(card.getByTestId("bank-use-reference")).toHaveText("Use this reference exactly, so the shop can match your payment.");
    await expect(card.getByTestId("bank-not-confirmed")).toHaveText("Your order is not confirmed until the shop sees the money arrive.");
    await expect(card.getByRole("button", { name: /^Copy / })).toHaveCount(5);
    const copied = () => page.evaluate(() => navigator.clipboard.readText());
    // The sort code goes as six digits, as bank apps ask for it.
    const sortCode = card.getByTestId("bank-sort-code-copy");
    await expect(sortCode).toHaveAccessibleName("Copy sort code");
    await sortCode.click();
    expect(await copied()).toBe("123456");
    await expect(sortCode).toHaveAttribute("data-copied", "true");
    await expect(page.getByTestId("bank-copied")).toHaveText("Copied");
    await card.screenshot({ path: test.info().outputPath("bank-transfer.png") });
    // The tick goes again after a moment.
    await expect(sortCode).not.toHaveAttribute("data-copied", "true", { timeout: 4000 });
    // The amount goes without the pound sign; the reference just as shown.
    await card.getByTestId("bank-amount-copy").click();
    expect(await copied()).toBe("19.60");
    await card.getByTestId("bank-reference-copy").click();
    expect(await copied()).toBe(reference);
    await card.getByTestId("bank-account-copy").click();
    expect(await copied()).toBe("12345678");
    await page.setViewportSize({ width: 390, height: 844 });
    await card.screenshot({ path: test.info().outputPath("bank-transfer-phone.png") });
  } finally {
    await call(request, save, { s: settings, b: null });
  }
});

test("a card order is paid on the bill and reaches the shop once Stripe says so", async ({ page, request }) => {
  await freshMenu(page);
  await checkout(page, "card", `Card ${Date.now()}`);
  const head = await readHead(page);
  // One press sends the order and pays for it, on the page the way to pay was chosen on (DAN-242): no page after it asks again.
  const pay = page.getByTestId("send-order");
  await expect(pay).toHaveAttribute("data-state", "busy");
  await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "pay");
  await expect(page.getByTestId("stub-card-form")).toBeVisible();
  await expect(page.getByTestId("bill-paying")).toHaveCount(0);
  await cardAsked(page);

  // Stripe confirms: its signed notice reaches the cloud, and the order goes to the shop.
  await cardPaid(request, shop);
  await expect(page.getByTestId("bill-stamp")).toHaveAttribute("data-kind", "paid", { timeout: 15_000 });
  await expect(pay).toHaveAttribute("data-state", "done");
  await expect(pay).toContainText("Paid");
  const status = page.getByTestId("order-status");
  await expect(status).toBeVisible({ timeout: 10_000 });
  await expect(status).toHaveAttribute("data-status", "new");
  await expect(page.getByTestId("order-number")).toContainText("#");
  // The bill's head: no number while the payment is awaited, and the order's own under the stamp PAID (DAN-211, text 78).
  const said = await head();
  expect(said).toContain(`${shop.name} · Number given once paid`);
  expect(said.at(-1)).toBe(`${shop.name} · Order ${await page.getByTestId("order-number").textContent()}`);
  // Paid online: the bill says so, and no line says how it is to be paid (DAN-101).
  await expect(status).toHaveAttribute("data-payment", "paid");
  await expect(page.getByTestId("bill-payment")).toContainText("Paid");
  await expect(page.getByTestId("order-payment")).toHaveCount(0);
  await expect(page.getByTestId("card-payment")).toHaveCount(0);

  // Sent without a name or phone (DAN-165): they are added here, after, and the shop has them at once.
  const number = Number((await page.getByTestId("order-number").textContent())?.replace("#", ""));
  expect(await orderNumbered(request, number)).toMatchObject({ customerName: "", phone: "" });
  const mine = page.getByTestId("my-details");
  await expect(mine).toHaveAttribute("data-given", "no");
  await expect(mine).toContainText("Add your name and phone");
  // Checked before it goes: a phone too short to call.
  await mine.getByLabel("Name").fill("Sam Lee");
  await mine.getByLabel("Phone number").fill("12345");
  await mine.getByTestId("my-details-save").click();
  await expect(mine.getByText("Enter a phone number the shop can call.")).toBeVisible();
  await mine.getByLabel("Phone number").fill("07700 900123");
  await mine.getByTestId("my-details-save").click();
  await expect(mine).toHaveAttribute("data-given", "yes");
  await expect(mine.getByTestId("my-details-shown")).toContainText("Sam Lee");
  await expect(mine.getByTestId("my-details-saved")).toHaveText("Details saved. The shop can see them now.");
  expect(await orderNumbered(request, number)).toMatchObject({ customerName: "Sam Lee", phone: "07700 900123" });
  await mine.screenshot({ path: test.info().outputPath("my-details-given.png") });
  // Changed: the form comes back with what was given.
  await mine.getByTestId("my-details-change").click();
  await expect(mine.getByLabel("Name")).toHaveValue("Sam Lee");
  await mine.getByLabel("Phone number").fill("07700 900456");
  await mine.getByTestId("my-details-save").click();
  await expect(mine.getByTestId("my-details-shown")).toContainText("07700 900456");
  expect(await orderNumbered(request, number)).toMatchObject({ customerName: "Sam Lee", phone: "07700 900456" });
  // Once the order is finished, the card goes: its details can no longer be changed.
  const { id } = await orderNumbered(request, number);
  for (const next of ["preparing", "ready", "completed"] as const) await move(request, id, next);
  await expect(status).toHaveAttribute("data-status", "completed", { timeout: 10_000 });
  await expect(mine).toHaveCount(0);
});

test("a card order the shop turns down: the customer is told it could not be taken, and follows the refund until Stripe makes it (DAN-131)", async ({ page, request }) => {
  // The cloud refunds a cancelled order every ten seconds.
  test.setTimeout(120_000);
  // Stripe holds this shop's refunds as pending for now, as when its balance is short.
  await request.post(`${fakeStripe}/__refunds/pending?account=${shop.account}`);
  try {
    await freshMenu(page);
    await checkout(page, "card", `Turned down ${Date.now()}`);
    await cardAsked(page);
    await cardPaid(request, shop);
    const status = page.getByTestId("order-status");
    await expect(status).toHaveAttribute("data-status", "new", { timeout: 15_000 });

    // The shop turns it down from the ticket; the page follows live.
    await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });
    const { id } = await orderNumbered(request, Number((await page.getByTestId("order-number").textContent())?.replace("#", "")));
    await call(request, "mutation($id: ID!) { rejectOrder(id: $id) { id } }", { id });
    await expect(status).toHaveAttribute("data-status", "cancelled", { timeout: 15_000 });
    await expect(page.getByTestId("order-message")).toHaveText("Sorry, the shop could not take your order this time.");
    const refund = page.getByTestId("order-refund");
    await expect(refund).toHaveAttribute("data-refund", "pending", { timeout: 30_000 });
    await expect(refund).toHaveText("£19.60 is being refunded to your card. The refund is still on its way, which can take a few days.");

    // Stripe makes it: its notice reaches the cloud, and the page says so.
    await refundSettled(request, shop, "succeeded");
    await expect(refund).toHaveAttribute("data-refund", "refunded", { timeout: 15_000 });
    await expect(refund).toHaveText("£19.60 has been refunded to your card. It can take a few days to show.");
  } finally {
    await request.post(`${fakeStripe}/__refunds/ok?account=${shop.account}`);
  }
});

test("an order paid in the customer's bank app says so on its bill, and never says card, refunded too (DAN-244)", async ({ page, request }) => {
  // The cloud refunds a cancelled order every ten seconds.
  test.setTimeout(120_000);
  await request.post(`${fakeStripe}/__way?account=${shop.account}&as=pay_by_bank`);
  try {
    await ownCaller(page);
    await freshMenu(page);
    await checkout(page, "card", `Bank app ${Date.now()}`);
    await cardAsked(page);
    await cardPaid(request, shop);
    const status = page.getByTestId("order-status");
    await expect(status).toHaveAttribute("data-status", "new", { timeout: 15_000 });
    const payment = page.getByTestId("bill-payment");
    await expect(payment).toContainText("Paid by bank app");
    await expect(payment).not.toContainText(/card/i);
    await payment.screenshot({ path: test.info().outputPath("paid-by-bank-app.png") });

    await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });
    const { id } = await orderNumbered(request, Number((await page.getByTestId("order-number").textContent())?.replace("#", "")));
    await call(request, "mutation($id: ID!) { cancelOrder(id: $id) { id } }", { id });
    await expect(page.getByTestId("order-refund")).toHaveAttribute("data-refund", "refunded", { timeout: 30_000 });
    await expect(page.getByTestId("order-refund")).toHaveText("£19.60 has been refunded. It can take a few days to show.");
    await expect(payment).toContainText("Refunded");
    await expect(payment).not.toContainText(/card/i);
  } finally {
    await request.post(`${fakeStripe}/__way?account=${shop.account}&as=card`);
  }
});

test("a table's card joins the table, its order is brought there, and the table closes once paid (DAN-130)", async ({ page, request }) => {
  // One way of service (DAN-89): the shop changes to table service for this test, and back.
  await call(request, "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", { s: serving("table") });
  try {
    // The owner lays out the table; it gets its card's code.
    const laid = await call<{ saveFloorPlan: { tables: { id: string; name: string }[] } }>(
      request,
      "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id name } } }",
      { p: { areas: [], tables: [{ id: `tpatio${Date.now()}`, name: "Patio 2", areaId: null }] } },
    );
    const tableId = laid.saveFloorPlan.tables[0].id;
    const codes = await call<{ tableCodes: { tableId: string; code: string }[] }>(request, "{ tableCodes { tableId code } }");
    const code = codes.tableCodes.find((entry) => entry.tableId === tableId)!.code;

    // A typed `?table=` orders nothing at a table: it says to scan the code.
    await freshMenu(page, `${site()}?table=Patio%202`);
    await expect(page.getByTestId("table-notice")).toHaveAttribute("data-notice", "old_link");
    await expect(page.getByTestId("ordering-for")).not.toContainText("Patio 2");

    // The card: the phone joins the table and goes on to the menu, whose address carries the table's key, never its name.
    await page.goto(`${site()}/t/${code}`);
    await expect(page).toHaveURL(new RegExp(`/${shop.address}/?\\?t=${tableId}&k=[0-9a-f]{64}$`));
    await expect(page.getByTestId("ordering-for")).toHaveText(/Eat in · Table Patio 2/);
    await expect(page.getByTestId("table-notice")).toHaveCount(0);
    const sent = page.waitForRequest((asked) => asked.url().includes("/graphql") && (asked.postData() ?? "").includes("placeOrder"));
    // Brought to the table: no details asked for, even paying at the counter (DAN-165).
    await checkout(page, "at_shop", `Table ${Date.now()}`, false);
    const input = (JSON.parse((await sent).postData()!) as { variables: { input: { table: string | null; tableToken?: string } } }).variables.input;
    expect(input.table).toBeNull();
    expect(input.tableToken).toMatch(/^[0-9a-f]{64}$/);
    await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("order-table")).toContainText("Patio 2");
    await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });
    const number = Number((await page.getByTestId("order-number").textContent())?.replace("#", ""));
    const placed = await orderNumbered(request, number);
    expect(placed).toMatchObject({ fulfilment: "eat_in", table: "Patio 2" });
    // A table that pays at the counter pays at the end (DAN-239): the shop starts it as it is, and it says when to pay.
    const status = page.getByTestId("order-status");
    await expect(page.getByTestId("order-message")).toHaveText("Sent. Waiting for the shop to accept it.");
    await expect(page.getByTestId("pay-at-counter")).toHaveText(/^Pay at the counter before you leave\s*£\d+\.\d{2}$/);
    for (const [next, words] of [["preparing", "being prepared"], ["ready", "on its way to your table"], ["completed", "Served"]] as const) {
      await move(request, placed.id, next);
      await expect(page.getByTestId("order-message")).toContainText(words, { timeout: 5000 });
      await expect(page.getByTestId("pay-at-counter")).toBeVisible();
      await expect(status).toHaveAttribute("data-payment", "due");
    }
    // Served, and then paid on the way out: the page, still open, hears it.
    await call(request, "mutation($id: ID!) { markOrderPaid(id: $id) { id } }", { id: placed.id });
    await expect(status).toHaveAttribute("data-payment", "paid", { timeout: 5000 });
    await expect(page.getByTestId("pay-at-counter")).toHaveCount(0);
    await expect(page.getByTestId("bill-payment")).toContainText("Paid at the shop");

    // Staff close the table: the phone is no longer at it, and the menu says so.
    await call(request, "mutation($t: String!) { closeTable(tableId: $t) }", { t: tableId });
    await page.goto(site());
    await expect(page.getByTestId("table-notice")).toHaveAttribute("data-notice", "closed", { timeout: 10_000 });
    await expect(page.getByTestId("table-notice")).toContainText("This table is closed. Scan the code on your table to order again.");
  } finally {
    await call(request, "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", { s: serving("collection") });
  }
});

test("at a table the order goes to the kitchen without the details, even paying at the counter, and they are added after (RK, 17 Dec 2026, DAN-165)", async ({ page, request }) => {
  await call(request, "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", { s: serving("table") });
  // The owner has tables pay before the shop starts (DAN-239).
  await tablePaysAtEnd(request, false);
  try {
    const laid = await call<{ saveFloorPlan: { tables: { id: string; name: string }[] } }>(
      request,
      "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id name } } }",
      { p: { areas: [], tables: [{ id: `twindow${Date.now()}`, name: "Window 7", areaId: null }] } },
    );
    const tableId = laid.saveFloorPlan.tables[0].id;
    const codes = await call<{ tableCodes: { tableId: string; code: string }[] }>(request, "{ tableCodes { tableId code } }");
    const code = codes.tableCodes.find((entry) => entry.tableId === tableId)!.code;
    await ownCaller(page);
    await freshMenu(page);
    await page.goto(`${site()}/t/${code}`);
    await expect(page.getByTestId("ordering-for")).toHaveText(/Eat in · Table Window 7/);
    await page.getByRole("button", { name: /^Add: 81 / }).click();
    await page.getByTestId("basket-bar").click();

    // A note for the shop, then paying at the counter. Return in the note sends nothing.
    await toCheck(page);
    await page.getByTestId("add-note").click();
    await page.getByLabel("Note for the shop").fill("No onions please");
    await page.getByLabel("Note for the shop").press("Enter");
    await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "check");
    await toPay(page, { payWith: "at_shop" });
    await expect(page.getByTestId("checkout-step")).toContainText("Pay at the counter after you order. The shop starts your order once you have paid.");

    // The order is brought to the table, so no details are asked for: only to send it.
    await expect(page.getByTestId("checkout-details")).toHaveCount(0);
    await expect(page.getByTestId("details-later")).toBeVisible();
    const head = await readHead(page);
    const sent = page.waitForRequest((asked) => asked.url().includes("/graphql") && (asked.postData() ?? "").includes("placeOrder"));
    await page.getByTestId("send-order").click();
    const input = (JSON.parse((await sent).postData()!) as { variables: { input: { customerName: string; phone: string; payWith: string; tableToken?: string } } }).variables.input;
    expect(input).toMatchObject({ customerName: "", phone: "", payWith: "at_shop", notes: "No onions please" });
    expect(input.tableToken).toMatch(/^[0-9a-f]{64}$/);
    await expect(page.getByTestId("order-table")).toContainText("Window 7", { timeout: 10_000 });
    await expect(page.getByTestId("order-message")).toHaveText("Sent. The shop starts it once you have paid.");
    await expect(page.getByTestId("pay-at-counter")).toHaveText(/^Pay at the counter\s*£3\.90$/);
    await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });
    const number = Number((await page.getByTestId("order-number").textContent())?.replace("#", ""));
    expect(await orderNumbered(request, number)).toMatchObject({ fulfilment: "eat_in", table: "Window 7", customerName: "" });
    // The bill said the number as soon as the order was sent (DAN-211, text 78).
    expect((await head()).at(-1)).toBe(`${shop.name} · Order ${orderLabel(number)}`);
    // Added on the order page while it is still to pay at the counter: the shop's ticket has them.
    const mine = page.getByTestId("my-details");
    await mine.getByLabel("Name").fill("Window guest");
    await mine.getByLabel("Phone number").fill("07700 900789");
    await mine.getByTestId("my-details-save").click();
    await expect(mine.getByTestId("my-details-shown")).toContainText("Window guest");
    expect(await orderNumbered(request, number)).toMatchObject({ customerName: "Window guest", phone: "07700 900789" });
    await call(request, "mutation($t: String!) { closeTable(tableId: $t) }", { t: tableId });
  } finally {
    await tablePaysAtEnd(request, true);
    await backToCollection(request);
  }
});

test("an order's page notices that the shop now wants the money first, with no reload (DAN-211, text 71)", async ({ page, request }) => {
  const { tableId, code } = await layTable(request, "Nook 3");
  try {
    await ownCaller(page);
    // How often the page has read the shop, and whether the next reading is to fail.
    let reads = 0;
    let lose = false;
    await page.route(`${cloud}/graphql**`, async (route) => {
      if (!(route.request().postData() ?? "").includes("query Shop ")) return route.fallback();
      reads += 1;
      if (!lose) return route.fallback();
      lose = false;
      await route.abort("connectionreset");
    });
    await page.clock.install();
    await freshMenu(page);
    await page.goto(`${site()}/t/${code}`);
    await expect(page.getByTestId("ordering-for")).toHaveText(/Eat in · Table Nook 3/);
    await page.getByRole("button", { name: /^Add: 81 / }).click();
    await page.getByTestId("basket-bar").click();
    await toPay(page, { payWith: "at_shop" });
    await page.getByTestId("send-order").click();
    const message = page.getByTestId("order-message");
    const toPayLine = page.getByTestId("pay-at-counter");
    const AT_END = /^Pay at the counter before you leave\s*£3\.90$/;
    const FIRST = /^Pay at the counter\s*£3\.90$/;
    await expect(message).toHaveText("Sent. Waiting for the shop to accept it.", { timeout: 10_000 });
    await expect(toPayLine).toHaveText(AT_END);
    await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });
    const number = Number((await page.getByTestId("order-number").textContent())?.replace("#", ""));

    // The owner switches it off during service. A reading that fails changes nothing, and the next one is a minute later.
    await tablePaysAtEnd(request, false);
    lose = true;
    const before = reads;
    await page.clock.fastForward("01:00");
    await expect.poll(() => reads).toBe(before + 1);
    await expect(message).toHaveText("Sent. Waiting for the shop to accept it.");
    await expect(toPayLine).toHaveText(AT_END);
    await page.clock.fastForward("01:00");
    await expect(message).toHaveText("Sent. The shop starts it once you have paid.");
    await expect(toPayLine).toHaveText(FIRST);

    // Out of sight nothing is read; on coming back it is read at once, and once.
    const visibility = (state: "hidden" | "visible") =>
      page.evaluate((to) => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => to });
        document.dispatchEvent(new Event("visibilitychange"));
      }, state);
    await visibility("hidden");
    await tablePaysAtEnd(request, true);
    const away = reads;
    await page.clock.fastForward("02:00");
    await page.waitForTimeout(500);
    expect(reads).toBe(away);
    await visibility("visible");
    await expect(message).toHaveText("Sent. Waiting for the shop to accept it.");
    await expect(toPayLine).toHaveText(AT_END);
    expect(reads).toBe(away + 1);

    // Accepted, the order's page stops reading the shop for this.
    await move(request, (await orderNumbered(request, number)).id, "preparing");
    await expect(page.getByTestId("order-status")).toHaveAttribute("data-status", "preparing", { timeout: 10_000 });
    const accepted = reads;
    await page.clock.fastForward("02:00");
    // Coming back still reads the shop once, as on every page (DAN-277).
    await visibility("visible");
    await page.waitForTimeout(500);
    expect(reads).toBe(accepted + 1);
    await call(request, "mutation($t: String!) { closeTable(tableId: $t) }", { t: tableId });
  } finally {
    await tablePaysAtEnd(request, true);
    await backToCollection(request);
  }
});

test("an order whose answer is lost is sent again, after a reload too, and the shop has it once (DAN-257)", async ({ page, request }) => {
  const caller = await ownCaller(page);
  await freshMenu(page);
  const sent = await loseAnswers(page, caller, 2);
  // The page asks about the order by itself (DAN-211, text 76): the question is lost too, so that it is the press that finds it.
  await page.route(`${cloud}/graphql**`, (route) => ((route.request().postData() ?? "").includes("sentOrder(") ? route.abort("connectionreset") : route.fallback()));
  const name = `Lost ${Date.now()}`;
  const phone = `7700 9${String(Date.now()).slice(-5)}`;
  const mine = async () => (await call<{ orders: { number: number; customerName: string }[] }>(request, "{ orders { number customerName } }")).orders.filter((order) => order.customerName === name);
  await page.getByRole("button", { name: /^Add: 81 / }).click();
  await page.getByTestId("basket-bar").click();
  await toPay(page, { payWith: "at_shop", name, phone: `0${phone}` });
  const send = page.getByTestId("send-order");
  // Pressed twice: the shop has the order, and the page can only say that it heard nothing.
  for (const tries of [1, 2]) {
    await send.click();
    await expect.poll(() => sent.length).toBe(tries);
    await expect(page.getByText("We could not hear back from the shop.")).toBeVisible();
    await expect(send).toBeEnabled();
    expect(await mine()).toHaveLength(1);
  }
  // Loaded again: the basket is as it was, and the name and phone are typed again, the number with its +44.
  await page.reload();
  await page.getByTestId("basket-bar").click();
  await toPay(page, { payWith: "at_shop", name, phone: `+44 ${phone}` });
  await send.click();
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 10_000 });
  const placed = await mine();
  expect(placed).toHaveLength(1);
  await expect(page.getByTestId("order-number")).toHaveText(orderLabel(placed[0].number));
  // One key for one order, and gone from the phone once the shop has answered: the same dishes again are a new order.
  expect(sent).toHaveLength(3);
  expect(sent[0].sendKey).toMatch(/^[0-9a-f]{32}-[0-9a-f]{14}$/);
  expect(new Set(sent.map((each) => each.sendKey)).size).toBe(1);
  expect(await page.evaluate((key) => localStorage.getItem(key), `dan.send:${shop.address}`)).toBeNull();
});

for (const [language, gone, old] of [
  ["en", "This card no longer works. Ask a member of staff.", "This code no longer works. Scan the code on your table again."],
  ["zh", "這張卡已失效，請向員工查詢。", "這個二維碼已失效。請再掃描枱上的二維碼。"],
]) {
  test(`a card whose table is off the floor plan sends the guest to the staff, and an unknown code keeps its words (${language}) (DAN-211, text 32)`, async ({ page, request }) => {
    await layTable(request, `Gone ${language}`);
    try {
      await ownCaller(page);
      await page.setViewportSize({ width: 320, height: 568 });
      const notice = page.getByTestId("table-notice");
      const says = async (words: string) => {
        await page.goto(`/${shop.address}/t/zzzz9999`);
        await expect(notice).toBeVisible();
        if (language === "zh") await page.getByRole("button", { name: "中文", exact: true }).first().click();
        await expect(notice).toContainText(words);
        await expect(page.getByTestId("table-retry")).toHaveCount(0);
      };
      // The cloud as it is today.
      await says(old);
      // The cloud that tells the two apart, stood in for.
      await page.route(`${cloud}/graphql**`, (route) =>
        (route.request().postData() ?? "").includes("joinTable(")
          ? route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: { data: null, errors: [{ message: "", extensions: { code: "table_gone" } }] } })
          : route.fallback(),
      );
      await says(gone);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
      await page.screenshot({ path: test.info().outputPath("gone.png") });
    } finally {
      await backToCollection(request);
    }
  });
}

test("beside the menu, a press on the bill's button counts though the button moves under it, once, and one taken off the button does not (DAN-211, text 44)", async ({ page }) => {
  await ownCaller(page);
  await freshMenu(page);
  await page.getByRole("button", { name: /^Add: 81 / }).click();
  await page.getByTestId("basket-bar").click();
  const step = page.getByTestId("checkout-step");
  // A refusal opening above the button moves it as much, as the bill grows: here by hand, so that it is always while it is pressed.
  const push = (by: number) => page.getByTestId("bill").evaluate((bill, px) => void (bill.style.marginTop = `${px}px`), by);
  await pressDown(page, "checkout-next");
  await push(70);
  await page.waitForTimeout(120);
  await page.mouse.up();
  await expect(step).toHaveAttribute("data-step", "check");
  await page.waitForTimeout(500);
  await expect(step).toHaveAttribute("data-step", "check");

  await page.getByTestId("checkout-back").click();
  await expect(step).toHaveAttribute("data-step", "order");
  await page.waitForTimeout(500);
  const at = await pressDown(page, "checkout-next");
  await page.mouse.move(at.x + at.width / 2, at.y - 120);
  await page.mouse.up();
  await page.waitForTimeout(500);
  await expect(step).toHaveAttribute("data-step", "order");
  await push(0);

  // On Pay it sends one order, and asks for one payment, however long the shop's answer takes.
  await toPay(page);
  let orders = 0;
  let answer = () => {};
  const held = new Promise<void>((done) => (answer = done));
  await page.route(`${cloud}/graphql**`, async (route) => {
    if (!(route.request().postData() ?? "").includes("placeOrder")) return route.fallback();
    orders += 1;
    await held;
    return route.fallback();
  });
  // A press in the first half second of the step is not taken (DAN-263).
  await expect(page.getByTestId("send-order")).toHaveCSS("pointer-events", "auto");
  await pressDown(page, "send-order");
  await push(70);
  await page.waitForTimeout(120);
  await page.mouse.up();
  await expect(page.getByTestId("send-order")).toHaveAttribute("data-state", "busy");
  await page.waitForTimeout(500);
  expect(orders).toBe(1);
  // Pressed again meanwhile, where it is now.
  const busy = (await page.getByTestId("send-order").boundingBox())!;
  await page.mouse.click(busy.x + busy.width / 2, busy.y + busy.height / 2);
  await page.waitForTimeout(500);
  expect(orders).toBe(1);
  answer();
  await cardAsked(page);
  await page.waitForTimeout(500);
  expect(orders).toBe(1);
});

test("a table's order whose answer is lost opens by itself, as the table's cart has gone to the shop (DAN-257)", async ({ page, request }) => {
  const { tableId, code } = await layTable(request, "Snug 4");
  try {
    const caller = await ownCaller(page);
    // On a phone, where the bill goes down when its cart empties.
    await page.setViewportSize({ width: 390, height: 844 });
    await freshMenu(page);
    await page.goto(`${site()}/t/${code}`);
    await expect(page.getByTestId("ordering-for")).toHaveText(/Eat in · Table Snug 4/);
    const sent = await loseAnswers(page, caller);
    await page.getByRole("button", { name: /^Add: 81 / }).click();
    await page.getByTestId("basket-bar").click();
    await toPay(page, { payWith: "at_shop" });
    // A table that pays at the counter pays at the end (DAN-239).
    await expect(page.getByTestId("checkout-step")).toContainText("Pay at the counter before you leave.");
    await page.getByTestId("send-order").click();
    // Pressed once: the page asks about it by itself, and the bill goes to the shop with its stamp.
    await page.locator('[data-testid="bill-stamp"][data-kind="sent"]').waitFor({ timeout: 15_000 });
    await expect(page.getByTestId("order-table")).toContainText("Snug 4", { timeout: 10_000 });
    const { orders } = await call<{ orders: { number: number; table: string | null }[] }>(request, "{ orders { number table } }");
    const here = orders.filter((order) => order.table === "Snug 4");
    expect(here).toHaveLength(1);
    await expect(page.getByTestId("order-number")).toHaveText(orderLabel(here[0].number));
    expect(sent).toHaveLength(2);
    expect(sent[0].tableCart!.sendKey).toMatch(/^[0-9a-f]{32}-[0-9a-f]{14}$/);
    expect(sent[1].tableCart).toEqual(sent[0].tableCart);
    await call(request, "mutation($t: String!) { closeTable(tableId: $t) }", { t: tableId });
  } finally {
    await backToCollection(request);
  }
});

for (const [language, order, awaited] of [
  ["EN", "Order", "Number given once paid"],
  ["中文", "訂單", "付款後會有號碼"],
] as const) {
  test(`an order to pay at the counter shows its number on the bill as soon as it is sent (${language}) (DAN-211, text 78)`, async ({ page }) => {
    await ownCaller(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await freshMenu(page);
    await page.getByRole("button", { name: language, exact: true }).click();
    await page.getByTestId("add-81").click();
    await page.getByTestId("basket-bar").click();
    await toCheck(page);
    await page.getByTestId("pay-at_shop").click();
    await page.locator("#name").fill("Tom Baker");
    await page.locator("#phone").fill(`07700 9${String(Date.now()).slice(-5)}`);
    const head = await readHead(page);
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 10_000 });
    const said = await head();
    expect(said.at(-1)).toBe(`${shop.name} · ${order} ${await page.getByTestId("order-number").textContent()}`);
    expect(said.join()).not.toContain(awaited);
  });
}
