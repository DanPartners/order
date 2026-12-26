import { expect, test, type APIRequestContext, type BrowserContext, type Page } from "@playwright/test";
import { cloud, cloudShopOn, cloudShopSkip, makeCloudShop, owner, type CloudShop } from "./cloud-shop";
import { spills } from "./spills";

/**
 * Told when the order is ready (RK, 21 Dec 2026, DAN-187): the order's page
 * asks once the order is sent, and a customer who allows it has their phone
 * told, even locked or with the page closed.
 *
 * No push service is ever called from here. The browser's own "make me a
 * notification address" is replaced with a stand-in, and the page's two calls
 * to the cloud about notifications (`pushKey`, `notifyMe`) are answered in
 * the browser, so the cloud is never given an address to post to. Everything
 * else is real: the order, the shop moving it on, the page, the site's
 * security policy and its service worker, which is sent a message the way a
 * browser delivers one. What the cloud does with an address is tested in the
 * cloud (server/tests/public.rs).
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.setTimeout(120_000);

const SITE = "http://localhost:3001";
/** A key shaped as the cloud gives it: an uncompressed P-256 point, 65 bytes, base64url. */
const KEY_BYTES = [4, ...Array.from({ length: 64 }, (_, at) => at + 1)];
const KEY = Buffer.from(KEY_BYTES).toString("base64url");
const TAG = "0123456789abcdef0123456789abcdef";
const STAND_IN = "https://fcm.googleapis.com/fcm/send/e2e-stand-in";

let shop: CloudShop;
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "notify");
  await request.dispose();
});

const call = <T>(request: APIRequestContext, query: string, variables: Record<string, unknown> = {}) => owner<T>(request, shop.token, query, variables);

let placedSoFar = 0;
/** An order placed as the ordering site places it, to pay at the counter: with the shop at once. */
async function place(request: APIRequestContext): Promise<{ token: string; id: string }> {
  const n = ++placedSoFar;
  const placed = await request.post(`${cloud}/graphql?shop=${shop.address}`, {
    headers: { origin: SITE, "do-connecting-ip": `198.51.101.${n}` },
    data: {
      query: "mutation($i: PlaceOrderInput!) { placeOrder(input: $i) { token order { number } } }",
      variables: { i: { customerName: "Mei", phone: `07700 8${String(Date.now() + n).slice(-5)}`, notes: "", lines: [{ number: 81, qty: 1 }], payWith: "at_shop", allergensConfirmed: true, table: null } },
    },
  });
  const answer = (await placed.json()) as { data?: { placeOrder: { token: string; order: { number: number } } }; errors?: { message: string }[] };
  expect(answer.errors, JSON.stringify(answer.errors)).toBeUndefined();
  const { orders } = await call<{ orders: { id: string; number: number }[] }>(request, "{ orders { id number } }");
  return { token: answer.data!.placeOrder.token, id: orders.find((order) => order.number === answer.data!.placeOrder.order.number)!.id };
}
const move = (request: APIRequestContext, id: string, status: string) => call(request, "mutation($id: ID!, $s: OrderStatus!) { updateOrder(id: $id, status: $s) { id } }", { id, s: status });
const paid = (request: APIRequestContext, id: string) => call(request, "mutation($id: ID!) { markOrderPaid(id: $id) { id } }", { id });

type Asked = { token: string; endpoint: string; p256dh: string; auth: string; locale: string };

/**
 * The page's two calls about notifications, answered here instead of by the
 * cloud: its key (or none), and what it says to a phone's address. Every
 * other call goes to the cloud as usual. Answers what the page sent.
 */
