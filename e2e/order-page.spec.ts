import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { cardPaid, cloud, cloudShopOn, cloudShopSkip, fakeStripe, makeCloudShop, owner, refundSettled, serving, standInStripe, type CloudShop } from "./cloud-shop";
import { spills } from "./spills";

/**
 * The order's page on a small phone, in every state an order goes through
 * (RK, 21 Dec 2026, DAN-182): nothing that can be read runs out of the box it
 * sits in, or off the page, at 320px and 360px wide, in English and Chinese.
 * And a turned-down order shows the way to call the shop.
 *
 * Orders are placed as the site places them (the cloud's own API, from the
 * site's address) and moved on as the owner moves them, on a shop of the
 * spec's own in a local Dan cloud (e2e/cloud-shop.ts). No real payment.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.setTimeout(120_000);

const WIDTHS = [320, 360];
const LANGUAGES = ["en", "zh"];
/** A long name and address, as real ones are. */
const NAME = "Bartholomew Featherstonehaugh";
const STREET = "Flat 12, Queensborough Terrace Mansions, 148 Northumberland Avenue";

let shop: CloudShop;
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "page");
  // The shop can be called, and shows about how long an order takes (DAN-58).
  await owner(request, shop.token, "mutation($p: ShopPatch!) { updateShop(patch: $p) { __typename } }", { p: { phone: "020 7946 0018" } });
  await owner(request, shop.token, "mutation { setShowWait(show: true) { showWait } }");
  await request.dispose();
});

const call = <T>(request: APIRequestContext, query: string, variables: Record<string, unknown> = {}) => owner<T>(request, shop.token, query, variables);
const settings = (request: APIRequestContext, s: Record<string, unknown>, b?: Record<string, string>) =>
  call(request, "mutation($s: OrderingSettingsInput!, $b: BankDetailsInput) { updateOrderingSettings(settings: $s, bank: $b) { __typename } }", { s, b });

let placedSoFar = 0;
/** An order placed as the ordering site places it. Its link, and its id once the shop has it. */
async function place(request: APIRequestContext, input: Record<string, unknown> = {}): Promise<{ token: string; number: number | null; clientSecret: string | null }> {
  const n = ++placedSoFar;
  const placed = await request.post(`${cloud}/graphql?shop=${shop.address}`, {
    // An address of its own for each: the cloud takes only so many orders from one.
    headers: { origin: "http://localhost:3001", "do-connecting-ip": `198.51.100.${n}` },
    data: {
      query: "mutation($i: PlaceOrderInput!) { placeOrder(input: $i) { token order { number clientSecret } } }",
      variables: { i: { customerName: NAME, phone: `07700 9${String(Date.now() + n).slice(-5)}`, notes: "", lines: [{ number: 81, qty: 1 }], payWith: "at_shop", allergensConfirmed: true, table: null, ...input } },
    },
  });
  const answer = (await placed.json()) as { data?: { placeOrder: { token: string; order: { number: number | null; clientSecret: string | null } } }; errors?: { message: string }[] };
  expect(answer.errors, JSON.stringify(answer.errors)).toBeUndefined();
  return { token: answer.data!.placeOrder.token, ...answer.data!.placeOrder.order };
}

/** The shop's order with this number: its id, for the owner's moves. */
async function idOf(request: APIRequestContext, number: number | null): Promise<string> {
  const { orders } = await call<{ orders: { id: string; number: number }[] }>(request, "{ orders { id number } }");
  return orders.find((order) => order.number === number)!.id;
}
const move = (request: APIRequestContext, id: string, status: string) => call(request, "mutation($id: ID!, $s: OrderStatus!) { updateOrder(id: $id, status: $s) { id } }", { id, s: status });
const paid = (request: APIRequestContext, id: string) => call(request, "mutation($id: ID!) { markOrderPaid(id: $id) { id } }", { id });

/** An order paid at the counter, waiting in the shop's queue. */
async function queued(request: APIRequestContext) {
  const order = await place(request);
  const id = await idOf(request, order.number);
  await paid(request, id);
  return { ...order, id };
}

/** The header's own language buttons. */
const speak = (page: Page, language: string) => page.getByRole("button", { name: language === "en" ? "EN" : "中文", exact: true }).click();

