import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { toCheck, toPay } from "./checkout";
import { cardAsked, cloud, cloudShopOn, cloudShopSkip, fakeStripe, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";
import { spills } from "./spills";

/**
 * A table's bill while a card payment for it waits (DAN-211, texts 05 and 26):
 * why the payment could not be given up, the line every phone at the table
 * reads while the bank is still working on it, and the two ways on for the
 * guest whose payment waits; and what a guest reads where the payment had gone
 * through after all. On a shop of the spec's own in a local Dan cloud,
 * with Stripe.js and Stripe stood in for. Each test has a table and caller
 * addresses of its own. DAN_PICTURES names a folder for pictures.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.setTimeout(150_000);

const WORDS = {
  en: {
    button: "EN",
    waiting: "Your payment for this order is still waiting.",
    carryOn: "Carry on paying",
    change: "Change order",
    back: "Back to the bill",
    atBank: "Your bank is still working on this payment. It may still go through: wait a moment before you pay again.",
    notStopped: "We could not stop the payment just now. Try again in a moment.",
    wentThrough: "Your payment went through, so the order is with the shop.",
  },
  zh: {
    button: "中文",
    waiting: "這張單正等待你付款。",
    carryOn: "繼續付款",
    change: "修改訂單",
    back: "返回賬單",
    atBank: "銀行仍在處理這筆付款，可能仍會成功，請稍候，不要重複付款。",
    notStopped: "暫時未能停止這筆付款，請稍後再試。",
    wentThrough: "你已付款，訂單已送到店舖。",
  },
};
type Language = keyof typeof WORDS;

let shop: CloudShop;
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "waits");
  await owner(request, shop.token, "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", { s: serving("table") });
  await request.dispose();
});

let tables = 0;
/** A table of the test's own, added to the floor plan: the path on its card. */
async function layTable(request: APIRequestContext): Promise<string> {
  const id = `tw${Date.now()}${++tables}`;
  const { floorPlan } = await owner<{ floorPlan: { tables: { id: string; name: string }[] } }>(request, shop.token, "{ floorPlan { tables { id name } } }");
  const all = [...floorPlan.tables, { id, name: `W${tables}-${Date.now() % 10000}` }].map((table) => ({ ...table, areaId: null }));
  await owner(request, shop.token, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { __typename } }", { p: { areas: [], tables: all } });
  const { tableCodes } = await owner<{ tableCodes: { tableId: string; code: string }[] }>(request, shop.token, "{ tableCodes { tableId code } }");
  return `/${shop.address}/t/${tableCodes.find((entry) => entry.tableId === id)!.code}`;
}

/** A phone at the table, with a caller address of its own. */
async function sitDown(page: Page, path: string, language: Language = "en") {
  const caller = `10.112.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  await page.route(`${cloud}/graphql**`, (route) => route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } }));
  await standInStripe(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(path);
  await expect(page.getByTestId("ordering-for")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: WORDS[language].button, exact: true }).click();
}

async function secondPhone(browser: Browser, path: string, language: Language = "en") {
  const context = await browser.newContext();
  const page = await context.newPage();
  await sitDown(page, path, language);
  return { context, page };
}

const failNext = (page: Page, words: string | null) => page.evaluate((said) => void ((window as unknown as { stubStripe: { decline: string | null } }).stubStripe.decline = said), words);
const openBill = async (page: Page) => {
  await page.getByTestId("basket-bar").click();
  await expect(page.getByTestId("checkout-step")).toBeVisible();
};
const note = (page: Page) => page.getByTestId("cart-you-paying");
const atBank = (page: Page) => page.getByTestId("cart-at-bank");
const carryOn = (page: Page) => page.getByTestId("cart-carry-on");
const change = (page: Page) => page.getByTestId("cart-back-to-bill");

/** A dish on the table's bill, sent to be paid by card, and the card refused. */
async function refused(page: Page) {
  await page.getByTestId("add-81").click();
  await openBill(page);
  await payRefused(page);
}
async function payRefused(page: Page) {
  await toPay(page);
  await expect(page.getByTestId("stub-card-form")).toBeVisible();
  await failNext(page, "Your card was declined.");
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("pay-failed")).toHaveText("Your card was declined.");
}
/** The bill closed and opened again, while the payment waits. */
async function closedAndOpened(page: Page) {
  await page.getByTestId("bill-close").click();
  await openBill(page);
  await expect(note(page)).toBeVisible();
}

/** The waiting order's own code, as this phone keeps it where one order alone was kept before (the newest of its own). */
const keptOrder = (page: Page) => page.evaluate(() => Object.entries(localStorage).find(([key]) => key.includes("dan.latest"))?.[1] ?? "");

/** A button that can wait holds the words for that too, after its own and out of sight (DAN-303): its own start it. */
const starts = (words: string) => new RegExp(`^${words}`);

/** No line stands above the menu for an order the guest gave up, and nothing is kept of it (DAN-276). */
async function noLine(page: Page, token: string) {
  await expect.poll(() => page.evaluate((code) => Object.entries(localStorage).some(([key, value]) => /dan\.(latest|orders)/.test(key) && value.includes(code)), token)).toBe(false);
  await expect(page.getByTestId("your-order").and(page.locator(`[href$="${token}"]`))).toHaveCount(0);
}

/**
 * The phone forgets every order: the list, and the one key beside it (DAN-211, text 31). Done as the next page is loaded,
 * once: the page that is open still follows the order, and would keep it again.
 */
async function forgetOrders(page: Page) {
  await page.addInitScript((once) => {
    if (sessionStorage.getItem(once)) return;
    sessionStorage.setItem(once, "1");
    Object.keys(localStorage).filter((key) => key.includes("dan.latest") || key.includes("dan.orders")).forEach((key) => localStorage.removeItem(key));
  }, `e2e.forgotten.${Date.now()}`);
}

/** What Stripe says of the shop's latest payment from now on (e2e/fake-stripe.mjs). */
async function stripeSays(request: APIRequestContext, as: "processing" | "succeeded" | "down" | "") {
  const state = (await (await request.get(`${fakeStripe}/__state`)).json()) as { intents: { id: string; account: string | null }[] };
  const intent = state.intents.filter((entry) => entry.account === shop.account).at(-1)!;
  await request.post(`${fakeStripe}/__intent?id=${intent.id}&as=${as}`);
}

/** The order's page asks about the payment, as anybody's look at it does: so the shop hears what the bank has said. */
async function shopAsks(request: APIRequestContext, token: string) {
  const answer = await request.post(`${cloud}/graphql?shop=${shop.address}`, {
    headers: { origin: "http://localhost:3001", "do-connecting-ip": "10.113.0.1" },
    data: { query: "query($t: String!) { order(token: $t) { status } }", variables: { t: token } },
  });
  expect((await answer.json()) as unknown).toMatchObject({ data: { order: { status: expect.any(String) } } });
}

/** At both phones: nothing spills, each button is a thumb's size, and a picture where DAN_PICTURES names a folder. */
async function look(page: Page, name: string, shown: string) {
  for (const [width, height] of [[320, 568], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator(".ss-collapse[data-moving]")).toHaveCount(0);
    await page.getByTestId(shown).scrollIntoViewIfNeeded();
    for (const id of ["cart-carry-on", "cart-back-to-bill", "pay-back-to-bill"]) {
      for (const button of await page.getByTestId(id).all()) expect((await button.boundingBox())!.height, `${id} at ${width}`).toBeGreaterThanOrEqual(44);
    }
    await expect.poll(() => spills(page), { message: `${name}, ${width}px wide`, timeout: 6_000 }).toEqual([]);
    if (process.env.DAN_PICTURES) {
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${process.env.DAN_PICTURES}/${name}-${width}.png` });
    }
  }
}