async function standInCloud(page: Page, options: { key?: string | null; refuse?: string } = {}): Promise<Asked[]> {
  const asked: Asked[] = [];
  const answer = (body: unknown) => ({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": SITE }, body: JSON.stringify(body) });
  await page.route(`${cloud}/graphql?shop=*`, async (route) => {
    const sent = route.request().method() === "POST" ? (route.request().postDataJSON() as { query?: string; variables?: Asked } | null) : null;
    if (sent?.query?.includes("pushKey")) return route.fulfill(answer({ data: { pushKey: options.key === undefined ? KEY : options.key } }));
    if (sent?.query?.includes("notifyMe")) {
      asked.push(sent.variables!);
      return route.fulfill(answer(options.refuse ? { data: null, errors: [{ message: "Refused.", extensions: { code: options.refuse } }] } : { data: { notifyMe: TAG } }));
    }
    return route.fallback();
  });
  return asked;
}

/** A browser that would make a notification address: here it hands back a stand-in, and no push service hears of it. */
async function standInPhone(context: BrowserContext, answer: "granted" | "asks-and-is-refused" = "granted") {
  if (answer === "granted") await context.grantPermissions(["notifications"], { origin: SITE });
  await context.addInitScript(
    ({ endpoint, refused }) => {
      const made: { userVisibleOnly?: boolean; key: number[] }[] = [];
      (window as unknown as { __made: typeof made }).__made = made;
      if (!("PushManager" in window)) return;
      PushManager.prototype.subscribe = async function (options?: PushSubscriptionOptionsInit) {
        made.push({ userVisibleOnly: options?.userVisibleOnly, key: Array.from(new Uint8Array(options?.applicationServerKey as ArrayBuffer)) });
        return { endpoint, toJSON: () => ({ endpoint, keys: { p256dh: "stand-in-key", auth: "stand-in-secret" } }), unsubscribe: async () => true } as unknown as PushSubscription;
      };
      PushManager.prototype.getSubscription = async () => null;
      if (refused) {
        // Not yet asked; and the customer says no when the browser asks.
        Object.defineProperty(Notification, "permission", { get: () => "default" });
        Notification.requestPermission = async () => "denied";
      }
    },
    { endpoint: STAND_IN, refused: answer !== "granted" },
  );
}

async function openOrder(page: Page, token: string) {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(`/${shop.address}/order/${token}`);
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
}
const card = (page: Page) => page.getByTestId("notify-me");
const speak = (page: Page, language: string) => page.getByRole("button", { name: language === "en" ? "EN" : "中文", exact: true }).click();

/** The card as it stands, on each small phone and in each language: nothing runs out of its box. */
async function nothingSpills(page: Page, state: string) {
  for (const width of [320, 360]) {
    await page.setViewportSize({ width, height: 740 });
    for (const language of ["en", "zh"]) {
      await speak(page, language);
      await page.evaluate(() => document.fonts.ready);
      await expect.poll(() => spills(page), { message: `${state}, ${width}px wide, in ${language}`, timeout: 6_000 }).toEqual([]);
      if (process.env.DAN_LOOK && width === 360) await page.screenshot({ path: `${process.env.DAN_LOOK}/notify-${state.replace(/[^a-z0-9]+/gi, "-")}-${language}.png`, fullPage: true });
    }
  }
  await speak(page, "en");
}

test("a sent order asks; allowed, the cloud is given this phone for this order, and Ready closes the card", async ({ page, context, request }) => {
  await standInPhone(context);
  const asked = await standInCloud(page);
  const order = await place(request);
  await openOrder(page, order.token);

  // Sent: the page asks, and says what is kept.
  await expect(card(page)).toBeVisible({ timeout: 15_000 });
  await expect(card(page)).toHaveAttribute("data-state", "offer");
  await expect(card(page)).toContainText("Tell me when my order is ready");
  await expect(card(page)).toContainText("kept only until");
  await nothingSpills(page, "asking");
  expect(asked).toEqual([]);

  await page.getByTestId("notify-allow").click();
  await expect(card(page)).toHaveAttribute("data-state", "on", { timeout: 15_000 });
  await expect(page.getByTestId("notify-on")).toContainText("We will tell you when it is ready");
  await expect(page.getByTestId("notify-allow")).toHaveCount(0);
  await nothingSpills(page, "on");

  // The cloud was given the order's link with the address the browser made for the cloud's key, once.
  expect(asked).toEqual([{ token: order.token, endpoint: STAND_IN, p256dh: "stand-in-key", auth: "stand-in-secret", locale: "en" }]);
  expect(await page.evaluate(() => (window as unknown as { __made: unknown[] }).__made)).toEqual([{ userVisibleOnly: true, key: KEY_BYTES }]);
  // The site's own service worker is running: the security policy lets it start.
  const worker = await page.evaluate(async () => (await navigator.serviceWorker.getRegistration("/"))?.active?.scriptURL ?? null);
  expect(worker).toBe(`${SITE}/sw.js`);
  // The page to open from the notification is kept on the phone, under the notification's own name.
  const kept = await page.evaluate(async (tag) => (await (await caches.open("dan-notify")).match(`/__notify/${tag}`))?.text() ?? null, TAG);
  expect(kept).toBe(`${SITE}/${shop.address}/order/${order.token}`);

  // Coming back to the page, it is still on, and nothing is asked again.
  await page.reload();
  await expect(card(page)).toHaveAttribute("data-state", "on", { timeout: 15_000 });
  expect(asked).toHaveLength(1);

  // The cloud's message, delivered to the worker as a browser delivers it: the notification is shown.
  const client = await context.newCDPSession(page);
  const registrations: { registrationId: string; scopeURL: string }[] = [];
  client.on("ServiceWorker.workerRegistrationUpdated", (event: { registrations: { registrationId: string; scopeURL: string }[] }) => registrations.push(...event.registrations));
  await client.send("ServiceWorker.enable");
  await expect.poll(() => registrations.find((entry) => entry.scopeURL === `${SITE}/`)?.registrationId ?? null).not.toBeNull();
  await client.send("ServiceWorker.deliverPushMessage", {
    origin: SITE,
    registrationId: registrations.find((entry) => entry.scopeURL === `${SITE}/`)!.registrationId,
    data: JSON.stringify({ title: "Order #0001 is ready to collect", body: shop.name, tag: TAG }),
  });
  const shown = () =>
    page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration("/");
      return (await registration!.getNotifications()).map((note) => ({ title: note.title, body: note.body, tag: note.tag }));
    });
  await expect.poll(shown, { timeout: 15_000 }).toEqual([{ title: "Order #0001 is ready to collect", body: shop.name, tag: TAG }]);

  // Ready: nothing left to be told, and the card's space closes. Collected, the phone forgets the page's address.
  await paid(request, order.id);
  await move(request, order.id, "preparing");
  await expect(card(page)).toBeVisible();
  await move(request, order.id, "ready");
  await expect(page.getByTestId("order-ready")).toBeVisible({ timeout: 15_000 });
  await expect(card(page)).toHaveCount(0, { timeout: 10_000 });
  await move(request, order.id, "completed");
  await expect(page.getByTestId("order-status")).toHaveAttribute("data-status", "completed", { timeout: 15_000 });
  await expect.poll(() => page.evaluate(async (tag) => Boolean(await (await caches.open("dan-notify")).match(`/__notify/${tag}`)), TAG)).toBe(false);
  // And the notification leaves with it: tapped now, it would have no page to open (DAN-276).
  await expect.poll(shown).toEqual([]);
});

