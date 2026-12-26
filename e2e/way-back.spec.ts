import { expect, test, type APIRequestContext, type Browser, type BrowserContextOptions, type Page, type WebSocketRoute } from "@playwright/test";
import { toCheck, toPay } from "./checkout";
import { cardAsked, cardPaid, cloud, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, standInStripe, stripeThere, type CloudShop } from "./cloud-shop";

/**
 * A paid customer's way back to the order (DAN-276), on a shop of the spec's
 * own in a local Dan cloud (e2e/cloud-shop.ts): a bill that waits for its
 * payment opens the order's page when the shop has ended the order, with no
 * PAID stamp; a page opened on a step of an empty bill shows the menu; a page
 * that fails to load says so, and that an order just sent is safe. No real
 * payment.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.setTimeout(150_000);

const SITE = "http://localhost:3001";
const PHONE = { width: 390, height: 844 };
const SMALL = { width: 320, height: 568 };
const WIDE = { width: 1280, height: 800 };
/** The shop's colour, so that a page in Dan's own colours is told apart. */
const COLOUR = "#2e6b4f";

let shop: CloudShop;
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "wayback");
  await owner(request, shop.token, "mutation($c: String) { setBrandColour(colour: $c) { __typename } }", { c: COLOUR });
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

/** What the page asks of this site: how often for an order's page, and whether nothing has been on its way for a second. */
function watchSite(page: Page) {
  const open = new Set<unknown>();
  let asked = 0;
  let last = Date.now();
  page.on("request", (sent) => {
    if (!sent.url().startsWith(SITE)) return;
    if (/\/order\/[0-9a-f]{32,64}/.test(new URL(sent.url()).pathname)) asked += 1;
    open.add(sent);
    last = Date.now();
  });
  const ended = (sent: unknown) => {
    if (open.delete(sent)) last = Date.now();
  };
  page.on("requestfinished", ended);
  page.on("requestfailed", ended);
  return { ordersPage: () => asked, quiet: () => open.size === 0 && Date.now() - last > 1_000 };
}

/** Nothing on the page is still arriving: what never ends (a live dot, a shimmer) aside. */
const settled = (page: Page) =>
  page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running" || animation.effect?.getComputedTiming().iterations === Infinity));

const stamps = (page: Page) => page.evaluate(() => (window as unknown as { stamps: string[] }).stamps);
const chinese = (page: Page) => page.getByRole("button", { name: "中文", exact: true }).first().click();
const english = (page: Page) => page.getByRole("button", { name: "EN", exact: true }).first().click();
const addRice = (page: Page) => page.getByRole("button", { name: /^(Add: |加入.*)81 / }).first().click();
const step = (page: Page) => page.getByTestId("checkout-step");
const status = (page: Page) => page.getByTestId("order-status");
const strip = (page: Page) => page.getByTestId("your-order");

/** Egg fried rice on the bill, and through its steps to the card. */
async function toTheCard(page: Page, language: "en" | "zh" = "en", note = "") {
  await page.goto(`/${shop.address}`);
  if (language === "zh") await chinese(page);
  await addRice(page);
  if ((page.viewportSize()?.width ?? 0) < 1024) await page.getByTestId("basket-bar").click();
  if (note) await writeNote(page, note);
  await toPay(page);
}

async function writeNote(page: Page, note: string) {
  await toCheck(page);
  await page.getByTestId("add-note").click();
  await page.locator("#notes").fill(note);
}