for (const language of ["en", "zh"] as const) {
  const words = WORDS[language];

  test(`after a refused card the bill says the payment waits, with Carry on paying first and Change order second (${language})`, async ({ page, request }) => {
    await sitDown(page, await layTable(request), language);
    await refused(page);
    await closedAndOpened(page);
    await expect(note(page).locator("p")).toHaveText(words.waiting);
    await expect(note(page).locator("a, button")).toHaveText([starts(words.carryOn), starts(words.change)]);
    // Carrying on is the main button, the red one.
    await expect(carryOn(page)).toHaveClass(/(^| )bg-accent( |$)/);
    await expect(change(page)).not.toHaveClass(/(^| )bg-accent( |$)/);
    await look(page, `waits-step1-${language}`, "cart-you-paying");
    await toCheck(page);
    await expect(page.getByTestId("pay-card")).toBeDisabled();
    await expect(note(page).locator("a, button")).toHaveText([starts(words.carryOn), starts(words.change)]);
    await look(page, `waits-step2-${language}`, "cart-you-paying");

    // Carry on paying: the waiting order's own page, with its card form.
    const token = await keptOrder(page);
    await carryOn(page).click();
    await expect(page).toHaveURL(new RegExp(`/order/${token}$`));
    await expect(page.getByTestId("stub-card-form")).toBeVisible({ timeout: 15_000 });

    // Change order: the payment is given up, and the ways to pay work again.
    await page.goBack();
    await expect(page.getByTestId("checkout-step")).toBeVisible();
    await change(page).click();
    await expect(note(page)).toHaveCount(0);
    await noLine(page, token);
    await toCheck(page);
    await expect(page.getByTestId("pay-card")).toBeEnabled();
  });

  test(`while the bank still works, both ways back say so, and every phone at the table reads it until the bank has answered (${language})`, async ({ page, request, browser }) => {
    const path = await layTable(request);
    await sitDown(page, path, language);
    const other = await secondPhone(browser, path, language);
    try {
      await refused(page);
      const token = await keptOrder(page);
      await closedAndOpened(page);
      await openBill(other.page);
      await expect(atBank(other.page)).toHaveCount(0);

      // Change order.
      await stripeSays(request, "processing");
      await change(page).click();
      await expect(atBank(page)).toHaveText(words.atBank);
      await expect(atBank(other.page)).toHaveText(words.atBank);
      // The note says the payment still waits, not that it could not be stopped.
      await expect(note(page).locator("p")).toHaveText(words.waiting);
      await look(page, `bank-payer-${language}`, "cart-at-bank");
      await look(other.page, `bank-other-${language}`, "cart-at-bank");

      // The bank says no: the line goes on both, with no reload.
      await stripeSays(request, "");
      await expect(async () => {
        await shopAsks(request, token);
        await expect(atBank(other.page)).toHaveCount(0, { timeout: 2_000 });
      }).toPass({ timeout: 30_000 });
      await expect(atBank(page)).toHaveCount(0);
      await change(page).click();
      await expect(note(page)).toHaveCount(0);

      // Back to the bill, under the card form.
      await payRefused(page);
      const next = await keptOrder(page);
      await stripeSays(request, "processing");
      await page.getByTestId("pay-back-to-bill").click();
      const back = page.getByTestId("pay-table-back");
      await expect(back.getByText(words.atBank)).toBeVisible();
      await expect(page.getByText(words.atBank).filter({ visible: true })).toHaveCount(1);
      await expect(page.getByTestId("pay-back-to-bill")).toHaveText(starts(words.back));
      await expect(page.getByTestId("pay-back-to-bill")).toBeEnabled();
      await expect(page.getByTestId("pay-back-failed")).toHaveCount(0);
      await expect(atBank(other.page)).toHaveText(words.atBank);
      await look(page, `bank-under-the-card-${language}`, "pay-table-back");
      await stripeSays(request, "");
      await expect(async () => {
        await shopAsks(request, next);
        await expect(atBank(other.page)).toHaveCount(0, { timeout: 2_000 });
      }).toPass({ timeout: 30_000 });
      await expect(back.getByText(words.atBank)).toHaveCount(0);
      // Given up from under the card form too.
      await page.getByTestId("pay-back-to-bill").click();
      await expect(back).toHaveCount(0);
      await noLine(page, next);
    } finally {
      await stripeSays(request, "");
      await other.context.close();
    }
  });

  test(`a payment that cannot be stopped just now says to try again, and nothing is given back (${language})`, async ({ page, request }) => {
    await sitDown(page, await layTable(request), language);
    await refused(page);
    try {
      await stripeSays(request, "down");
      await page.getByTestId("pay-back-to-bill").click();
      await expect(page.getByTestId("pay-back-failed")).toHaveText(words.notStopped, { timeout: 30_000 });
      await expect(page.getByTestId("stub-card-form")).toBeVisible();
      await look(page, `down-under-the-card-${language}`, "pay-table-back");
      await closedAndOpened(page);
      await change(page).click();
      await expect(note(page).locator("p")).toHaveText(words.notStopped, { timeout: 30_000 });
      await expect(change(page)).toBeEnabled({ timeout: 30_000 });
      await look(page, `down-on-the-bill-${language}`, "cart-you-paying");
    } finally {
      await stripeSays(request, "");
    }
    await change(page).click();
    await expect(note(page)).toHaveCount(0);
  });
}

