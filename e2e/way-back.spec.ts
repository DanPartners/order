import { expect, test, type APIRequestContext, type Browser, type BrowserContextOptions, type Page, type WebSocketRoute } from "@playwright/test";
import { toPay } from "./checkout";
import { cardAsked, cardPaid, cloud, cloudShopOn, cloudShopSkip, makeCloudShop, owner, standInStripe, type CloudShop } from "./cloud-shop";

/**
 * A paid customer's way back to the order (DAN-276), on a shop of the spec's
 * own in a local Dan cloud (e2e/cloud-shop.ts): a bill that waits for its
 * payment opens the order's page when the shop has ended the order, with no
 * PAID stamp. No real payment.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.setTimeout(150_000);

const SITE = "http://localhost:3001";
const PHONE = { width: 390, height: 844 };

let shop: CloudShop;
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "wayback");
  await request.dispose();
});

const call = <T>(request: APIRequestContext, query: string, variables: Record<string, unknown> = {}) => owner<T>(request, shop.token, query, variables);
const caller = () => `10.117.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;

/** The customer's line to the shop's cloud. */
type Line = { cut: boolean };

/** `live`: false, and the live channel is refused throughout, so what arrives is what the page asks for. */
async function phone(page: Page, live: boolean): Promise<Line> {
  const line: Line = { cut: false };
  const from = caller();
  await standInStripe(page);
  await page.route(`${cloud}/graphql**`, (route) => (line.cut ? route.abort("connectionreset") : route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": from } })));
  if (!live) await page.routeWebSocket(/\/graphql\/ws/, (socket: WebSocketRoute) => void socket.close({ code: 1006 }));
  // Every stamp the bill ever shows on this page, however briefly.
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { stamps: string[] }).stamps = seen;
    new MutationObserver(() => document.querySelectorAll("[data-testid=bill-stamp]").forEach((stamp) => seen.push(stamp.getAttribute("data-kind") ?? ""))).observe(document, { subtree: true, childList: true, attributes: true });
  });
  return line;
}

async function customer(browser: Browser, { live = false, ...options }: BrowserContextOptions & { live?: boolean } = {}) {
  const context = await browser.newContext({ baseURL: SITE, viewport: PHONE, ...options });
  const page = await context.newPage();
  return { context, page, line: await phone(page, live) };
}

const stamps = (page: Page) => page.evaluate(() => (window as unknown as { stamps: string[] }).stamps);
const chinese = (page: Page) => page.getByRole("button", { name: "中文", exact: true }).first().click();
const addRice = (page: Page) => page.getByRole("button", { name: /^(Add: |加入.*)81 / }).first().click();
const status = (page: Page) => page.getByTestId("order-status");

/** Egg fried rice on the bill, and through its steps to the card. */
async function toTheCard(page: Page, language: "en" | "zh" = "en") {
  await page.goto(`/${shop.address}`);
  if (language === "zh") await chinese(page);
  await addRice(page);
  if ((page.viewportSize()?.width ?? 0) < 1024) await page.getByTestId("basket-bar").click();
  await toPay(page);
}

async function pressPay(page: Page) {
  await page.getByTestId("send-order").click();
  await cardAsked(page);
}

const orderIds = async (request: APIRequestContext) => (await call<{ orders: { id: string }[] }>(request, "{ orders { id } }")).orders.map((order) => order.id);

/** The shop's side of the payment just made: the shop has the order, and this is its id. */
async function arrives(request: APIRequestContext): Promise<string> {
  const before = await orderIds(request);
  await cardPaid(request, shop);
  let id: string | undefined;
  await expect
    .poll(async () => (id = (await orderIds(request)).find((one) => !before.includes(one))), { timeout: 10_000 })
    .toBeDefined();
  return id!;
}

const move = (request: APIRequestContext, id: string, to: string) => call(request, "mutation($id: ID!, $s: OrderStatus!) { updateOrder(id: $id, status: $s) { id } }", { id, s: to });

test("paid, the line lost, and the shop ends the order meanwhile: the line back, the order's page opens with no PAID stamp", async ({ browser, request }) => {
  const meanwhile: { name: string; act: (id: string) => Promise<unknown>; status: string; says: string | null }[] = [
    { name: "accepted", act: (id) => move(request, id, "preparing"), status: "preparing", says: null },
    { name: "turned down", act: (id) => call(request, "mutation($id: ID!) { rejectOrder(id: $id) { id } }", { id }), status: "cancelled", says: "Sorry, the shop could not take your order this time." },
    { name: "cancelled", act: async (id) => { await move(request, id, "preparing"); await call(request, "mutation($id: ID!) { cancelOrder(id: $id) { id } }", { id }); }, status: "cancelled", says: "The shop has cancelled this order." },
    { name: "finished", act: async (id) => { for (const to of ["preparing", "ready", "completed"]) await move(request, id, to); }, status: "completed", says: null },
  ];
  const away: ((typeof meanwhile)[number] & Awaited<ReturnType<typeof customer>>)[] = [];
  for (const what of meanwhile) {
    const one = await customer(browser);
    await toTheCard(one.page);
    await pressPay(one.page);
    one.line.cut = true;
    await what.act(await arrives(request));
    await expect(one.page, what.name).not.toHaveURL(/\/order\//);
    away.push({ ...what, ...one });
  }
  for (const one of away) one.line.cut = false;
  for (const one of away) {
    await expect(one.page, one.name).toHaveURL(/\/order\/[0-9a-f]{32,64}$/, { timeout: 20_000 });
    await expect(status(one.page), one.name).toHaveAttribute("data-status", one.status);
    if (one.says) await expect(one.page.getByRole("main"), one.name).toContainText(one.says);
    if (one.name === "accepted") expect(await stamps(one.page), one.name).toContain("paid");
    else expect(await stamps(one.page), one.name).toEqual([]);
    await one.context.close();
  }
});

test("an order whose time to pay ran out stays on the bill, which says so", async ({ browser, request }) => {
  const one = await customer(browser);
  await toTheCard(one.page);
  await one.page.evaluate(() => void ((window as unknown as { stubStripe: { hold: boolean } }).stubStripe.hold = true));
  const placed = one.page.waitForResponse((response) => (response.request().postData() ?? "").includes("placeOrder("));
  await one.page.getByTestId("send-order").click();
  const { token } = ((await (await placed).json()) as { data: { placeOrder: { token: string } } }).data.placeOrder;
  await cardAsked(one.page);
  // Ended as the shop ends one that was not paid: its status is then `expired`.
  const ended = await request.post(`${cloud}/graphql?shop=${shop.address}`, {
    headers: { origin: SITE, "do-connecting-ip": caller() },
    data: { query: "mutation($t: String!) { giveUpPayment(token: $t) { status } }", variables: { t: token } },
  });
  expect(await ended.json()).toMatchObject({ data: { giveUpPayment: { status: "expired" } } });
  await expect(one.page.getByTestId("pay-lapsed")).toContainText("This order was not paid in time, so it was not sent to the shop. Nothing was charged.", { timeout: 20_000 });
  // Long enough for a page to have been opened, had one been on its way.
  await one.page.waitForTimeout(2_000);
  await expect(one.page).not.toHaveURL(/\/order\//);
  expect(await stamps(one.page)).toEqual([]);
  await one.context.close();
});