/** From the order's page back to the menu, and a new order begun: nothing typed or ticked for the last one is on it. */
async function startsAfresh(page: Page, says: string, add: (page: Page) => Promise<void> = addRice) {
  await page.goBack();
  await expect(page, says).not.toHaveURL(/\/order\//);
  await add(page);
  await page.getByTestId("basket-bar").click();
  await page.getByTestId("checkout-next").click();
  await expect(step(page), says).toHaveAttribute("data-step", "check");
  await expect(page.getByTestId("allergen-confirm"), says).not.toBeChecked();
  await expect(page.locator("#notes"), says).toHaveCount(0);
}

async function pressPay(page: Page) {
  await page.getByTestId("send-order").click();
  await cardAsked(page);
}

const orderIds = async (request: APIRequestContext, at: CloudShop = shop) => (await owner<{ orders: { id: string }[] }>(request, at.token, "{ orders { id } }")).orders.map((order) => order.id);

/** The shop's side of the payment just made: the shop has the order, and this is its id. */
async function arrives(request: APIRequestContext, at: CloudShop = shop): Promise<string> {
  const before = await orderIds(request, at);
  await cardPaid(request, at);
  let id: string | undefined;
  await expect
    .poll(async () => (id = (await orderIds(request, at)).find((one) => !before.includes(one))), { timeout: 10_000 })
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
    await toTheCard(one.page, "en", "Blue door");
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
    // A tick given for one order never stands for the next.
    if (one.says) await startsAfresh(one.page, one.name);
    await one.context.close();
  }
});