/** The page as it stands now, on each small phone and in each language: nothing spills. */
async function nothingSpills(page: Page, state: string) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 740 });
    for (const language of LANGUAGES) {
      await speak(page, language);
      await page.evaluate(() => document.fonts.ready);
      // (Polled: a word that has just changed is still easing to its place.)
      await expect.poll(() => spills(page), { message: `${state}, ${width}px wide, in ${language}`, timeout: 6_000 }).toEqual([]);
      // A picture of each state to look over, only when asked for: DAN_LOOK=<a folder>.
      if (process.env.DAN_LOOK && width === 360) {
        await page.screenshot({ path: `${process.env.DAN_LOOK}/${state.replace(/[^a-z0-9]+/gi, "-")}-${language}.png`, fullPage: true });
      }
    }
  }
  await speak(page, "en");
}

async function openOrder(page: Page, token: string) {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(`/${shop.address}/order/${token}`);
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
}
const status = (page: Page) => page.getByTestId("order-status");

test("an order on its way: to pay at the counter, in the queue, being prepared, ready, collected", async ({ page, request }) => {
  // Two orders before it in the queue.
  const first = await queued(request);
  const second = await queued(request);
  const mine = await place(request);
  const id = await idOf(request, mine.number);
  await openOrder(page, mine.token);
  await expect(page.getByTestId("pay-at-counter")).toBeVisible();
  await nothingSpills(page, "to pay at the counter");

  // Paid: it waits its turn. The shop has finished too few orders to tell the minutes, so the queue alone is shown.
  await paid(request, id);
  await expect(page.getByTestId("order-queue")).toContainText("2 orders ahead of yours", { timeout: 15_000 });
  await nothingSpills(page, "in the queue, two ahead");

  for (const before of [first, second]) for (const to of ["preparing", "ready", "completed"]) await move(request, before.id, to);
  await page.reload();
  await expect(page.getByTestId("order-queue")).toContainText("Yours is next", { timeout: 15_000 });
  await nothingSpills(page, "next in the queue");

  await move(request, id, "preparing");
  await expect(status(page)).toHaveAttribute("data-status", "preparing", { timeout: 15_000 });
  await nothingSpills(page, "being prepared");

  await move(request, id, "ready");
  await expect(page.getByTestId("order-ready")).toBeVisible({ timeout: 15_000 });
  await nothingSpills(page, "ready to collect");

  await move(request, id, "completed");
  await expect(status(page)).toHaveAttribute("data-status", "completed", { timeout: 15_000 });
  await nothingSpills(page, "collected");

  // Accepted before it is paid (DAN-239): it is being prepared, and still says to pay.
  const early = await place(request);
  await openOrder(page, early.token);
  const earlyId = await idOf(request, early.number);
  await move(request, earlyId, "preparing");
  await expect(status(page)).toHaveAttribute("data-status", "preparing", { timeout: 15_000 });
  await expect(page.getByTestId("pay-at-counter")).toHaveText(/^Pay at the counter\s*£3\.90$/);
  await nothingSpills(page, "being prepared, still to pay");
  await paid(request, earlyId);
  await expect(page.getByTestId("pay-at-counter")).toHaveCount(0, { timeout: 15_000 });
  for (const to of ["ready", "completed"]) await move(request, earlyId, to);

  // Enough orders finished: the shop can now say about when. The ring, the time, and the orders ahead.
  await queued(request);
  await queued(request);
  const later = await queued(request);
  await openOrder(page, later.token);
  await expect(page.getByTestId("order-wait")).toContainText("2 orders ahead of yours", { timeout: 15_000 });
  await nothingSpills(page, "with about how long, two ahead");
});

