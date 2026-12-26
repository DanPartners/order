import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { toPay } from "./checkout";
import { cardPaid, cloud, cloudShopOn, cloudCommand, cloudShopSkip, fakeSquare, makeCloudShop, onSquare, owner, serving, SQUARE_STUB, standInStripe, type CloudShop } from "./cloud-shop";
import { spills } from "./spills";

/**
 * What the order's page says of money once an order is paid (DAN-273): what
 * the shop changed since, with what is due either way, and what goes back once
 * it is cancelled. Orders are placed, changed, settled and called off through
 * the cloud as the site and the owner do it, on shops of the spec's own: the
 * card through the stand-in Stripe or Square, never a real payment.
 *
 * With DAN_PICTURES=<folder>, each state is saved at 390 and 320 wide in both
 * languages, at a shop with a phone number and with none.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.describe.configure({ mode: "serial" });
test.setTimeout(150_000);

const PHONE = "020 7946 0018";
let shop: CloudShop;
/** The shop made ready: it can be called, takes bank transfers, and has a dish that costs nothing. */
async function ready(request: APIRequestContext, made: CloudShop) {
  const base = serving("collection");
  await owner(request, made.token, "mutation($p: ShopPatch!) { updateShop(patch: $p) { __typename } }", { p: { phone: PHONE } });
  // Made-up details: a test shop's, never a real account.
  await owner(request, made.token, "mutation($s: OrderingSettingsInput!, $b: BankDetailsInput) { updateOrderingSettings(settings: $s, bank: $b) { __typename } }", {
    s: { ...base, bankTransfer: true, payments: { ...base.payments, collection: { inPerson: true, card: true, bankTransfer: true } } },
    b: { accountName: "Golden Dragon Test", sortCode: "123456", accountNumber: "12345678", referencePrefix: "PAID" },
  });
  const { catalog } = await owner<{ catalog: { categories: { id: string }[] } }>(request, made.token, "{ catalog { categories { id } } }");
  await owner(request, made.token, "mutation($i: NewItem!) { createItem(input: $i) { id } }", {
    i: { number: 96, nameEn: "Prawn crackers on the house", nameZh: "送蝦片", pricePence: 0, allergens: [], categoryId: catalog.categories[0].id },
  });
}

test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "paid");
  await ready(request, shop);
  await request.dispose();
});

test.beforeEach(async ({ page }) => {
  await standInStripe(page);
  await page.setViewportSize({ width: 390, height: 844 });
});

const RICE = 81;
const ROLLS = 2;
const FREE = 96;
type Line = { number: number; qty: number };

let placedSoFar = 0;
/** An order placed as the ordering site places it, and the shop's own id for it where it has one yet. */
async function place(request: APIRequestContext, payWith: string, lines: Line[], promoCode?: string) {
  const n = ++placedSoFar;
  const name = `Sam ${n} ${Date.now()}`;
  const placed = await request.post(`${cloud}/graphql?shop=${shop.address}`, {
    // An address of its own for each: the cloud takes only so many orders from one.
    headers: { origin: "http://localhost:3001", "do-connecting-ip": `198.51.100.${n}` },
    data: {
      query: "mutation($i: PlaceOrderInput!) { placeOrder(input: $i) { token order { number } } }",
      variables: { i: { customerName: name, phone: `07700 9${String(Date.now() + n).slice(-5)}`, notes: "", lines, payWith, promoCode, allergensConfirmed: true, table: null } },
    },
  });
  const answer = (await placed.json()) as { data?: { placeOrder: { token: string; order: { number: number | null } } }; errors?: { message: string }[] };
  expect(answer.errors, JSON.stringify(answer.errors)).toBeUndefined();
  return { token: answer.data!.placeOrder.token, number: answer.data!.placeOrder.order.number, name };
}

