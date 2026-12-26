import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { toPay } from "./checkout";
import { cloud, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";
import { spills } from "./spills";

/**
 * A customer whose order is forgotten, or who has two, is not left guessing
 * (DAN-211, text 31): a line on the menu for each open order, a line under an
 * order on its way that says how to ask the shop, no time for an order the
 * shop has not started, and an order put back from Collected says so by
 * itself. On shops of the spec's own in a local Dan cloud
 * (e2e/cloud-shop.ts). Time is the page's clock, moved. No real payment.
 *
 * With DAN_PICTURES=<folder>, what changed is saved at 320 x 568 and
 * 390 x 844, in both languages.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.setTimeout(180_000);

const SITE = "http://localhost:3001";
const SMALL = { width: 320, height: 568 };
const PHONE = { width: 390, height: 844 };
const NUMBER = "020 7946 0018";

/** A shop that can be called and shows the wait; and one with no number, with tables. */
let shop: CloudShop;
let quiet: CloudShop;
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "kept");
  await owner(request, shop.token, "mutation($p: ShopPatch!) { updateShop(patch: $p) { __typename } }", { p: { phone: NUMBER } });
  await owner(request, shop.token, "mutation { setShowWait(show: true) { showWait } }");
  quiet = await makeCloudShop(request, "nonumber");
  await owner(request, quiet.token, "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", { s: { ...serving("collection"), table: true } });
  await request.dispose();
});

const call = <T>(request: APIRequestContext, query: string, variables: Record<string, unknown> = {}, at: CloudShop = shop) => owner<T>(request, at.token, query, variables);
const somebody = () => ({ address: `10.118.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`, phone: `07700 9${String(Math.floor(Math.random() * 100_000)).padStart(5, "0")}` });

/** A call the ordering site makes, from a caller of its own. */
async function asSite<T>(request: APIRequestContext, at: CloudShop, query: string, variables: Record<string, unknown>, address = somebody().address): Promise<T> {
  const answer = await request.post(`${cloud}/graphql?shop=${at.address}`, { headers: { origin: SITE, "do-connecting-ip": address }, data: { query, variables } });
  const body = (await answer.json()) as { data?: T; errors?: { message: string }[] };
  expect(body.errors, JSON.stringify(body.errors)).toBeUndefined();
  return body.data!;
}

type Sent = { token: string; number: string; id: string };

/** An order placed as the ordering site places it, by somebody else than this page. */
async function place(request: APIRequestContext, input: Record<string, unknown> = {}, at: CloudShop = shop): Promise<Sent> {
  const who = somebody();
  const { placeOrder } = await asSite<{ placeOrder: { token: string; order: { number: number | null } } }>(
    request,
    at,
    "mutation($i: PlaceOrderInput!) { placeOrder(input: $i) { token order { number } } }",
    { i: { customerName: "Sam Lee", phone: who.phone, notes: "", lines: [{ number: 81, qty: 1 }], payWith: "at_shop", allergensConfirmed: true, table: null, ...input } },
    who.address,
  );
  const number = placeOrder.order.number;
  if (number === null) return { token: placeOrder.token, number: "", id: "" };
  const { orders } = await call<{ orders: { id: string; number: number }[] }>(request, "{ orders { id number } }", {}, at);
  return { token: placeOrder.token, number: `#${String(number).padStart(4, "0")}`, id: orders.find((order) => order.number === number)!.id };
}

const move = (request: APIRequestContext, sent: Sent, to: string, at: CloudShop = shop) => call(request, "mutation($id: ID!, $s: OrderStatus!) { updateOrder(id: $id, status: $s) { id } }", { id: sent.id, s: to }, at);

/** Put back from Collected, as the shop does it: "Move the ticket", to Preparing. */
const putBack = (request: APIRequestContext, sent: Sent) => call(request, "mutation($id: ID!) { moveOrderTo(id: $id, column: \"preparing\") { id } }", { id: sent.id });

/** Paid at the counter: collected then, the cloud ends the order's live line. */
const paidFor = (request: APIRequestContext, sent: Sent) => call(request, "mutation($id: ID!) { markOrderPaid(id: $id) { id } }", { id: sent.id });

const lines = (page: Page) => page.getByTestId("your-order");
const numbers = (page: Page) => page.getByTestId("your-order-number");
const status = (page: Page) => page.getByTestId("order-status");
const late = (page: Page) => page.getByTestId("order-late");
const speak = (page: Page, language: "en" | "zh") => page.getByRole("button", { name: language === "en" ? "EN" : "中文", exact: true }).first().click();

/** The order's own page, opened by its link: the phone keeps the order from then on. */
async function open(page: Page, sent: Sent, at: CloudShop = shop) {
  await page.goto(`/${at.address}/order/${sent.token}`);
  await expect(status(page)).toBeVisible({ timeout: 15_000 });
}
const menu = async (page: Page, at: CloudShop = shop) => {
  await page.goto(`/${at.address}`);
  await expect(page.getByTestId("shop-hero")).toBeVisible();
};