test("a card order: waiting to be paid, then turned down by the shop, with the way to call it, and each word on the refund", async ({ page, request }) => {
  await standInStripe(page);
  // Stripe holds this shop's refunds as pending for now, as when its balance is short.
  await request.post(`${fakeStripe}/__refunds/pending?account=${shop.account}`);
  try {
    const order = await place(request, { payWith: "card", customerName: "", phone: "" });
    await openOrder(page, order.token);
    await expect(status(page)).toHaveAttribute("data-status", "awaiting_payment");
    await expect(page.getByTestId("pay-button")).toBeVisible({ timeout: 15_000 });
    await nothingSpills(page, "a card order waiting to be paid");

    await cardPaid(request, shop);
    await expect(status(page)).toHaveAttribute("data-status", "new", { timeout: 15_000 });
    await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });
    await nothingSpills(page, "a paid card order, sent without a name");
    // On its way, there is nothing to call the shop about here.
    await expect(page.getByTestId("call-shop")).toHaveCount(0);

    // The shop turns it down: sorry, and under it the way to call the shop.
    const id = await idOf(request, Number((await page.getByTestId("order-number").textContent())?.replace("#", "")));
    await call(request, "mutation($id: ID!) { rejectOrder(id: $id) { id } }", { id });
    await expect(page.getByTestId("order-message")).toHaveText("Sorry, the shop could not take your order this time.", { timeout: 15_000 });
    const phone = page.getByTestId("call-shop");
    await expect(phone).toBeVisible();
    await expect(phone).toHaveAttribute("href", "tel:02079460018");
    await expect(phone).toHaveText("Call the shop: 020 7946 0018");
    // Under the sentence, in the same card, and big enough for a thumb.
    // (Polled: its space is still opening as the words change.)
    const under = async () => {
      const [sentence, link] = [(await page.getByTestId("order-message").boundingBox())!, (await phone.boundingBox())!];
      return link.y - (sentence.y + sentence.height);
    };
    await expect.poll(under, { timeout: 6_000 }).toBeGreaterThanOrEqual(-1);
    expect((await phone.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const refund = page.getByTestId("order-refund");
    await expect(refund).toHaveAttribute("data-refund", "pending", { timeout: 30_000 });
    await nothingSpills(page, "turned down, the refund still being sent");

    await refundSettled(request, shop, "failed");
    await expect(refund).toHaveAttribute("data-refund", "failed", { timeout: 15_000 });
    await nothingSpills(page, "turned down, the refund failed");
  } finally {
    await request.post(`${fakeStripe}/__refunds/ok?account=${shop.account}`);
  }
});

test("a bank transfer order: how to pay it, then not received", async ({ page, request }) => {
  const base = serving("collection");
  // Made-up details: a test shop's, never a real account. A long name, as a company's is.
  const bank = { accountName: "Golden Dragon Chinese Takeaway (Northumberland) Limited", sortCode: "123456", accountNumber: "12345678", referencePrefix: "GDNRTH" };
  await settings(request, { ...base, bankTransfer: true, payments: { ...base.payments, collection: { inPerson: true, card: true, bankTransfer: true } } }, bank);
  try {
    const order = await place(request, { payWith: "bank_transfer" });
    await openOrder(page, order.token);
    await expect(page.getByTestId("bank-transfer")).toBeVisible({ timeout: 15_000 });
    await nothingSpills(page, "a bank transfer waiting to be paid");

    // The shop says the money has not come: the order was not made, and the shop can be called.
    const { awaitingPayments } = await call<{ awaitingPayments: { id: string; customerName: string }[] }>(request, "{ awaitingPayments { id customerName } }");
    await call(request, "mutation($id: ID!) { rejectBankTransfer(id: $id) }", { id: awaitingPayments.find((waiting) => waiting.customerName === NAME)!.id });
    await expect(status(page)).toHaveAttribute("data-status", "rejected", { timeout: 15_000 });
    await expect(page.getByTestId("call-shop")).toHaveAttribute("href", "tel:02079460018");
    await nothingSpills(page, "a bank transfer not received");
  } finally {
    await settings(request, base);
  }
});

test("an order the shop cancels; and one with no phone number to call", async ({ page, request }) => {
  // (Cancelled while still new, an order counts as turned down: this one is already being made.)
  const order = await queued(request);
  await move(request, order.id, "preparing");
  await openOrder(page, order.token);
  await call(request, "mutation($id: ID!) { cancelOrder(id: $id) { id } }", { id: order.id });
  await expect(page.getByTestId("order-message")).toHaveText("The shop has cancelled this order.", { timeout: 15_000 });
  await expect(page.getByTestId("call-shop")).toHaveAttribute("href", "tel:02079460018");
  await nothingSpills(page, "cancelled by the shop");

  // A shop with no phone number: no way to call is offered, and nothing is left in its place.
  await call(request, "mutation($p: ShopPatch!) { updateShop(patch: $p) { __typename } }", { p: { phone: "" } });
  try {
    await page.reload();
    await expect(page.getByTestId("order-message")).toHaveText("The shop has cancelled this order.", { timeout: 15_000 });
    await expect(page.getByTestId("call-shop")).toHaveCount(0);
  } finally {
    await call(request, "mutation($p: ShopPatch!) { updateShop(patch: $p) { __typename } }", { p: { phone: "020 7946 0018" } });
  }
});