const call = <T>(request: APIRequestContext, query: string, variables: Record<string, unknown> = {}) => owner<T>(request, shop.token, query, variables);
async function idOf(request: APIRequestContext, number: number | null): Promise<string> {
  const { orders } = await call<{ orders: { id: string; number: number }[] }>(request, "{ orders { id number } }");
  return orders.find((order) => order.number === number)!.id;
}
const edit = (request: APIRequestContext, id: string, input: Record<string, unknown>) => call(request, "mutation($id: ID!, $i: OrderEditInput!) { editOrder(id: $id, input: $i) { id } }", { id, i: input });
const settle = (request: APIRequestContext, id: string, pence: number) => call(request, "mutation($id: ID!, $d: Int!) { settleDifference(id: $id, differencePence: $d) { id } }", { id, d: pence });
const cancel = (request: APIRequestContext, id: string) => call(request, "mutation($id: ID!) { cancelOrder(id: $id) { id } }", { id });
const move = (request: APIRequestContext, id: string, status: string) => call(request, "mutation($id: ID!, $s: OrderStatus!) { updateOrder(id: $id, status: $s) { id } }", { id, s: status });
const phoneIs = (request: APIRequestContext, phone: string) => call(request, "mutation($p: ShopPatch!) { updateShop(patch: $p) { __typename } }", { p: { phone } });

async function open(page: Page, token: string) {
  await page.goto(`/${shop.address}/order/${token}`);
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
}

/** A paid counter order, already being prepared: cancelled from there it is cancelled, not turned down. */
async function paidAtCounter(request: APIRequestContext, lines: Line[]) {
  const order = await place(request, "at_shop", lines);
  const id = await idOf(request, order.number);
  await call(request, "mutation($id: ID!) { markOrderPaid(id: $id) { id } }", { id });
  await move(request, id, "preparing");
  return { ...order, id };
}

/** A card order paid through the stand-in Stripe, its page open. */
async function paidByCard(page: Page, request: APIRequestContext, lines: Line[]) {
  const order = await place(request, "card", lines);
  await open(page, order.token);
  await expect(page.getByTestId("pay-button")).toBeVisible({ timeout: 15_000 });
  await cardPaid(request, shop);
  await expect(page.getByTestId("order-status")).toHaveAttribute("data-status", "new", { timeout: 20_000 });
  await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });
  const id = await idOf(request, Number((await page.getByTestId("order-number").textContent())?.replace("#", "")));
  return { ...order, id };
}

async function paidByTransfer(request: APIRequestContext, lines: Line[]) {
  const order = await place(request, "bank_transfer", lines);
  const { awaitingPayments } = await call<{ awaitingPayments: { id: string; customerName: string }[] }>(request, "{ awaitingPayments { id customerName } }");
  const waiting = awaitingPayments.find((entry) => entry.customerName === order.name)!.id;
  // Paid, it is an order, with an id of its own.
  const { markBankTransferPaid } = await call<{ markBankTransferPaid: { id: string } }>(request, "mutation($id: ID!) { markBankTransferPaid(id: $id) { id } }", { id: waiting });
  return { ...order, id: markBankTransferPaid.id };
}

const speak = (page: Page, language: "en" | "zh") => page.getByRole("button", { name: language === "en" ? "EN" : "中文", exact: true }).click();

/**
 * The page as it stands, at a shop with a number and with none: nothing runs
 * out of its box on either phone in either language, and with no number
 * nothing says to call. Pictures are taken only when asked for.
 */
async function looked(page: Page, request: APIRequestContext, state: string) {
  for (const phone of [PHONE, ""]) {
    if (!phone) {
      await phoneIs(request, "");
      await page.reload();
      await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
    }
    for (const [width, height] of [[320, 568], [390, 844]]) {
      await page.setViewportSize({ width, height });
      for (const language of ["zh", "en"] as const) {
        await speak(page, language);
        await page.evaluate(() => document.fonts.ready);
        await expect.poll(() => spills(page), { message: `${state}, ${width}px wide, in ${language}`, timeout: 6_000 }).toEqual([]);
        if (!phone) await expect(page.getByTestId("order-status")).not.toContainText(/call the shop|call them|致電/i);
        if (process.env.DAN_PICTURES) {
          await page.waitForTimeout(600);
          await page.screenshot({ path: `${process.env.DAN_PICTURES}/${state}${phone ? "" : "-no-phone"}-${width}-${language}.png`, fullPage: true });
        }
      }
    }
  }
  await phoneIs(request, PHONE);
  await page.reload();
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
}

const due = (page: Page) => page.getByTestId("order-changes-due");
const amountPaid = (page: Page) => page.getByTestId("bill-payment");
const DUE_BACK = (sum: string) => `The shop changed your order. ${sum} is due back to you: ask the shop. If this is settled already, there is nothing more to do.`;
const TO_PAY = (sum: string) => `The shop changed your order. ${sum} is still to pay at the shop. If this is settled already, there is nothing more to do.`;