/** The bill opened from the menu once the page has had the shop's answer about the order it keeps: only "Change order". */
async function onlyChange(page: Page, menu: string, keeps: string) {
  const answered = page.waitForResponse((response) => (response.request().postData() ?? "").includes(keeps));
  await page.goto(menu);
  await openBill(page);
  await expect(note(page)).toBeVisible();
  await (await answered).finished();
  // And a moment for the page to have drawn what it heard.
  await page.evaluate(() => new Promise((done) => setTimeout(done, 300)));
  await expect(note(page).locator("a, button")).toHaveText([starts(WORDS.en.change)]);
}

test("a phone that no longer knows the waiting order shows only Change order; opening another order does not lose it", async ({ page, request, browser }) => {
  const path = await layTable(request);
  await sitDown(page, path);
  // The menu's own address: the card's link would take the phone to the table again, as another guest.
  const menu = `/${shop.address}`;
  // An order of the table's sent before, to be paid at the counter: its page is opened again later.
  await page.getByTestId("add-81").click();
  await openBill(page);
  await toPay(page, { payWith: "at_shop" });
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
  const earlier = page.url();
  await page.goto(menu);
  await expect(page.getByTestId("ordering-for")).toBeVisible();
  await refused(page);
  const waiting = await keptOrder(page);

  // Nothing kept.
  await forgetOrders(page);
  await page.goto(menu);
  await openBill(page);
  await expect(note(page).locator("a, button")).toHaveText([starts(WORDS.en.change)]);
  await look(page, "forgotten-en", "cart-you-paying");

  // Another table's order that waits for its payment too, opened by its link: carrying on would pay somebody else's bill.
  const other = await secondPhone(browser, await layTable(request));
  try {
    await refused(other.page);
    const theirs = await keptOrder(other.page);
    await page.goto(`/${shop.address}/order/${theirs}`);
    await expect(page.getByTestId("stub-card-form")).toBeVisible({ timeout: 15_000 });
    expect(await keptOrder(page)).toBe(theirs);
    await onlyChange(page, menu, theirs);
  } finally {
    await other.context.close();
  }

  // Kept again as this phone's own, and another order opened since: its own stays the one to carry on (DAN-211, text 31).
  await page.evaluate((token) => {
    const key = `dan.orders:${location.pathname.split("/")[1]}`;
    localStorage.setItem(key, JSON.stringify([{ token, at: Date.now(), own: true }]));
  }, waiting);
  await page.goto(earlier);
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => keptOrder(page)).toBe(waiting);
  await page.goto(menu);
  await openBill(page);
  await expect(note(page).locator("a, button")).toHaveText([starts(WORDS.en.carryOn), starts(WORDS.en.change)]);
  await change(page).click();
  await expect(note(page)).toHaveCount(0);
});