test("a delivery: its own words, and a long address", async ({ page, request }) => {
  await standInStripe(page);
  const base = serving("collection");
  // Delivery by the shop's own driver, paid by card.
  await settings(request, { ...base, delivery: true, deliveryFeePence: 250, deliveryMinimumPence: 0 });
  try {
    const order = await place(request, { payWith: "card", fulfilment: "delivery", address: STREET, postcode: "SW1A 2AA" });
    await cardPaid(request, shop);
    await openOrder(page, order.token);
    await expect(status(page)).toHaveAttribute("data-status", "new", { timeout: 15_000 });
    await expect(page.getByTestId("order-delivery")).toContainText(STREET);
    await nothingSpills(page, "a delivery, sent");
    const id = await idOf(request, Number((await page.getByTestId("order-number").textContent())?.replace("#", "")));
    for (const to of ["preparing", "ready"]) await move(request, id, to);
    await expect(status(page)).toHaveAttribute("data-status", "ready", { timeout: 15_000 });
    await nothingSpills(page, "a delivery on its way");
    // The tab and the line on the menu say that it is on its way, not that it waits to be collected (DAN-211, text 26).
    const number = (await page.getByTestId("order-number").textContent())!;
    await expect(page).toHaveTitle(`On its way · ${number}`);
    // A change of language on the open page: the tab goes on saying it, in the new one.
    await speak(page, "zh");
    await expect(page).toHaveTitle(`送餐中 · ${number}`);
    await speak(page, "en");
    await expect(page).toHaveTitle(`On its way · ${number}`);
    await page.goto(`/${shop.address}`);
    const strip = page.getByTestId("your-order");
    await expect(strip).toHaveAttribute("data-status", "ready", { timeout: 15_000 });
    for (const [language, words] of [["en", "On its way"], ["zh", "送餐中"]]) {
      await speak(page, language);
      await expect(strip.getByTestId("your-order-state")).toHaveText(words);
      await expect(strip.getByTestId("your-order-number")).toContainText(number);
      if (process.env.DAN_PICTURES) {
        await page.setViewportSize({ width: 320, height: 568 });
        await page.waitForTimeout(700);
        await page.screenshot({ path: `${process.env.DAN_PICTURES}/delivery-menu-320-${language}.png` });
        await page.setViewportSize({ width: 360, height: 740 });
      }
    }
    await speak(page, "en");
    await openOrder(page, order.token);
    await move(request, id, "completed");
    await expect(status(page)).toHaveAttribute("data-status", "completed", { timeout: 15_000 });
    await nothingSpills(page, "a delivery, delivered");
  } finally {
    await settings(request, base);
  }
});

test("an order to collect that is ready: the tab keeps saying so through a change of language, and has the page's own title again after (DAN-211, text 26)", async ({ page, request }) => {
  const order = await queued(request);
  await openOrder(page, order.token);
  const own = `${shop.name} · Your order`;
  await expect(page).toHaveTitle(own);
  for (const to of ["preparing", "ready"]) await move(request, order.id, to);
  await expect(status(page)).toHaveAttribute("data-status", "ready", { timeout: 15_000 });
  const number = (await page.getByTestId("order-number").textContent())!;
  await expect(page).toHaveTitle(`Ready · ${number}`);
  await speak(page, "zh");
  await expect(page).toHaveTitle(`已做好 · ${number}`);
  await speak(page, "en");
  await expect(page).toHaveTitle(`Ready · ${number}`);
  await move(request, order.id, "completed");
  await expect(status(page)).toHaveAttribute("data-status", "completed", { timeout: 15_000 });
  await expect(page).toHaveTitle(own);
});

