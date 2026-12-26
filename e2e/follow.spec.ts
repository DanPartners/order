import { expect, test, type APIRequestContext, type Page, type WebSocketRoute } from "@playwright/test";
import { orderLabel } from "../src/lib/format";
import { toPay } from "./checkout";
import { cardAsked, cardPaid, cloud, cloudShopOn, cloudShopSkip, makeCloudShop, owner, standInStripe, type CloudShop } from "./cloud-shop";

/**
 * An order is followed on any network (RK, 24 Dec 2026, DAN-259), on a shop of
 * the spec's own in a local Dan cloud (e2e/cloud-shop.ts): where the live
 * connection is refused every time, as some offices, hotels and phones have
 * it, the page asks for the order instead, and where nothing answers it says
 * so. No real payment.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.setTimeout(90_000);

const PHONE = "020 7946 0018";
const NOT_NOW = {
  en: "We cannot show your order just now. Your order is not lost. Try another connection, or call the shop.",
  zh: "暫時未能顯示你的訂單。訂單並沒有遺失。請轉用其他網絡，或致電店舖。",
};

let shop: CloudShop;
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "follow");
  await owner(request, shop.token, "mutation($p: ShopPatch!) { updateShop(patch: $p) { __typename } }", { p: { phone: PHONE } });
  await request.dispose();
});

const call = <T>(request: APIRequestContext, query: string, variables: Record<string, unknown> = {}) => owner<T>(request, shop.token, query, variables);

type Network = {
  /** The live connection is refused, every time. */
  live: boolean;
  /** Whether the order can be asked for in the ordinary way. */
  ordinary: boolean;
  /** How often this page asked for its order. */
  asked: number;
  /** How many live connections were tried. */
  tried: number;
};

