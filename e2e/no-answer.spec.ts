import { expect, test, type Page, type Route } from "@playwright/test";
import { toPay } from "./checkout";
import { cloud, cloudShopOn, cloudShopSkip, makeCloudShop, owner, standInStripe, type CloudShop } from "./cloud-shop";
import { orderLabel } from "../src/lib/format";

/**
 * A line that answers nothing (DAN-211, text 70): the phone has a signal and nothing comes back. A request is held on
 * its way to the cloud, and the page's own clock is moved on, so nothing here waits for real. A shop of its own.
 */
test.skip(!cloudShopOn, cloudShopSkip);

let shop: CloudShop;
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "noanswer");
  await request.dispose();
});

test.beforeEach(async ({ page }) => {
  await standInStripe(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
});

const WORDS = "The shop could not be reached. Check your connection, or call the shop.";
/** What an order that got no answer says: it may have arrived (DAN-211, text 76). */
const UNANSWERED = "We could not hear back from the shop. Your order may have arrived. Press the button again to check: the same order is never sent twice.";

/** Stops the page's clock, so that it moves only as far as it is told to. */
const stopClock = async (page: Page) => page.clock.pauseAt((await page.evaluate(() => Date.now())) + 500);

/** Holds each request to the cloud that `which` picks while the line is bad: no answer, and no failure either. */
async function badLine(page: Page, which: (asked: string) => boolean = () => true) {
  const line = { bad: true, held: [] as Route[] };
  await page.route(`${cloud}/graphql**`, async (route) => {
    if (!line.bad || !which(route.request().postData() ?? "")) return route.fallback();
    line.held.push(route);
  });
  return line;
}

test("a menu that gets no answer says so at 15 seconds, and opens with Try again once the line is back", async ({ page }) => {
  const line = await badLine(page);
  await page.goto(`/${shop.address}`);
  await expect.poll(() => line.held.length).toBeGreaterThan(0);
  await stopClock(page);
  const failed = page.getByTestId("shop-error");

  // Well short of the limit: the page's clock also runs by itself until it is stopped, longer on a slow machine.
  await page.clock.runFor(8_000);
  await expect(page.getByRole("status").filter({ hasText: "Opening the menu" })).toHaveCount(1);
  await expect(failed).toHaveCount(0);

  await page.clock.runFor(7_100);
  await expect(failed).toContainText(WORDS);

  line.bad = false;
  await page.clock.resume();
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("dish-1")).toBeVisible();
});

test("a slow line that does deliver is not cut off: a menu answered after 12 seconds opens", async ({ page }) => {
  const line = await badLine(page);
  // Stopped before the page is there: its clock moves only by the 12 seconds below, however slow the machine is.
  await stopClock(page);
  await page.goto(`/${shop.address}`);
  await expect.poll(() => line.held.length).toBe(1);
  await page.clock.runFor(12_000);
  await expect(page.getByTestId("shop-error")).toHaveCount(0);

  // Answered with the clock still standing, so no more time passes before the menu is there.
  line.bad = false;
  await line.held[0].continue();
  await expect(page.getByTestId("dish-1")).toBeVisible();
});

/** One egg fried rice, to pay at the counter, on the last step with its button. */
async function readyToSend(page: Page, name: string) {
  await page.goto(`/${shop.address}`);
  await page.getByRole("button", { name: /^Add: 81 / }).click();
  await page.getByTestId("basket-bar").click();
  await toPay(page, { payWith: "at_shop", name, phone: `07700 9${String(Date.now()).slice(-5)}` });
  return page.getByTestId("send-order");
}

/** The shop's orders under this name. */
async function ordersOf(page: Page, name: string) {
  const { orders } = await owner<{ orders: { number: number; customerName: string }[] }>(page.request, shop.token, "{ orders { number customerName } }");
  return orders.filter((order) => order.customerName === name);
}

/** Another address for each order: the cloud takes only so many from one. */
const caller = () => `10.70.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
const from = (route: Route, page: Page, address: string) => ({ ...route.request().headers(), origin: new URL(page.url()).origin, "do-connecting-ip": address });

/**
 * "Place order" has had no answer: it turns until 30 seconds, then says so and can be pressed again. Looked at well short
 * of that, as the page's clock also ran by itself before it was stopped; the unit tests prove the second.
 */
async function givesUpAt30(page: Page) {
  const send = page.getByTestId("send-order");
  await stopClock(page);
  await page.clock.runFor(20_000);
  await expect(send).toHaveAttribute("data-state", "busy");
  await expect(page.getByText(UNANSWERED)).toHaveCount(0);
  await page.clock.runFor(10_100);
  await expect(page.getByText(UNANSWERED)).toBeVisible();
  await expect(send).toHaveAttribute("data-state", "idle");
  await expect(send).toBeEnabled();
  await page.clock.resume();
}

test("an order that gets no answer says so at 30 seconds, and can be sent again", async ({ page }) => {
  const name = `Held ${Date.now()}`;
  const line = await badLine(page, (asked) => asked.includes("placeOrder("));
  const send = await readyToSend(page, name);
  await send.click();
  await expect.poll(() => line.held.length).toBe(1);
  await givesUpAt30(page);
  expect(await ordersOf(page, name)).toHaveLength(0);

  line.bad = false;
  const address = caller();
  await page.route(`${cloud}/graphql**`, (route) => route.fallback({ headers: from(route, page, address) }));
  await send.click();
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 10_000 });
  expect(await ordersOf(page, name)).toHaveLength(1);
});

test("an order that reached the shop, with only its answer lost, is opened by the second press and not made twice", async ({ page }) => {
  const name = `Unheard ${Date.now()}`;
  const address = caller();
  const keys: string[] = [];
  await page.route(`${cloud}/graphql**`, async (route) => {
    const asked = route.request().postData() ?? "";
    if (!asked.includes("placeOrder(")) return route.fallback();
    keys.push((JSON.parse(asked) as { variables: { input: { sendKey: string } } }).variables.input.sendKey);
    if (keys.length > 1) return route.fallback({ headers: from(route, page, address) });
    // The shop takes it, and the page is never told: not even that the line dropped.
    const answer = await route.fetch({ headers: from(route, page, address) });
    expect(await answer.json(), "the shop took the order").toMatchObject({ data: { placeOrder: { token: expect.any(String) } } });
  });
  // The page asks about the order by itself (DAN-211, text 76): the question is lost too, so that it is the press that finds it.
  await page.route(`${cloud}/graphql**`, (route) => ((route.request().postData() ?? "").includes("sentOrder(") ? route.abort("connectionreset") : route.fallback()));
  const send = await readyToSend(page, name);
  await send.click();
  await expect.poll(async () => (await ordersOf(page, name)).length).toBe(1);
  await givesUpAt30(page);

  await send.click();
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 10_000 });
  const placed = await ordersOf(page, name);
  expect(placed).toHaveLength(1);
  await expect(page.getByTestId("order-number")).toHaveText(orderLabel(placed[0].number));
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
});