test("a payment that goes through as the guest presses Change order opens the order", async ({ page, request }) => {
  await sitDown(page, await layTable(request));
  await refused(page);
  const token = await keptOrder(page);
  await closedAndOpened(page);
  await expect(carryOn(page)).toBeVisible();
  await stripeSays(request, "succeeded");
  await change(page).click();
  await expect(page).toHaveURL(new RegExp(`/order/${token}$`), { timeout: 15_000 });
  await expect(page.getByTestId("order-number")).toBeVisible({ timeout: 15_000 });
});

/** The phone's live channel, which can be made to say nothing more, as on a line that has dropped it. Set before the page is opened. */
async function liveChannel(page: Page) {
  const channel = { quiet: false };
  await page.routeWebSocket(/\/graphql\/ws/, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => {
      if (!channel.quiet) socket.send(message);
    });
  });
  return channel;
}

for (const language of ["en", "zh"] as const) {
  const words = WORDS[language];

  test(`a payment that had gone through is said on a phone that no longer knows the order, though the bill has gone (${language})`, async ({ page, request }) => {
    await sitDown(page, await layTable(request), language);
    await refused(page);
    await forgetOrders(page);
    await page.goto(`/${shop.address}`);
    await openBill(page);
    await expect(note(page).locator("a, button")).toHaveText([starts(words.change)]);
    await stripeSays(request, "succeeded");
    await change(page).click();
    const said = page.getByTestId("cart-paid-note");
    await expect(said.locator("p")).toHaveText(words.wentThrough, { timeout: 15_000 });
    await expect(page.getByTestId("checkout-step")).toHaveCount(0);
    await look(page, `paid-and-forgotten-${language}`, "cart-paid-note");
    await said.getByTestId("cart-sent-close").click();
    await expect(said).toHaveCount(0);
  });
}