test("a paid card order changed down, then up: each sentence comes by itself and is read out once, and Settled takes the sum's line away", async ({ page, request }) => {
  const order = await paidByCard(page, request, [{ number: RICE, qty: 2 }]);
  const changes = page.getByTestId("order-changes");
  const said = page.getByTestId("order-changes-said");
  await expect(changes).toHaveCount(0);
  await expect(said).toHaveText("");
  // Kept to show that nothing below is from a page loaded again.
  await page.evaluate(() => ((window as unknown as { same: boolean }).same = true));

  await edit(request, order.id, { lines: [{ number: RICE, qty: 1 }] });
  await expect(changes).toBeVisible({ timeout: 15_000 });
  await expect(changes.getByTestId("order-change")).toContainText(/The shop changed this order at \d\d:\d\d:/);
  await expect(changes.getByRole("listitem")).toHaveText(["Egg fried rice: 2 changed to 1"]);
  await expect(page.getByTestId("order-changes-total")).toHaveText("You paid £7.80. The total is now £3.90.");
  await expect(changes).toContainText(`If you did not agree to this, call the shop: ${PHONE}.`);
  const tel = changes.getByRole("link", { name: PHONE });
  await expect(tel).toHaveAttribute("href", "tel:02079460018");
  await expect(due(page)).toHaveText(DUE_BACK("£3.90"));
  await expect(said).toHaveText(/^The shop changed this order at \d\d:\d\d: Egg fried rice: 2 changed to 1 You paid £7\.80\. The total is now £3\.90\. The shop changed your order\./);
  await expect(amountPaid(page)).toContainText("£7.80");
  expect(await page.evaluate(() => (window as unknown as { same?: boolean }).same)).toBe(true);
  await looked(page, request, "changed-due-back");
  // Loaded again, the change is there to be read, and is not announced over again.
  await expect(changes).toBeVisible();
  await expect(said).toHaveText("");

  await edit(request, order.id, { lines: [{ number: RICE, qty: 1 }, { number: ROLLS, qty: 2 }] });
  await expect(changes.getByTestId("order-change")).toHaveCount(2, { timeout: 15_000 });
  await expect(changes.getByTestId("order-change").nth(1).getByRole("listitem")).toHaveText(["Added: 2 × Mini vegetable spring rolls"]);
  await expect(page.getByTestId("order-changes-total")).toHaveText("You paid £7.80. The total is now £12.30.");
  await expect(due(page)).toHaveText(TO_PAY("£4.50"));
  await expect(said).toContainText("Added: 2 × Mini vegetable spring rolls");
  await expect(said).not.toContainText("2 changed to 1");
  await looked(page, request, "changed-twice");

  await speak(page, "zh");
  await expect(changes).toContainText("蛋炒飯：由 2 改為 1");
  await expect(changes).toContainText("新增：2 × 迷你菜春卷");
  await expect(changes).toContainText("你已支付 £7.80，現時總額為 £12.30。");
  await expect(due(page)).toHaveText("店舖已更改你的訂單，尚欠 £4.50，請在店舖付款。如已處理，毋須再作安排。");
  await speak(page, "en");

  await settle(request, order.id, 450);
  await expect(due(page)).toHaveCount(0, { timeout: 15_000 });
  await expect(changes.getByTestId("order-change")).toHaveCount(2);
  await expect(page.getByTestId("order-changes-total")).toHaveText("You paid £12.30. The total is now £12.30.");
  await expect(amountPaid(page)).toContainText("£12.30");
});