test("the cloud is told the customer's language", async ({ page, context, request }) => {
  await standInPhone(context);
  const asked = await standInCloud(page);
  const order = await place(request);
  await openOrder(page, order.token);
  await speak(page, "zh");
  await expect(card(page)).toContainText("訂單準備好時通知我", { timeout: 15_000 });
  await page.getByTestId("notify-allow").click();
  await expect(card(page)).toHaveAttribute("data-state", "on", { timeout: 15_000 });
  // The page's own name for Chinese; the cloud takes anything that starts "zh".
  expect(asked.map((entry) => entry.locale)).toEqual(["zh-Hant"]);
});

test("nothing is offered where it could not work", async ({ browser, request }) => {
  const order = await place(request);
  const look = async (prepare: (context: BrowserContext, page: Page) => Promise<void>) => {
    const context = await browser.newContext({ baseURL: SITE });
    const page = await context.newPage();
    await prepare(context, page);
    await openOrder(page, order.token);
    // The page has settled: the bill is there, and the page's questions to the cloud are answered.
    await expect(page.getByTestId("order-status")).toHaveAttribute("data-status", "new");
    await page.waitForLoadState("networkidle");
    const count = await card(page).count();
    await context.close();
    return count;
  };

  // A cloud that cannot notify.
  expect(
    await look(async (context, page) => {
      await standInPhone(context);
      await standInCloud(page, { key: null });
    }),
  ).toBe(0);
  // A customer who has blocked notifications from this site.
  expect(
    await look(async (context, page) => {
      await standInPhone(context);
      await context.addInitScript(() => Object.defineProperty(Notification, "permission", { get: () => "denied" }));
      await standInCloud(page);
    }),
  ).toBe(0);
  // A browser with no push at all: an iPhone's Safari, off the Home Screen.
  expect(
    await look(async (context, page) => {
      await context.grantPermissions(["notifications"], { origin: SITE });
      await context.addInitScript(() => {
        delete (window as unknown as { PushManager?: unknown }).PushManager;
      });
      await standInCloud(page);
    }),
  ).toBe(0);
  // And, to be sure the three above could have shown it: this one does.
  expect(
    await look(async (context, page) => {
      await standInPhone(context);
      await standInCloud(page);
    }),
  ).toBe(1);
});

test("a customer who says no is told how to change their mind, and the cloud hears nothing", async ({ page, context, request }) => {
  await standInPhone(context, "asks-and-is-refused");
  const asked = await standInCloud(page);
  const order = await place(request);
  await openOrder(page, order.token);
  await page.getByTestId("notify-allow").click();
  await expect(card(page)).toHaveAttribute("data-state", "blocked", { timeout: 15_000 });
  await expect(page.getByTestId("notify-problem")).toContainText("blocked");
  await expect(page.getByTestId("notify-allow")).toHaveCount(0);
  await nothingSpills(page, "blocked");
  expect(asked).toEqual([]);
  expect(await page.evaluate(async () => Boolean(await navigator.serviceWorker.getRegistration("/")))).toBe(false);
});

test("when the cloud will not take it, the page says so and can be tried again", async ({ page, context, request }) => {
  await standInPhone(context);
  const asked = await standInCloud(page, { refuse: "rate_limited" });
  const order = await place(request);
  await openOrder(page, order.token);
  await page.getByTestId("notify-allow").click();
  await expect(card(page)).toHaveAttribute("data-state", "problem", { timeout: 15_000 });
  await expect(page.getByTestId("notify-problem")).toBeVisible();
  await expect(page.getByTestId("notify-allow")).toBeEnabled();
  await nothingSpills(page, "could not be set up");
  expect(asked).toHaveLength(1);
});