test("a payment that had gone through opens the order's page where the order cannot be read just then", async ({ page, request }) => {
  await sitDown(page, await layTable(request));
  await refused(page);
  const token = await keptOrder(page);
  await closedAndOpened(page);
  await expect(carryOn(page)).toBeVisible();
  // The line drops the question about the order, until its page asks.
  let dropped = 0;
  await page.route(`${cloud}/graphql**`, async (route) => {
    if (page.url().includes("/order/") || !(route.request().postData() ?? "").includes("query Order(")) return route.fallback();
    dropped += 1;
    await route.abort("connectionreset");
  });
  await stripeSays(request, "succeeded");
  await change(page).click();
  await expect(page).toHaveURL(new RegExp(`/order/${token}$`), { timeout: 15_000 });
  await expect(page.getByTestId("order-number")).toBeVisible({ timeout: 15_000 });
  expect(dropped).toBeGreaterThan(0);
});

test("a payment that had gone through opens the order's page though the emptied bill is still on its way down", async ({ page, request }) => {
  await sitDown(page, await layTable(request));
  await refused(page);
  const token = await keptOrder(page);
  await closedAndOpened(page);
  await expect(carryOn(page)).toBeVisible();
  // One order of events, held to: the cart is read as paid and the emptied bill asks the browser to go back over its
  // entry of the history; only then does the question about the order fail; and only after that does the browser arrive.
  await page.evaluate(() => {
    const go = window.history.go.bind(window.history);
    const send = window.fetch.bind(window);
    let asked: (entries?: number) => void = () => undefined;
    const goingBack = new Promise<number | undefined>((done) => (asked = done));
    let gone = false;
    window.history.go = (entries) => asked(entries);
    window.fetch = async (input, init) => {
      if (window.location.pathname.includes("/order/") || !String(init?.body).includes("query Order(")) return send(input, init);
      const entries = await goingBack;
      if (!gone) window.setTimeout(() => go(entries), 0);
      gone = true;
      throw new TypeError("Failed to fetch");
    };
    window.addEventListener("popstate", () => Object.assign(window, { arrivedBack: true }), { once: true });
  });
  await stripeSays(request, "succeeded");
  await change(page).click();
  await page.waitForFunction(() => (window as unknown as { arrivedBack?: boolean }).arrivedBack);
  await expect(page).toHaveURL(new RegExp(`/order/${token}$`), { timeout: 15_000 });
  await expect(page.getByTestId("order-number")).toBeVisible({ timeout: 15_000 });
});