test("the line for a screen reader is emptied once what it said is no longer so, and a later change fills it again", async ({ page, request }) => {
  const order = await paidAtCounter(request, [{ number: RICE, qty: 1 }]);
  await open(page, order.token);
  const said = page.getByTestId("order-changes-said");
  await expect(page.getByTestId("order-changes")).toHaveCount(0);
  await edit(request, order.id, { lines: [{ number: RICE, qty: 2 }] });
  await expect(said).toContainText("£3.90 is still to pay", { timeout: 15_000 });

  await settle(request, order.id, 390);
  await expect(due(page)).toHaveCount(0, { timeout: 15_000 });
  await expect(said).toHaveText("");

  await edit(request, order.id, { lines: [{ number: RICE, qty: 3 }] });
  await expect(said).toContainText("Egg fried rice: 2 changed to 3", { timeout: 15_000 });
  await expect(said).toContainText("£3.90 is still to pay");
  await expect(said).not.toContainText("1 changed to 2");

  await cancel(request, order.id);
  await expect(page.getByTestId("order-changes")).toHaveCount(0, { timeout: 15_000 });
  await expect(said).toHaveText("");
});

test("on a page left open past midnight, yesterday's change gets its date: as the page comes back into view, and as a change arrives", async ({ page, request }) => {
  const order = await paidAtCounter(request, [{ number: RICE, qty: 1 }]);
  await open(page, order.token);
  await edit(request, order.id, { lines: [{ number: RICE, qty: 2 }] });
  const lead = page.getByTestId("order-change").first();
  const timeAlone = /changed this order at \d\d:\d\d:/;
  // British English writes "Sept": four letters.
  const dated = /changed this order at \d{1,2}\s\w{3,4} \d{4}, \d\d:\d\d:/;
  await expect(lead).toContainText(timeAlone, { timeout: 15_000 });
  // It can fail in two small windows: London's midnight falling between the change and the checks of the time alone,
  // and the first hour of October's 25-hour day, when 24 hours on is still the same day.
  const tomorrow = Date.now() + 24 * 60 * 60 * 1000;

  // Only the page's clock: the cloud's stays, so what it has dated is now yesterday to the page.
  await page.clock.setFixedTime(tomorrow);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(lead).toContainText(dated);

  await page.clock.setFixedTime(Date.now());
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(lead).toContainText(timeAlone);
  // And with no coming back into view: the change that arrives brings the time up to date.
  await page.clock.setFixedTime(tomorrow);
  await edit(request, order.id, { lines: [{ number: RICE, qty: 3 }] });
  await expect(page.getByTestId("order-change")).toHaveCount(2, { timeout: 15_000 });
  await expect(lead).toContainText(dated);
});

test("a cash order changed up has the rest to pay; cancelled, the customer asks the shop for what they paid", async ({ page, request }) => {
  const order = await paidAtCounter(request, [{ number: RICE, qty: 1 }]);
  await open(page, order.token);
  await edit(request, order.id, { lines: [{ number: RICE, qty: 2 }], notes: "No spring onion" });
  await expect(due(page)).toHaveText(TO_PAY("£3.90"), { timeout: 15_000 });
  await expect(page.getByTestId("order-changes").getByRole("listitem")).toHaveText(["Egg fried rice: 1 changed to 2", "Note for the shop added: No spring onion"]);
  await looked(page, request, "changed-to-pay");

  await cancel(request, order.id);
  await expect(page.getByTestId("order-give-back-counter")).toHaveText("You paid £3.90 at the shop. Ask the shop for it back and show this page.", { timeout: 15_000 });
  await expect(page.getByTestId("order-changes")).toHaveCount(0);
  await expect(page.getByTestId("order-refund")).toHaveCount(0);
  await looked(page, request, "cancelled-cash");
});

test("a bank transfer changed down, then cancelled: the shop sends it back, and the reference is on the page", async ({ page, request }) => {
  const order = await paidByTransfer(request, [{ number: RICE, qty: 3 }]);
  await open(page, order.token);
  await edit(request, order.id, { lines: [{ number: RICE, qty: 2 }] });
  await expect(due(page)).toHaveText(DUE_BACK("£3.90"), { timeout: 15_000 });
  await expect(amountPaid(page)).toHaveCount(0);
  await move(request, order.id, "preparing");
  await cancel(request, order.id);
  await expect(page.getByTestId("order-give-back")).toHaveText(`You paid £11.70 by bank transfer. The shop sends it back to you. Call them so they know where to send it.`, { timeout: 15_000 });
  await expect(page.getByTestId("order-changes")).toHaveCount(0);
  await expect(page.getByTestId("order-payment-reference")).toContainText("PAID-");
  await looked(page, request, "cancelled-transfer");
});