// Brought to the table, so ready reads differently and shows no number to collect by.
test("a table's order: its own words, and in large text", async ({ page, request }) => {
  const base = serving("collection");
  await settings(request, serving("table"));
  try {
    const laid = await call<{ saveFloorPlan: { tables: { id: string }[] } }>(request, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id name } } }", {
      p: { areas: [], tables: [{ id: `tpage${Date.now()}`, name: "Terrace 12", areaId: null }] },
    });
    const tableId = laid.saveFloorPlan.tables[0].id;
    const { tableCodes } = await call<{ tableCodes: { tableId: string; code: string }[] }>(request, "{ tableCodes { tableId code } }");
    const joined = await request.post(`${cloud}/graphql?shop=${shop.address}`, {
      headers: { origin: "http://localhost:3001", "do-connecting-ip": "198.51.100.200" },
      data: { query: "mutation($c: String) { joinTable(code: $c) { token } }", variables: { c: tableCodes.find((entry) => entry.tableId === tableId)!.code } },
    });
    const seat = ((await joined.json()) as { data: { joinTable: { token: string } } }).data.joinTable.token;
    // The phone itself has scanned the table's code, as a guest's has: the header then offers large text.
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto(`/${shop.address}/t/${tableCodes.find((entry) => entry.tableId === tableId)!.code}`);
    await expect(page).toHaveURL(/[?&]k=[0-9a-f]{64}$/, { timeout: 15_000 });
    const order = await place(request, { tableToken: seat, customerName: "", phone: "" });
    const id = await idOf(request, order.number);
    await openOrder(page, order.token);
    await expect(page.getByTestId("order-table")).toContainText("Terrace 12");
    // It pays at the end (DAN-239).
    await expect(page.getByTestId("pay-at-counter")).toHaveText(/^Pay at the counter before you leave\s*£3\.90$/);
    await nothingSpills(page, "a table's order, to pay before they leave");
    for (const to of ["preparing", "ready"]) await move(request, id, to);
    await expect(page.getByTestId("order-ready")).toBeVisible({ timeout: 15_000 });
    await nothingSpills(page, "a table's order on its way");
    // At a table the header offers large text: the same holds with it on.
    await page.getByTestId("large-text").click();
    await expect(page.locator("html")).toHaveAttribute("data-large-text", "");
    await nothingSpills(page, "a table's order on its way, in large text");
    await page.getByTestId("large-text").click();
    await move(request, id, "completed");
    await expect(status(page)).toHaveAttribute("data-status", "completed", { timeout: 15_000 });
    await nothingSpills(page, "a table's order, served, to pay before they leave");
    await paid(request, id);
    await expect(page.getByTestId("pay-at-counter")).toHaveCount(0, { timeout: 15_000 });
    await nothingSpills(page, "a table's order, served and paid");
    await call(request, "mutation($t: String!) { closeTable(tableId: $t) }", { t: tableId });
  } finally {
    await settings(request, base);
  }
});

test("a customer whose bill a limit stops is not told it was sent a few times already (DAN-211, text 68)", async ({ page, request }) => {
  const origin = { "access-control-allow-origin": "*" };
  // A test cloud has no mail service, so it offers no email: the shop's answer is changed to offer it, and the send is
  // answered with the refusal the cloud gives at any of its three limits. No bill is emailed.
  await page.route(`${cloud}/graphql**`, async (route) => {
    const asked = route.request().postData() ?? "";
    if (asked.includes("emailBill(")) {
      return route.fulfill({ headers: origin, json: { data: null, errors: [{ message: "This bill has been sent a few times already.", extensions: { code: "rate_limited" } }] } });
    }
    if (!asked.includes("query Shop ")) return route.fallback();
    const answer = await route.fetch();
    const body = (await answer.json()) as { data?: { shop: { emailBills?: boolean } } };
    if (body.data) body.data.shop.emailBills = true;
    await route.fulfill({ response: answer, json: body });
  });
  const mine = await place(request);
  await openOrder(page, mine.token);
  await page.getByTestId("bill-email-open").click();
  const form = page.getByTestId("bill-email-form");
  await form.getByRole("textbox").fill("mei@e2e.example");
  await page.getByTestId("bill-send").click();
  await expect(form).toContainText("No more bills can be emailed just now. Save the receipt, or try again later.");
  await speak(page, "zh");
  await expect(form).toContainText("暫時未能再以電郵發送賬單。請儲存收據，或稍後再試。");
  await page.setViewportSize({ width: 320, height: 568 });
  for (const language of ["zh", "en"]) {
    await speak(page, language);
    await expect.poll(() => spills(page), { message: `the bill not sent, 320px wide, in ${language}`, timeout: 6_000 }).toEqual([]);
    if (process.env.DAN_PICTURES) {
      await form.scrollIntoViewIfNeeded();
      await page.waitForTimeout(700);
      await page.screenshot({ path: `${process.env.DAN_PICTURES}/bill-limited-320-${language}.png` });
    }
  }
});
