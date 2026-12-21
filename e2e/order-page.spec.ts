import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { cardPaid, cloud, cloudShopOn, cloudShopSkip, fakeStripe, makeCloudShop, owner, refundSettled, serving, STRIPE_STUB, type CloudShop } from "./cloud-shop";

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

/**
 * What can be read on the page and runs out of the box it sits in, is cut off by it, or runs off the page.
 * Each as the words and how far. A box is anything with a colour or a border of its own: a card, a pill, a button.
 */
function spills(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found = new Set<string>();
    const wide = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > wide + 1) found.add(`the page scrolls sideways by ${document.documentElement.scrollWidth - wide}px`);
    const isBox = (style: CSSStyleDeclaration) =>
      (style.backgroundColor !== "rgba(0, 0, 0, 0)" && style.backgroundColor !== "transparent") || parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth) > 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const words = (node.textContent ?? "").replace(/\s+/g, " ").trim();
      const holder = node.parentElement;
      if (!words || !holder || holder.closest("script, style, noscript, .sr-only, option")) continue;
      if (!holder.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (rect.width < 1 || rect.height < 1) continue;
        let shown = true;
        let out = Math.max(0, rect.right - wide, -rect.left);
        let why = out > 1 ? "off the page" : "";
        for (let up: HTMLElement | null = holder; up && up !== document.body; up = up.parentElement) {
          const style = getComputedStyle(up);
          const box = up.getBoundingClientRect();
          const clips = style.overflowX !== "visible" || style.clipPath !== "none";
          // Rolled or scrolled out of sight: not on show.
          if (clips && (rect.bottom <= box.top + 1 || rect.top >= box.bottom - 1)) shown = false;
          // Made to scroll sideways: what is past its edge is reached by scrolling.
          if (style.overflowX === "auto" || style.overflowX === "scroll") break;
          const past = Math.max(rect.right - box.right, box.left - rect.left);
          if (past > 1 && clips && style.textOverflow !== "ellipsis" && past > out) [out, why] = [past, "cut off"];
          if (past > 1 && !clips && isBox(style) && past > out) [out, why] = [past, "out of its box"];
        }
        if (shown && out > 1) found.add(`"${words.slice(0, 48)}" ${why} by ${Math.round(out)}px`);
      }
    }
    return [...found];
  });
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

  // Three orders finished: the shop can now say about when. The ring, the time, and the orders ahead.
  await queued(request);
  await queued(request);
  const later = await queued(request);
  await openOrder(page, later.token);
  await expect(page.getByTestId("order-wait")).toContainText("2 orders ahead of yours", { timeout: 15_000 });
  await nothingSpills(page, "with about how long, two ahead");
});

test("a card order: waiting to be paid, then turned down by the shop, with the way to call it, and each word on the refund", async ({ page, request }) => {
  await page.route("https://js.stripe.com/**", (route) => route.fulfill({ contentType: "application/javascript", body: STRIPE_STUB }));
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
  await page.route("https://js.stripe.com/**", (route) => route.fulfill({ contentType: "application/javascript", body: STRIPE_STUB }));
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
    await move(request, id, "completed");
    await expect(status(page)).toHaveAttribute("data-status", "completed", { timeout: 15_000 });
    await nothingSpills(page, "a delivery, delivered");
  } finally {
    await settings(request, base);
  }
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
    await nothingSpills(page, "a table's order, to pay at the counter");
    await paid(request, id);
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
    await nothingSpills(page, "a table's order, served");
    await call(request, "mutation($t: String!) { closeTable(tableId: $t) }", { t: tableId });
  } finally {
    await settings(request, base);
  }
});