test("a card order cancelled after part was settled gets back the rest, and is never told in full", async ({ page, request }) => {
  const order = await paidByCard(page, request, [{ number: RICE, qty: 2 }]);
  await edit(request, order.id, { lines: [{ number: RICE, qty: 1 }] });
  await settle(request, order.id, -390);
  await expect(page.getByTestId("order-changes-total")).toHaveText("You paid £3.90. The total is now £3.90.", { timeout: 15_000 });
  await expect(due(page)).toHaveCount(0);
  await move(request, order.id, "preparing");
  await cancel(request, order.id);
  const refund = page.getByTestId("order-refund");
  await expect(refund).toHaveAttribute("data-refund", "refunded", { timeout: 30_000 });
  await expect(refund).toHaveText("£3.90 has been refunded to your card. It can take a few days to show.");
  await expect(page.getByTestId("order-status")).not.toContainText("in full");
  await looked(page, request, "cancelled-card-part");
});

test("with nothing left to give back, a cancelled card order says nothing of money", async ({ page, request }) => {
  const order = await paidByCard(page, request, [{ number: RICE, qty: 1 }]);
  await edit(request, order.id, { lines: [{ number: FREE, qty: 1 }] });
  await settle(request, order.id, -390);
  await move(request, order.id, "preparing");
  await cancel(request, order.id);
  await expect(page.getByTestId("order-message")).toHaveText("The shop has cancelled this order.", { timeout: 15_000 });
  // The bill has what it says of the order's money as before; nothing is said to be on its way.
  await expect(page.getByTestId("order-refund")).toHaveCount(0);
  await expect(page.getByTestId("order-give-back")).toHaveCount(0);
  await expect(page.getByTestId("order-give-back-counter")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("order-message")).toHaveText("The shop has cancelled this order.", { timeout: 15_000 });
  await expect(page.getByTestId("order-refund")).toHaveCount(0);
});

test("a free order the shop adds to has that to pay; settled, its bill says what was paid, and cancelled, that it comes back", async ({ page, request }) => {
  // A code worth more than the bill, on a shop of its own on Dan Pro, makes a free order.
  const free = await makeCloudShop(request, "paidfree");
  await owner(request, free.token, "mutation($p: ShopPatch!) { updateShop(patch: $p) { __typename } }", { p: { phone: PHONE } });
  cloudCommand(["shop", "plan", free.address, "pro"]);
  // A running cloud takes up the new plan within a minute: until then the code is refused.
  await expect(async () => {
    const answer = await request.post(`${cloud}/graphql`, {
      headers: { authorization: `Bearer ${free.token}` },
      data: { query: "mutation($i: PromoCodeInput!) { savePromoCode(input: $i) { id } }", variables: { i: { code: "OPENING", kind: "fixed", value: 5000, ways: ["collection"] } } },
    });
    expect(((await answer.json()) as { errors?: unknown[] }).errors).toBeUndefined();
  }).toPass({ timeout: 90_000, intervals: [3_000] });

  const usual = shop;
  shop = free;
  try {
    const order = await place(request, "at_shop", [{ number: RICE, qty: 1 }], "OPENING");
    await open(page, order.token);
    await expect(page.getByTestId("order-status")).toHaveAttribute("data-payment", "paid");
    const id = await idOf(request, order.number);
    // Sixteen rice is £62.40: the code takes £50.00 off, and the rest is to pay.
    await edit(request, id, { lines: [{ number: RICE, qty: 16 }] });
    await expect(page.getByTestId("order-changes-total")).toHaveText("You paid £0.00. The total is now £12.40.", { timeout: 15_000 });
    await expect(due(page)).toHaveText(TO_PAY("£12.40"));
    // Taken at the counter and settled: no longer a free order, on the bill as in the notice.
    await settle(request, id, 1240);
    await expect(due(page)).toHaveCount(0, { timeout: 15_000 });
    // The cloud still counts it as a free order: it is the money held that says otherwise.
    const { orders } = await call<{ orders: { number: number; payment: { free: boolean } }[] }>(request, "{ orders { number payment { free } } }");
    expect(orders.find((entry) => entry.number === order.number)!.payment.free).toBe(true);
    await expect(page.getByTestId("order-changes-total")).toHaveText("You paid £12.40. The total is now £12.40.");
    await expect(amountPaid(page)).toContainText("Paid at the shop");
    await expect(amountPaid(page)).toContainText(/Amount paid\s*£12\.40/);
    await expect(amountPaid(page)).not.toContainText("Free order");
    await looked(page, request, "free-settled");
    await move(request, id, "preparing");
    await cancel(request, id);
    await expect(page.getByTestId("order-give-back-counter")).toHaveText("You paid £12.40 at the shop. Ask the shop for it back and show this page.", { timeout: 15_000 });
    await expect(page.getByTestId("order-refund")).toHaveCount(0);
  } finally {
    shop = usual;
  }
});