/** The customer's network, on a phone with an address of its own: the cloud takes 5 orders from one in 10 minutes. */
async function phone(page: Page, { live = false, ordinary = true } = {}): Promise<Network> {
  const network: Network = { live, ordinary, asked: 0, tried: 0 };
  const caller = `10.113.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  await standInStripe(page);
  await page.route(`${cloud}/graphql**`, async (route) => {
    const order = (route.request().postData() ?? "").includes("query Order(");
    if (order) network.asked += 1;
    if (order && !network.ordinary) return route.abort("connectionreset");
    await route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } });
  });
  await page.routeWebSocket(/\/graphql\/ws/, (socket: WebSocketRoute) => {
    network.tried += 1;
    if (network.live) socket.connectToServer();
    else void socket.close({ code: 1006 });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  return network;
}

/** Two egg fried rice on the bill, and through its steps to the way to pay. */
async function rice(page: Page, payWith: "card" | "at_shop") {
  await page.goto(`/${shop.address}`);
  await page.getByRole("button", { name: /^Add: 81 / }).click();
  await page.getByRole("button", { name: /^Add: 81 / }).click();
  await page.getByTestId("basket-bar").click();
  await toPay(page, payWith === "card" ? { payWith } : { payWith, name: "Sam Lee", phone: `07700 9${String(Date.now()).slice(-5)}` });
}

/** The number on the order's page, and the shop's id for it. */
async function placed(page: Page, request: APIRequestContext): Promise<{ number: number; id: string }> {
  await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });
  const number = Number((await page.getByTestId("order-number").textContent())!.replace("#", ""));
  const { orders } = await call<{ orders: { id: string; number: number }[] }>(request, "{ orders { id number } }");
  return { number, id: orders.find((order) => order.number === number)!.id };
}
const move = (request: APIRequestContext, id: string, status: string) =>
  call(request, "mutation($id: ID!, $s: OrderStatus!) { updateOrder(id: $id, status: $s) { id } }", { id, s: status });

test("the live connection refused every time: a card order has its number within seconds, and its page keeps up, after a reload too", async ({ page, request }) => {
  const network = await phone(page);
  await rice(page, "card");
  await page.getByTestId("send-order").click();
  await cardAsked(page);
  // The page asked as Stripe took the card, and Stripe's own word to the shop comes after that.
  await expect.poll(() => network.asked).toBeGreaterThan(0);
  await expect(page.getByTestId("bill-stamp")).toHaveCount(0);
  await cardPaid(request, shop);
  await expect(page.getByTestId("bill-stamp")).toHaveAttribute("data-kind", "paid", { timeout: 8_000 });
  const status = page.getByTestId("order-status");
  await expect(status).toBeVisible({ timeout: 10_000 });
  await expect(status).toHaveAttribute("data-payment", "paid");
  const { number, id } = await placed(page, request);

  await move(request, id, "preparing");
  await expect(status).toHaveAttribute("data-status", "preparing", { timeout: 12_000 });
  // Come back to later: whole at once, and it keeps up.
  await page.reload();
  await expect(status).toHaveAttribute("data-status", "preparing", { timeout: 5_000 });
  await move(request, id, "ready");
  await expect(status).toHaveAttribute("data-status", "ready", { timeout: 12_000 });
  // The menu's strip too.
  await page.goto(`/${shop.address}`);
  const strip = page.getByTestId("your-order");
  await expect(strip).toHaveAttribute("data-status", "ready", { timeout: 5_000 });
  await expect(strip).toContainText(orderLabel(number));
  await expect(page.getByTestId("order-no-answer")).toHaveCount(0);
  await move(request, id, "completed");
  await expect(strip).toHaveCount(0, { timeout: 12_000 });
  expect(network.tried).toBeGreaterThan(2);
});

test("the live connection refused every time: one paid at the counter is followed too", async ({ page, request }) => {
  await phone(page);
  await rice(page, "at_shop");
  await page.getByTestId("send-order").click();
  const status = page.getByTestId("order-status");
  await expect(status).toHaveAttribute("data-payment", "due", { timeout: 10_000 });
  const { id } = await placed(page, request);
  await call(request, "mutation($id: ID!) { markOrderPaid(id: $id) { id } }", { id });
  await expect(status).toHaveAttribute("data-payment", "paid", { timeout: 12_000 });
  // Turned down: the page says so, as it does with a live connection.
  await call(request, "mutation($id: ID!) { cancelOrder(id: $id) { id } }", { id });
  await expect(status).toHaveAttribute("data-status", "cancelled", { timeout: 12_000 });
});

test("paid, and nothing answers: the bill says the order is not lost, and is stamped with the first answer", async ({ page, request }) => {
  const network = await phone(page);
  await rice(page, "card");
  await page.getByTestId("send-order").click();
  await cardAsked(page);
  network.ordinary = false;
  await cardPaid(request, shop);
  const words = page.getByTestId("order-no-answer");
  await expect(words).toContainText(NOT_NOW.en, { timeout: 20_000 });
  await expect(words.getByRole("link")).toHaveAttribute("href", `tel:${PHONE.replaceAll(" ", "")}`);
  await expect(page.getByTestId("send-order")).toHaveAttribute("data-state", "busy");
  await page.screenshot({ path: test.info().outputPath("bill-no-answer.png") });
  network.ordinary = true;
  await expect(page.getByTestId("bill-stamp")).toHaveAttribute("data-kind", "paid", { timeout: 8_000 });
  await expect(words).toHaveCount(0);
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 10_000 });
});

test("the order's page and the menu say so when nothing answers, in both languages, and show the order once it does", async ({ page, request }) => {
  const network = await phone(page);
  await rice(page, "at_shop");
  await page.getByTestId("send-order").click();
  const status = page.getByTestId("order-status");
  await expect(status).toBeVisible({ timeout: 10_000 });
  const { number } = await placed(page, request);
  const words = page.getByTestId("order-no-answer");

  // Lost with the order on the page: it stays, with the words over it.
  network.ordinary = false;
  await expect(words).toContainText(NOT_NOW.en, { timeout: 25_000 });
  await expect(page.getByTestId("order-number")).toHaveText(orderLabel(number));
  await page.screenshot({ path: test.info().outputPath("order-no-answer-over.png") });
  // Opened without an answer: the words, and the way to call the shop.
  await page.reload();
  await expect(words).toContainText(NOT_NOW.en, { timeout: 14_000 });
  await expect(page.getByTestId("call-shop")).toHaveAttribute("href", `tel:${PHONE.replaceAll(" ", "")}`);
  await expect(status).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("order-no-answer.png") });
  await page.goto(`/${shop.address}`);
  await expect(words).toContainText(NOT_NOW.en, { timeout: 14_000 });
  await page.screenshot({ path: test.info().outputPath("menu-no-answer.png") });
  await page.getByRole("button", { name: "中文", exact: true }).click();
  await expect(words).toContainText(NOT_NOW.zh);
  await page.screenshot({ path: test.info().outputPath("menu-no-answer-zh.png") });
  network.ordinary = true;
  await expect(page.getByTestId("your-order")).toContainText(orderLabel(number), { timeout: 12_000 });
  await expect(words).toHaveCount(0);
});

test("between menus, with nothing to order, the menu still leads back to the order", async ({ page, request }) => {
  await phone(page);
  await rice(page, "at_shop");
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 10_000 });
  const { number } = await placed(page, request);
  // The shop's menu for now has ended (DAN-166).
  await page.route(`${cloud}/graphql**`, async (route) => {
    if (!(route.request().postData() ?? "").includes("serving {")) return route.fallback();
    const answer = await route.fetch({ headers: { ...route.request().headers(), origin: "http://localhost:3001" } });
    const { data } = (await answer.json()) as { data: { catalog: Record<string, unknown> } };
    await route.fulfill({ response: answer, json: { data: { ...data, catalog: { ...data.catalog, items: [] }, serving: { menus: [], changesAt: null, nothing: true, next: null } } } });
  });
  await page.goto(`/${shop.address}`);
  await expect(page.getByTestId("nothing-served")).toBeVisible();
  await page.getByTestId("your-order").click();
  await expect(page.getByTestId("order-number")).toHaveText(orderLabel(number));
});

test("the live connection open: the order is asked for once, on one connection for the whole page", async ({ page, request }) => {
  const network = await phone(page, { live: true });
  await rice(page, "at_shop");
  await page.getByTestId("send-order").click();
  const status = page.getByTestId("order-status");
  await expect(status).toBeVisible({ timeout: 10_000 });
  const { id } = await placed(page, request);
  [network.asked, network.tried] = [0, 0];
  await page.reload();
  await expect(status).toHaveAttribute("data-status", "new", { timeout: 5_000 });
  await page.waitForTimeout(12_000);
  await move(request, id, "preparing");
  await expect(status).toHaveAttribute("data-status", "preparing", { timeout: 3_000 });
  expect(network).toMatchObject({ asked: 1, tried: 1 });
});

test("back from the bank's own page, the order is asked for every 6 seconds until it has the payment", async ({ page, request }) => {
  const network = await phone(page);
  // A card order as the site places it: the bank's page then takes the place of the site's.
  const sent = await request.post(`${cloud}/graphql?shop=${shop.address}`, {
    headers: { origin: "http://localhost:3001", "do-connecting-ip": "198.51.100.201" },
    data: {
      query: "mutation($i: PlaceOrderInput!) { placeOrder(input: $i) { token } }",
      variables: { i: { customerName: "Sam Lee", phone: "07700 900123", notes: "", lines: [{ number: 81, qty: 1 }], payWith: "card", allergensConfirmed: true, table: null } },
    },
  });
  const { token } = ((await sent.json()) as { data: { placeOrder: { token: string } } }).data.placeOrder;
  await page.goto(`/${shop.address}/order/${token}?payment_intent=pi_e2e&payment_intent_client_secret=pi_e2e_secret&redirect_status=succeeded`);
  const status = page.getByTestId("order-status");
  await expect(status).toHaveAttribute("data-status", "awaiting_payment", { timeout: 5_000 });
  await page.waitForTimeout(13_000);
  expect(network.asked).toBe(3);
  await cardPaid(request, shop);
  await expect(status).toHaveAttribute("data-status", "new", { timeout: 8_000 });
  await placed(page, request);
});

test("an order that is over is read again when the page comes back into view (DAN-211, text 26)", async ({ page, request }) => {
  await phone(page, { live: true });
  await rice(page, "at_shop");
  await page.getByTestId("send-order").click();
  const status = page.getByTestId("order-status");
  await expect(status).toHaveAttribute("data-payment", "due", { timeout: 10_000 });
  const { id } = await placed(page, request);
  await call(request, "mutation($id: ID!) { markOrderPaid(id: $id) { id } }", { id });
  for (const next of ["preparing", "ready", "completed"]) await move(request, id, next);
  await expect(status).toHaveAttribute("data-status", "completed", { timeout: 12_000 });
  // Mark the page, so a reload would show.
  await page.evaluate(() => ((window as unknown as { untouched: boolean }).untouched = true));
  const visibility = (state: "hidden" | "visible") =>
    page.evaluate((to) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => to });
      document.dispatchEvent(new Event("visibilitychange"));
    }, state);
  await visibility("hidden");
  // The shop gives the money back after all, with the order already over: nothing tells this page.
  await call(request, "mutation($id: ID!) { cancelOrder(id: $id) { id } }", { id });
  await page.waitForTimeout(1_500);
  await expect(status).toHaveAttribute("data-status", "completed");
  await visibility("visible");
  await expect(status).toHaveAttribute("data-status", "cancelled", { timeout: 5_000 });
  await expect(page.getByTestId("order-message")).toHaveText("The shop has cancelled this order.");
  expect(await page.evaluate(() => (window as unknown as { untouched?: boolean }).untouched)).toBe(true);
});