/** An order placed on this phone, through the bill, to pay at the counter. */
async function orderHere(page: Page): Promise<string> {
  const who = somebody();
  await menu(page);
  await page.getByRole("button", { name: /^Add: 81 / }).first().click();
  await page.getByTestId("basket-bar").click();
  await toPay(page, { payWith: "at_shop", name: "Sam Lee", phone: who.phone });
  await page.getByTestId("send-order").click();
  await expect(status(page)).toBeVisible({ timeout: 20_000 });
  return (await page.getByTestId("order-number").textContent())!.trim();
}

/** Nothing on the page is still moving: what never ends (a live dot, a shimmer) aside. */
const settled = (page: Page) =>
  page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running" || animation.effect?.getComputedTiming().iterations === Infinity));

async function pictures(page: Page, name: string) {
  const folder = process.env.DAN_PICTURES;
  if (!folder) return;
  for (const size of [SMALL, PHONE]) {
    await page.setViewportSize(size);
    for (const language of ["en", "zh"] as const) {
      await speak(page, language);
      await settled(page);
      await page.screenshot({ path: `${folder}/${name}-${size.width}-${language}.png` });
    }
    await speak(page, "en");
  }
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(PHONE);
  await standInStripe(page);
  const from = somebody().address;
  await page.route(`${cloud}/graphql**`, (route) => route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": from } }));
});

test("two orders have a line each, newest first; a friend's link adds one and takes nobody's place; collected, only its own line goes", async ({ page, request }) => {
  const first = await orderHere(page);
  const second = await orderHere(page);
  await menu(page);
  await expect(numbers(page)).toHaveText([`${second} · Your order`, `${first} · Your order`]);
  const friend = await place(request);
  await open(page, friend);
  await menu(page);
  await expect(numbers(page)).toHaveText([`${friend.number} · Your order`, `${second} · Your order`, `${first} · Your order`]);
  // The one in the middle is handed over, while the menu is open: its line alone goes.
  const { orders } = await call<{ orders: { id: string; number: number }[] }>(request, "{ orders { id number } }");
  const id = orders.find((order) => `#${String(order.number).padStart(4, "0")}` === second)!.id;
  for (const to of ["preparing", "ready", "completed"]) await move(request, { id, token: "", number: second }, to);
  await expect(numbers(page)).toHaveText([`${friend.number} · Your order`, `${first} · Your order`], { timeout: 15_000 });
  await lines(page).last().click();
  await expect(page.getByTestId("order-number")).toHaveText(first);
});