test("an order not paid yet says nothing of what the shop changed, or of money once cancelled", async ({ page, request }) => {
  const order = await place(request, "at_shop", [{ number: RICE, qty: 1 }]);
  await open(page, order.token);
  const id = await idOf(request, order.number);
  await edit(request, id, { lines: [{ number: RICE, qty: 2 }] });
  await expect(page.getByTestId("pay-at-counter")).toContainText("£7.80", { timeout: 15_000 });
  await expect(page.getByTestId("order-changes")).toHaveCount(0);
  await move(request, id, "preparing");
  await cancel(request, id);
  await expect(page.getByTestId("order-message")).toHaveText("The shop has cancelled this order.", { timeout: 15_000 });
  await expect(page.getByTestId("order-give-back-counter")).toHaveCount(0);
});

// The cloud cannot be made to date an order back, so the date is changed in its answer to the page.
test("an order made before 25 December 2026 reads as it did (its date changed in the cloud's answer on the way)", async ({ page, request }) => {
  const order = await paidAtCounter(request, [{ number: RICE, qty: 1 }]);
  await cancel(request, order.id);
  await page.routeWebSocket(/graphql/, (socket) => socket.close());
  await page.route(`${cloud}/graphql**`, async (route) => {
    const response = await route.fetch({ headers: { ...route.request().headers(), origin: new URL(page.url()).origin, "do-connecting-ip": "198.51.100.250" } });
    const body = (await response.text()).replace(/"createdAt":"[^"]+"/g, '"createdAt":"2026-12-24T23:59:00Z"');
    await route.fulfill({ response, body });
  });
  await open(page, order.token);
  await expect(page.getByTestId("order-message")).toHaveText("The shop has cancelled this order.", { timeout: 15_000 });
  await expect(page.getByTestId("order-give-back-counter")).toHaveCount(0);
  await expect(page.getByTestId("order-refund")).toHaveCount(0);
});

test("a card on Square: changed down, then turned down, and what is left goes back to the card", async ({ page, request }) => {
  test.skip(!fakeSquare, "Needs the stand-in Square.");
  const square = await makeCloudShop(request, "paidsq");
  await onSquare(request, square);
  await owner(request, square.token, "mutation($p: ShopPatch!) { updateShop(patch: $p) { __typename } }", { p: { phone: PHONE } });
  const stripeShop = shop;
  shop = square;
  try {
    await page.route("https://*.squarecdn.com/**", (route) => route.fulfill({ contentType: "application/javascript", body: SQUARE_STUB }));
    await page.goto(`/${shop.address}`);
    await page.getByRole("button", { name: /^Add: 81 / }).click();
    await page.getByRole("button", { name: /^Add: 81 / }).click();
    await page.getByTestId("basket-bar").click();
    await toPay(page, { payWith: "card" });
    await expect(page.getByTestId("stub-square-card")).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("order-status")).toHaveAttribute("data-status", "new", { timeout: 20_000 });
    await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });
    const id = await idOf(request, Number((await page.getByTestId("order-number").textContent())?.replace("#", "")));
    await edit(request, id, { lines: [{ number: RICE, qty: 1 }] });
    await expect(due(page)).toHaveText(DUE_BACK("£3.90"), { timeout: 15_000 });
    await call(request, "mutation($id: ID!) { rejectOrder(id: $id) { id } }", { id });
    await expect(page.getByTestId("order-message")).toHaveText("Sorry, the shop could not take your order this time.", { timeout: 15_000 });
    await expect(page.getByTestId("order-changes")).toHaveCount(0);
    await expect(page.getByTestId("order-refund")).toHaveText(/^£7\.80 (is being|has been) refunded to your card\./, { timeout: 30_000 });
  } finally {
    shop = stripeShop;
  }
});