test("an order whose time to pay ran out stays on the bill, which says so", async ({ browser, request }) => {
  const one = await customer(browser);
  await toTheCard(one.page);
  await stripeThere(one.page);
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
  // While the bank has not answered the bill takes no press, so no button stands there that would not answer one.
  await expect(one.page.getByTestId("pay-lapsed").locator("button")).toHaveCount(0);
  // The bank's own answer comes at last, a no, and the bill can be used again. The customer goes back to the dishes from
  // there: no page was on its way to take them off the bill.
  await one.page.evaluate(() => {
    const stripe = (window as unknown as { stubStripe: { decline: string; release: () => void } }).stubStripe;
    stripe.decline = "Your card was declined.";
    stripe.release();
  });
  await one.page.getByTestId("pay-lapsed").getByRole("button", { name: "Back to the bill" }).click();
  await expect(step(one.page)).toHaveAttribute("data-step", "order");
  await expect(one.page.getByTestId("checkout-line")).toHaveCount(1);
  await expect(one.page).not.toHaveURL(/\/order\//);
  expect(await stamps(one.page)).toEqual([]);
  // Given up, so the menu keeps no line that says it was not paid (DAN-276).
  await expect.poll(() => one.page.evaluate((code) => Object.entries(localStorage).some(([key, value]) => /dan\.(latest|orders)/.test(key) && value.includes(code)), token)).toBe(false);
  await expect(one.page.getByTestId("your-order")).toHaveCount(0);
  await one.context.close();
});

const reject = (request: APIRequestContext, id: string, at: CloudShop = shop) => owner(request, at.token, "mutation($id: ID!) { rejectOrder(id: $id) { id } }", { id });

async function lineShot(page: Page, name: string) {
  const folder = process.env.DAN_PICTURES;
  if (!folder) return;
  for (const size of [SMALL, PHONE]) {
    await page.setViewportSize(size);
    for (const [language, speak] of [["en", english], ["zh", chinese]] as const) {
      await speak(page);
      await settled(page);
      await page.screenshot({ path: `${folder}/${name}-${size.width}-${language}.png` });
    }
    await english(page);
  }
}

test("an order paid by card and then turned down keeps its line above the menu, with why, until its page is opened", async ({ browser, request }) => {
  const one = await customer(browser, { live: true });
  await toTheCard(one.page);
  await pressPay(one.page);
  const id = await arrives(request);
  await expect(status(one.page)).toBeVisible({ timeout: 20_000 });
  await one.page.goto(`/${shop.address}`);
  await expect(strip(one.page)).toBeVisible({ timeout: 15_000 });
  await reject(request, id);
  const state = one.page.getByTestId("your-order-state");
  await expect(state).toHaveText("The shop could not take your order", { timeout: 15_000 });
  await one.page.reload();
  await expect(state).toHaveText("The shop could not take your order", { timeout: 15_000 });
  await expect(one.page.getByTestId("your-order-number")).toHaveText(/^#\d{4} · Your order$/);
  await expect(one.page.getByTestId("your-order-follow")).toHaveText("See why");
  await lineShot(one.page, "card-turned-down");
  await chinese(one.page);
  await expect(state).toHaveText("店舖未能接你的訂單");
  await expect(one.page.getByTestId("your-order-follow")).toHaveText("查看原因");
  await english(one.page);
  await strip(one.page).click();
  await expect(status(one.page)).toHaveAttribute("data-status", "cancelled", { timeout: 15_000 });
  await one.page.goto(`/${shop.address}`);
  await expect(one.page.getByTestId("shop-hero")).toBeVisible();
  await expect(strip(one.page)).toHaveCount(0);
  await one.context.close();
});

/**
 * The next time the phone asks for `asked`, its payment has gone through meanwhile and the shop has turned the order down.
 * Nothing else the phone asks is answered until then, so what it is told is the answer to that.
 */
async function turnedDownBehindIt(page: Page, request: APIRequestContext, asked: string, at: CloudShop = shop) {
  let meanwhile = false;
  await page.route(`${cloud}/graphql**`, async (route) => {
    if (meanwhile) return route.abort("connectionreset");
    if (!(route.request().postData() ?? "").includes(asked)) return route.fallback();
    meanwhile = true;
    await reject(request, await arrives(request, at), at);
    meanwhile = false;
    await route.fallback();
  });
}

/** The order's page, opened on an order the shop has turned down, with no stamp on the way. */
async function turnedDown(page: Page) {
  await expect(status(page)).toHaveAttribute("data-status", "cancelled", { timeout: 20_000 });
  await expect(page.getByRole("main")).toContainText("Sorry, the shop could not take your order this time.");
  expect(await stamps(page)).toEqual([]);
}

async function refuseCard(page: Page) {
  await stripeThere(page);
  await page.evaluate(() => void ((window as unknown as { stubStripe: { decline: string } }).stubStripe.decline = "Your card was declined."));
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("pay-failed")).toBeVisible();
}

test("sent again after its answer was lost, the order the shop has since turned down opens with no stamp, and the next starts afresh", async ({ browser, request }) => {
  const one = await customer(browser);
  const before = await orderIds(request);
  // The order reaches the shop, and its answer never reaches the phone.
  let lost = false;
  await one.page.route(`${cloud}/graphql**`, async (route) => {
    if (lost || !(route.request().postData() ?? "").includes("placeOrder(")) return route.fallback();
    lost = true;
    await route.fetch({ headers: { ...route.request().headers(), "do-connecting-ip": caller() } });
    await route.abort("connectionreset");
  });
  await one.page.goto(`/${shop.address}`);
  await addRice(one.page);
  await one.page.getByTestId("basket-bar").click();
  await writeNote(one.page, "Blue door");
  await toPay(one.page, { payWith: "at_shop", name: "Dev Patel", phone: "07700 900123" });
  await one.page.getByTestId("send-order").click();
  let id: string | undefined;
  await expect.poll(async () => (id = (await orderIds(request)).find((other) => !before.includes(other))), { timeout: 10_000 }).toBeDefined();
  await reject(request, id!);
  await expect(one.page.getByTestId("send-order")).toBeEnabled();
  await expect(one.page).not.toHaveURL(/\/order\//);
  await one.page.getByTestId("send-order").click();
  await turnedDown(one.page);
  expect((await orderIds(request)).length, "no second order").toBe(before.length + 1);
  await startsAfresh(one.page, "sent again");
  await asksForTheNameAgain(one.page);
  await one.context.close();
});

/** At the counter, the new order asks for a name again, and has none. */
async function asksForTheNameAgain(page: Page) {
  await toPay(page, { payWith: "at_shop" });
  await expect(page.getByLabel("Name")).toHaveValue("");
  await expect(page.getByLabel("Phone number")).toHaveValue("");
}

test("'Pay another way' finds the payment went through and the order turned down: its page, no stamp, and the next starts afresh", async ({ browser, request }) => {
  const one = await customer(browser);
  await toTheCard(one.page, "en", "Blue door");
  await refuseCard(one.page);
  await turnedDownBehindIt(one.page, request, "giveUpPayment(");
  await one.page.getByTestId("pay-another-way").click();
  await turnedDown(one.page);
  await startsAfresh(one.page, "pay another way");
  await one.context.close();
});

/**
 * A dish on the table's bill, once the shop has taken it. With the live channel refused the phone has not yet read that
 * the cart went to the shop: its first try is refused, and it reads the cart and tries again by itself.
 */
async function addAtTable(page: Page) {
  const taken = page.waitForResponse(async (response) => (response.request().postData() ?? "").includes("addToTableCart(") && !((await response.json()) as { errors?: unknown }).errors);
  await addRice(page);
  await taken;
}

test("a table's 'Back to the bill' finds the payment went through and the order turned down: its page, no stamp, and the next starts afresh", async ({ browser, request }) => {
  const { at, path } = await aTable(request, "waypaying");
  const one = await customer(browser);
  await one.page.goto(path);
  await expect(one.page.getByTestId("ordering-for")).toBeVisible({ timeout: 15_000 });
  await addRice(one.page);
  await one.page.getByTestId("basket-bar").click();
  await writeNote(one.page, "Blue door");
  await toPay(one.page);
  await refuseCard(one.page);
  await turnedDownBehindIt(one.page, request, "cancelTablePayment(", at);
  await one.page.getByTestId("pay-back-to-bill").click();
  await turnedDown(one.page);
  await startsAfresh(one.page, "back to the bill", addAtTable);
  await one.context.close();
});

/** The menu, with no step left in the address. */
async function menu(page: Page, says: string) {
  await expect(page.getByRole("button", { name: /^(Add: |加入.*)81 / }).first(), says).toBeVisible({ timeout: 15_000 });
  await expect(page, says).not.toHaveURL(/#/);
  await expect(step(page), says).toBeHidden();
}

for (const [name, size] of [["beside the menu", WIDE], ["on a phone", PHONE]] as const) {
  test(`a reload on the last step leaves the menu and the way to the order, ${name}`, async ({ browser }, info) => {
    // After a refused card.
    const refused = await customer(browser, { viewport: size });
    await toTheCard(refused.page);
    await stripeThere(refused.page);
    await refused.page.evaluate(() => void ((window as unknown as { stubStripe: { decline: string } }).stubStripe.decline = "Your card was declined."));
    await refused.page.getByTestId("send-order").click();
    await expect(refused.page.getByTestId("pay-failed")).toBeVisible();
    await expect(refused.page).toHaveURL(/#pay$/);
    await refused.page.reload();
    await menu(refused.page, "after a refused card");
    await expect(strip(refused.page)).toBeVisible();
    await settled(refused.page);
    if (process.env.DAN_PICTURES) await refused.page.screenshot({ path: `${process.env.DAN_PICTURES}/menu-after-reload-${size.width}.png` });
    else await refused.page.screenshot({ path: info.outputPath(`menu-after-reload-${size.width}.png`) });
    await refused.context.close();

    // After paying, before the shop has said it has the money.
    const paid = await customer(browser, { viewport: size });
    await toTheCard(paid.page);
    await pressPay(paid.page);
    await expect(paid.page).toHaveURL(/#pay$/);
    await paid.page.reload();
    await menu(paid.page, "after paying");
    await expect(strip(paid.page)).toBeVisible();
    await paid.context.close();
  });
}

test("a step of the bill opened with nothing on the bill shows the menu, beside the menu too", async ({ browser }) => {
  for (const size of [WIDE, PHONE]) {
    for (const address of [`/${shop.address}/checkout`, `/${shop.address}#pay`, `/${shop.address}#check`]) {
      const one = await customer(browser, { viewport: size });
      await one.page.goto(address);
      await menu(one.page, `${address} at ${size.width}`);
      await one.context.close();
    }
  }
});

/** A shop of its own that serves at one table: the shop, and the path on the table's card. */
async function aTable(request: APIRequestContext, label: string) {
  const at = await makeCloudShop(request, label);
  await owner(request, at.token, "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", { s: serving("table") });
  const table = `${label}${Date.now()}`;
  await owner(request, at.token, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id } } }", { p: { areas: [], tables: [{ id: table, name: "1", areaId: null }] } });
  const { tableCodes } = await owner<{ tableCodes: { tableId: string; code: string }[] }>(request, at.token, "{ tableCodes { tableId code } }");
  return { at, path: `/${at.address}/t/${tableCodes.find((entry) => entry.tableId === table)!.code}` };
}

test("beside the menu at a table, a reload keeps the step while the table's bill has dishes on it", async ({ browser, request }) => {
  const { path } = await aTable(request, "waytable");
  // The table's shared bill comes by the live channel.
  const one = await customer(browser, { viewport: WIDE, live: true });
  await one.page.goto(path);
  await expect(one.page.getByTestId("ordering-for")).toBeVisible();
  await addRice(one.page);
  await toCheck(one.page);
  await expect(one.page).toHaveURL(/#check$/);
  await one.page.reload();
  await expect(one.page.getByTestId("checkout-total")).toHaveText("£3.90", { timeout: 15_000 });
  await expect(step(one.page)).toHaveAttribute("data-step", "check");
  await expect(one.page).toHaveURL(/#check$/);
  await one.context.close();
});

const FAILED = {
  en: { says: ["This page did not load.", "If you have just ordered, your order is safe."], again: "Try again" },
  zh: { says: ["這一頁未能載入。", "如果你剛剛送出了訂單，訂單並沒有遺失。"], again: "再試一次" },
};

/** The error page as it stands, in each language on each small phone: its words, no more than the screen's width, and a button big enough. */
async function lookAtFailed(page: Page, info: { outputPath: (name: string) => string }) {
  for (const size of [SMALL, PHONE]) {
    await page.setViewportSize(size);
    for (const language of ["en", "zh"] as const) {
      await (language === "en" ? english : chinese)(page);
      const failed = page.getByTestId("page-failed");
      for (const words of FAILED[language].says) await expect(failed).toContainText(words);
      const again = failed.getByRole("button", { name: FAILED[language].again, exact: true });
      expect((await again.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
      await page.evaluate(() => document.fonts.ready);
      await settled(page);
      const name = `failed-${size.width}x${size.height}-${language}.png`;
      await page.screenshot({ path: process.env.DAN_PICTURES ? `${process.env.DAN_PICTURES}/${name}` : info.outputPath(name) });
    }
  }
}

for (const then of ["Try again", "Back"] as const) {
  test(`the order's page fails to load after the PAID stamp: the site says so, and ${then} leads to the order`, async ({ browser, request }, info) => {
    const one = await customer(browser);
    await toTheCard(one.page, "zh");
    const accent = () => one.page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--dan-accent").trim());
    const colour = await accent();
    const site = watchSite(one.page);
    // From here on no file of the site arrives, so the order's page cannot be had.
    const block = (route: import("@playwright/test").Route) => route.abort("connectionreset");
    await one.context.route("**/_next/static/**", block);
    await pressPay(one.page);
    await arrives(request);
    const failed = one.page.getByTestId("page-failed");
    await expect(failed).toBeVisible({ timeout: 20_000 });
    // The bill that lifted off is gone at once, so that the words are read.
    await expect(one.page.locator(".slip-away")).toHaveCount(0, { timeout: 2_000 });
    await expect(one.page).toHaveURL(/\/order\/[0-9a-f]{32,64}$/);
    for (const words of FAILED.zh.says) await expect(failed).toContainText(words);
    // The shop's own colours, nobody to call, and nothing of the fault itself.
    expect(await accent()).toBe(colour);
    await expect(failed.locator("a[href^='tel:']")).toHaveCount(0);
    await expect(one.page.locator("body")).not.toContainText(/error|chunk|failed|couldn.t/i);
    await expect.poll(site.quiet, { timeout: 15_000 }).toBe(true);
    await one.context.unroute("**/_next/static/**", block);

    if (then === "Try again") {
      await lookAtFailed(one.page, info);
      await chinese(one.page);
      await failed.getByRole("button", { name: FAILED.zh.again, exact: true }).click();
      await expect(status(one.page)).toBeVisible({ timeout: 20_000 });
      await expect(one.page.getByTestId("order-number")).toContainText("#");
      await expect(failed).toHaveCount(0);
    } else {
      await one.page.goBack();
      await expect(one.page).not.toHaveURL(/\/order\//);
      // The line that leads to the order is there at once, and leads to it: not to this page again.
      await expect(strip(one.page)).toBeVisible({ timeout: 15_000 });
      await expect(one.page).not.toHaveURL(/#/);
      await strip(one.page).click();
      await expect(status(one.page)).toBeVisible({ timeout: 20_000 });
      await expect(failed).toHaveCount(0);
    }
    await one.context.close();
  });
}

test("the line to the site breaks as the bill is stamped: the order's page was fetched on the last step, and opens", async ({ browser, request }) => {
  const one = await customer(browser);
  const site = watchSite(one.page);
  await toTheCard(one.page);
  await pressPay(one.page);
  await expect.configure({ soft: true }).poll(site.ordersPage, { message: "the order's page is asked for while the bill still waits", timeout: 10_000 }).toBeGreaterThan(0);
  await expect.poll(site.quiet, { timeout: 15_000 }).toBe(true);
  // Nothing more comes from the site; the shop's cloud still answers, so the bill is stamped.
  await one.context.route(`${SITE}/**`, (route) => route.abort("connectionreset"));
  await arrives(request);
  await expect(status(one.page)).toBeVisible({ timeout: 20_000 });
  await expect(one.page.getByTestId("order-number")).toContainText("#");
  await expect(one.page.getByTestId("page-failed")).toHaveCount(0);
  expect(await stamps(one.page)).toContain("paid");
  await one.context.close();
});

for (const [language, locale, lang] of [["en", "en-GB", "en"], ["zh", "zh-HK", "zh-Hant"]] as const) {
  test(`a fault in the page around every screen is said too, in the browser's language, with no shop needed (${language})`, async ({ browser }) => {
    // `isMobile`: the page is laid out as a phone lays it out, by the width the page itself asks for.
    const one = await customer(browser, { viewport: SMALL, locale, isMobile: true, hasTouch: true });
    // A browser that cannot say how wide it is: every screen with the shop's bar fails, the error page among them.
    await one.page.addInitScript(() => {
      (window as unknown as { asks: typeof window.matchMedia }).asks = window.matchMedia.bind(window);
      window.matchMedia = () => {
        throw new Error("e2e: no media queries");
      };
    });
    await one.page.goto(`/${shop.address}`);
    const failed = one.page.getByTestId("page-failed");
    await expect(failed).toBeVisible({ timeout: 20_000 });
    for (const words of FAILED[language].says) await expect(failed).toContainText(words);
    await expect(one.page.locator("html")).toHaveAttribute("lang", lang);
    await expect(one.page.locator('meta[name="viewport"]')).toHaveAttribute("content", /width=device-width/);
    await expect(one.page).toHaveTitle(FAILED[language].says[0]);
    await expect(one.page.locator("body")).not.toContainText(/e2e|error/i);
    const again = failed.getByRole("button", { name: FAILED[language].again, exact: true });
    for (const size of [SMALL, PHONE]) {
      await one.page.setViewportSize(size);
      await expect.poll(() => one.page.evaluate(() => window.innerWidth)).toBe(size.width);
      expect((await again.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      expect(await one.page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
      await one.page.evaluate(() => document.fonts.ready);
      await settled(one.page);
      const name = `failed-no-bar-${size.width}x${size.height}-${language}.png`;
      await one.page.screenshot({ path: process.env.DAN_PICTURES ? `${process.env.DAN_PICTURES}/${name}` : test.info().outputPath(name) });
    }
    // The fault passes, and Try again brings the page.
    await one.page.evaluate(() => void (window.matchMedia = (window as unknown as { asks: typeof window.matchMedia }).asks));
    await again.click();
    await expect(one.page.getByRole("button", { name: /^(Add: |加入.*)81 / }).first()).toBeVisible({ timeout: 20_000 });
    await expect(failed).toHaveCount(0);
    await one.context.close();
  });
}