test("a payment whose time has run out puts the dishes back on the bill from the note, with nothing said to have failed", async ({ page, request }) => {
  const channel = await liveChannel(page);
  await sitDown(page, await layTable(request));
  await refused(page);
  await keptOrder(page);
  // Opened, the bill reads the shop again and the table's cart with it. That answer would tell the page by itself, so it
  // does not come before the button is pressed.
  let pressed = false;
  await page.route(`${cloud}/graphql**`, (route) => {
    const asks = route.request().postData() ?? "";
    pressed ||= asks.includes("mutation Back(");
    return !pressed && asks.includes("query Table(") ? route.abort() : route.fallback();
  });
  await closedAndOpened(page);
  // Ended at the shop, as a payment whose time ran out is, without this page hearing of it.
  channel.quiet = true;
  const seat = await page.evaluate(() => (JSON.parse(Object.entries(sessionStorage).find(([key]) => key.includes("dan.customer.seat"))![1]) as { token: string }).token);
  const ended = await request.post(`${cloud}/graphql?shop=${shop.address}`, {
    headers: { origin: "http://localhost:3001", "do-connecting-ip": "10.113.0.2" },
    data: { query: "mutation($t: String!) { cancelTablePayment(token: $t) { cart { paying } } }", variables: { t: seat } },
  });
  expect((await ended.json()) as unknown).toMatchObject({ data: { cancelTablePayment: { cart: { paying: false } } } });
  await expect(note(page)).toBeVisible();
  await change(page).click();
  await expect(note(page)).toHaveCount(0);
  await expect(page.getByText(WORDS.en.notStopped)).toHaveCount(0);
  await toCheck(page);
  await expect(page.getByTestId("pay-card")).toBeEnabled();
});

for (const language of ["en", "zh"] as const) {
  const words = WORDS[language];

  test(`while the card is being taken, the payer's own phone says that the bank is still working (${language})`, async ({ page, request }) => {
    await sitDown(page, await layTable(request), language);
    await page.getByTestId("add-81").click();
    await openBill(page);
    await toPay(page);
    await expect(page.getByTestId("stub-card-form")).toBeVisible();
    await page.evaluate(() => void ((window as unknown as { stubStripe: { hold: boolean } }).stubStripe.hold = true));
    await page.getByTestId("send-order").click();
    await cardAsked(page);
    const token = await keptOrder(page);
    try {
      await stripeSays(request, "processing");
      // The shop asks Stripe at most every few seconds for an order: asked until it has heard.
      await expect(async () => {
        await shopAsks(request, token);
        await expect(atBank(page)).toHaveText(words.atBank, { timeout: 2_000 });
      }).toPass({ timeout: 30_000 });
      await expect(page.getByText(words.atBank).filter({ visible: true })).toHaveCount(1);
      await look(page, `bank-while-taken-${language}`, "cart-at-bank");
    } finally {
      await stripeSays(request, "");
    }
  });
}

test("the bank's line goes by itself on a phone whose live channel is down", async ({ page, request }) => {
  const channel = await liveChannel(page);
  await sitDown(page, await layTable(request));
  await refused(page);
  const token = await keptOrder(page);
  try {
    await stripeSays(request, "processing");
    channel.quiet = true;
    await page.getByTestId("pay-back-to-bill").click();
    const back = page.getByTestId("pay-table-back");
    await expect(back.getByText(WORDS.en.atBank)).toBeVisible();
    await stripeSays(request, "");
    // The cart is asked for again every 30 seconds while the line is up.
    await expect(async () => {
      await shopAsks(request, token);
      await expect(back.getByText(WORDS.en.atBank)).toHaveCount(0, { timeout: 2_000 });
    }).toPass({ timeout: 50_000 });
  } finally {
    await stripeSays(request, "");
  }
});

for (const language of ["en", "zh"] as const) {
  const words = WORDS[language];

  test(`a bill that cannot be sent just now still says that the bank is working (${language})`, async ({ page, request }) => {
    await sitDown(page, await layTable(request), language);
    await refused(page);
    await closedAndOpened(page);
    const { floorPlan } = await owner<{ floorPlan: { tables: { id: string }[] } }>(request, shop.token, "{ floorPlan { tables { id name } } }");
    try {
      await stripeSays(request, "processing");
      await change(page).click();
      await expect(atBank(page)).toHaveText(words.atBank);
      // Staff show the table its bill: it takes no new orders, and the guest's own bill is held. The table laid last is this test's.
      await owner(request, shop.token, "mutation($t: String!) { setTablePaying(tableId: $t, paying: true) { __typename } }", { t: floorPlan.tables.at(-1)!.id });
      await expect(page.getByTestId("checkout-held").getByTestId("cart-at-bank")).toHaveText(words.atBank, { timeout: 15_000 });
      await look(page, `bank-on-a-held-bill-${language}`, "cart-at-bank");
    } finally {
      await stripeSays(request, "");
    }
  });
}