test("an order turned down, cancelled or run out keeps its line, with why, until it is opened or closed", async ({ page, request }) => {
  const turned = await place(request);
  const cancelled = await place(request);
  const unpaid = await place(request, { payWith: "card" });
  const waiting = await place(request);
  for (const sent of [turned, cancelled, unpaid, waiting]) await open(page, sent);
  await menu(page);
  await expect(lines(page)).toHaveCount(4);
  await call(request, "mutation($id: ID!) { rejectOrder(id: $id) { id } }", { id: turned.id });
  await move(request, cancelled, "preparing");
  await call(request, "mutation($id: ID!) { cancelOrder(id: $id) { id } }", { id: cancelled.id });
  // A payment that is over, as one that ran out is.
  await asSite(request, shop, "mutation($t: String!) { giveUpPayment(token: $t) { status } }", { t: unpaid.token });
  await page.reload();
  const line = (words: string) => page.getByTestId("kept-order").filter({ hasText: words });
  const turnedDown = line("The shop could not take your order");
  const shopCancelled = line("The shop has cancelled your order");
  const ranOut = line("Not paid in time");
  for (const one of [turnedDown, shopCancelled, ranOut]) {
    await expect(one.getByTestId("your-order-follow")).toHaveText("See why", { timeout: 15_000 });
    const box = (await one.getByTestId("your-order-close").boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  }
  await expect(turnedDown.getByTestId("your-order-number")).toHaveText(`${turned.number} · Your order`);
  await expect(ranOut.getByTestId("your-order-number")).toHaveText("Your order");
  // The order still on its way is not hidden by them, and has nothing to close.
  await expect(line("Pay at the counter").getByTestId("your-order-number")).toHaveText(`${waiting.number} · Your order`);
  await expect(line("Pay at the counter").getByTestId("your-order-close")).toHaveCount(0);
  await settled(page);
  expect(await spills(page)).toEqual([]);
  await pictures(page, "ended-lines");

  await speak(page, "zh");
  await expect(line("店舖未能接你的訂單").getByTestId("your-order-follow")).toHaveText("查看原因");
  await expect(line("店舖已取消你的訂單")).toHaveCount(1);
  await expect(line("未在時限內付款")).toHaveCount(1);
  await speak(page, "en");

  // Closed, it stays gone.
  await shopCancelled.getByTestId("your-order-close").click();
  await expect(shopCancelled).toHaveCount(0);
  await page.reload();
  await expect(lines(page)).toHaveCount(3);
  await expect(shopCancelled).toHaveCount(0);
  // Opened, its page says why, and its line is gone.
  await turnedDown.getByTestId("your-order").click();
  await expect(page.getByTestId("order-message")).toContainText("Sorry, the shop could not take your order this time.");
  await menu(page);
  await expect(lines(page)).toHaveCount(2);
  await expect(turnedDown).toHaveCount(0);
});

test("an order placed more than a day ago has no line; its own page stays", async ({ page, request }) => {
  const old = await place(request);
  await page.clock.install();
  await open(page, old);
  await menu(page);
  await expect(numbers(page)).toHaveText([`${old.number} · Your order`]);
  await page.clock.setSystemTime(Date.now() + 23 * 3_600_000);
  await page.reload();
  await expect(lines(page)).toHaveCount(1);
  await page.clock.setSystemTime(Date.now() + 25 * 3_600_000);
  await page.reload();
  await expect(page.getByTestId("dish-81")).toBeVisible();
  // Everything the menu asks for has arrived: a line would be there by now.
  await page.waitForLoadState("networkidle");
  await expect(lines(page)).toHaveCount(0);
  await open(page, old);
  await expect(page.getByTestId("order-number")).toHaveText(old.number);
  await menu(page);
  await page.waitForLoadState("networkidle");
  await expect(lines(page)).toHaveCount(0);
});

test("five lines at most, and on the smallest phone the menu is still in sight", async ({ page, request }) => {
  const sent: Sent[] = [];
  for (let i = 0; i < 6; i++) sent.push(await place(request));
  await page.setViewportSize(SMALL);
  for (const one of sent) await open(page, one);
  await menu(page);
  await expect(numbers(page)).toHaveText(sent.slice(1).reverse().map((one) => `${one.number} · Your order`));
  for (const language of ["en", "zh"] as const) {
    await speak(page, language);
    await settled(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    expect(await spills(page), language).toEqual([]);
    for (const line of await lines(page).all()) expect((await line.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const tabs = (await page.getByTestId("category-tabs").boundingBox())!;
    // More than half of each tab: the longer line under the shop's name (DAN-301) leaves no room for the whole of them
    // under five lines, each as low as a finger allows.
    expect(tabs.y + tabs.height / 2, `${language}: the menu's tabs are on the first screen`).toBeLessThanOrEqual(SMALL.height);
  }
  await speak(page, "en");
  await pictures(page, "five-lines");
});

test("an order on its way says how to ask the shop, with the number as a link that calls", async ({ page, request }) => {
  const card = await place(request, { payWith: "card" });
  await open(page, card);
  await expect(status(page)).toHaveAttribute("data-status", "awaiting_payment");
  await expect(late(page)).toHaveCount(0);

  const sent = await place(request);
  await open(page, sent);
  await expect(late(page)).toHaveText(`Late, or need to change or cancel? Call the shop: ${NUMBER}`);
  const link = late(page).getByRole("link", { name: NUMBER });
  await expect(link).toHaveAttribute("href", "tel:02079460018");
  expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await settled(page);
  expect(await spills(page)).toEqual([]);
  await pictures(page, "late-call");
  await speak(page, "zh");
  await expect(late(page)).toHaveText(`等了很久，或想更改、取消訂單？請致電店舖：${NUMBER}`);
  // On the smallest phone the words that ask to call are not broken in two.
  await page.setViewportSize(SMALL);
  const rows = await late(page).evaluate((line) => {
    const text = [...line.childNodes].find((node) => node.textContent!.includes("請致電店舖"))!;
    const range = document.createRange();
    const at = text.textContent!.indexOf("請致電店舖");
    range.setStart(text, at);
    range.setEnd(text, at + "請致電店舖：".length);
    return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
  });
  expect(rows).toBe(1);
  await page.setViewportSize(PHONE);
  await speak(page, "en");
  for (const to of ["preparing", "ready"]) {
    await move(request, sent, to);
    await expect(status(page)).toHaveAttribute("data-status", to, { timeout: 15_000 });
    await expect(late(page)).toContainText(NUMBER);
  }
  await move(request, sent, "completed");
  await expect(status(page)).toHaveAttribute("data-status", "completed", { timeout: 15_000 });
  await expect(late(page)).toHaveCount(0);
});

test("a shop with no number has no such line; at a table it says to ask a member of staff", async ({ page, request }) => {
  const collected = await place(request, {}, quiet);
  await open(page, collected, quiet);
  await expect(status(page)).toHaveAttribute("data-status", "new");
  await expect(page.getByTestId("order-message")).toBeVisible();
  await expect(late(page)).toHaveCount(0);

  const id = `tkept${Date.now()}`;
  await call(request, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { __typename } }", { p: { areas: [], tables: [{ id, name: "Window 2", areaId: null }] } }, quiet);
  const { tableCodes } = await call<{ tableCodes: { tableId: string; code: string }[] }>(request, "{ tableCodes { tableId code } }", {}, quiet);
  const { joinTable } = await asSite<{ joinTable: { token: string } }>(request, quiet, "mutation($c: String) { joinTable(code: $c) { token } }", { c: tableCodes.find((entry) => entry.tableId === id)!.code });
  const served = await place(request, { tableToken: joinTable.token, customerName: "", phone: "" }, quiet);
  await open(page, served, quiet);
  await expect(late(page)).toHaveText("Late, or need to change or cancel? Ask a member of staff.");
  await expect(late(page).getByRole("link")).toHaveCount(0);
  await settled(page);
  expect(await spills(page)).toEqual([]);
  await pictures(page, "late-table");
  await speak(page, "zh");
  await expect(late(page)).toHaveText("等了很久，或想更改、取消訂單？請向員工查詢。");
});

test("an order to be paid at the counter shows no time until it is paid", async ({ page, request }) => {
  const sent = await place(request);
  await open(page, sent);
  await expect(page.getByTestId("order-message")).toContainText("Sent. The shop starts it once you have paid.");
  await expect(page.getByTestId("pay-at-counter")).toBeVisible();
  await expect(page.getByTestId("order-wait").or(page.getByTestId("order-queue"))).toHaveCount(0);
  await call(request, "mutation($id: ID!) { markOrderPaid(id: $id) { id } }", { id: sent.id });
  await expect(page.getByTestId("order-wait").or(page.getByTestId("order-queue"))).toBeVisible({ timeout: 15_000 });
});

/** The page's questions about an order, counted as they leave. */
function questions(page: Page) {
  let count = 0;
  page.on("request", (sent) => {
    if (sent.method() === "POST" && sent.url().startsWith(cloud) && (sent.postData() ?? "").includes("query Order(")) count += 1;
  });
  return () => count;
}
const hide = (page: Page, hidden: boolean) =>
  page.evaluate((hidden) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);

test("put back from Collected, the open page says so within a minute, and asks no more after half an hour", async ({ page, request }) => {
  const sent = await place(request);
  await paidFor(request, sent);
  await page.clock.install();
  const asked = questions(page);
  await open(page, sent);
  for (const to of ["preparing", "ready", "completed"]) await move(request, sent, to);
  await expect(status(page)).toHaveAttribute("data-status", "completed", { timeout: 15_000 });
  await putBack(request, sent);
  // Nothing tells the page: the live line ended at Collected.
  await page.clock.runFor(61_000);
  await expect(status(page)).toHaveAttribute("data-status", "preparing", { timeout: 15_000 });
  await expect(late(page)).toBeVisible();
  // And it is followed live again.
  await move(request, sent, "ready");
  await expect(status(page)).toHaveAttribute("data-status", "ready", { timeout: 15_000 });

  await move(request, sent, "completed");
  await expect(status(page)).toHaveAttribute("data-status", "completed", { timeout: 15_000 });
  await hide(page, true);
  const hidden = asked();
  await page.clock.runFor(5 * 60_000);
  expect(asked(), "nothing is asked while the page is out of sight").toBe(hidden);
  await hide(page, false);
  await expect.poll(asked).toBe(hidden + 1);
  await page.clock.fastForward(30 * 60_000);
  await page.clock.runFor(5_000);
  const after = asked();
  await page.clock.runFor(5 * 60_000);
  expect(asked(), "no more after half an hour").toBe(after);
});

test("put back from Collected, the line comes back on the menu within a minute", async ({ page, request }) => {
  const sent = await place(request);
  await paidFor(request, sent);
  await page.clock.install();
  await open(page, sent);
  await menu(page);
  await expect(lines(page)).toHaveCount(1);
  for (const to of ["preparing", "ready", "completed"]) await move(request, sent, to);
  await expect(lines(page)).toHaveCount(0, { timeout: 15_000 });
  // Loaded again, the menu still remembers it, out of sight.
  await page.reload();
  await expect(page.getByTestId("dish-81")).toBeVisible();
  await expect(lines(page)).toHaveCount(0);
  await putBack(request, sent);
  await page.clock.runFor(61_000);
  await expect(lines(page).getByTestId("your-order-state")).toHaveText("Being prepared", { timeout: 15_000 });
  await expect(numbers(page)).toHaveText([`${sent.number} · Your order`]);
});
