import { expect, test, type APIRequestContext, type Page, type WebSocketRoute } from "@playwright/test";
import { cloud, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";
import { spills } from "./spills";

/**
 * A bank transfer that runs out of time, or that the shop marks not received
 * (DAN-272): the customer may have paid, so the page never says that nothing
 * was charged, keeps the reference and the shop's number, and becomes the
 * order when the shop presses Paid late. On a shop of the spec's own in a
 * local Dan cloud (e2e/cloud-shop.ts). No real account and no real payment.
 *
 * A test cannot wait the 30 minutes a transfer is given, so no order here has
 * run out of time at the cloud: its answer is changed on the way to the page
 * (`changeAnswers`). Marked not received, and Paid, are the cloud's own.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.setTimeout(120_000);

const PHONE = "020 7946 0018";
const BANK = { accountName: "Mei Chan Kitchen", sortCode: "123456", accountNumber: "12345678", referencePrefix: "MC" };
const WORDS = {
  en: {
    ranOut: "The shop did not confirm this bank transfer in time, so the order was not made. If you did pay, call the shop.",
    notReceived: "The shop has not received this bank transfer, so the order was not made. If you did pay, call the shop.",
    reference: "Reference",
    paid: "Paid by bank transfer",
    waiting: "Waiting for your payment.",
  },
  zh: {
    ranOut: "店舖未能在時限內確認這筆銀行轉賬，所以訂單沒有成立。如你已付款，請致電店舖。",
    notReceived: "店舖沒有收到這筆銀行轉賬，所以訂單沒有成立。如你已付款，請致電店舖。",
    reference: "參考編號",
    paid: "已銀行轉賬",
    waiting: "等待你付款。",
  },
};
type Language = keyof typeof WORDS;
const NOTHING_CHARGED = /Nothing (was|has been) charged|沒有收費|沒有扣款|尚未扣款/;

const settings = () => {
  const base = serving("collection");
  return { ...base, bankTransfer: true, payments: { ...base.payments, collection: { inPerson: true, card: true, bankTransfer: true } } };
};
const SAVE = "mutation($s: OrderingSettingsInput!, $b: BankDetailsInput) { updateOrderingSettings(settings: $s, bank: $b) { __typename } }";
const SHOP = "mutation($p: ShopPatch!) { updateShop(patch: $p) { __typename } }";

let shop: CloudShop;
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "late");
  await owner(request, shop.token, SHOP, { p: { phone: PHONE } });
  await owner(request, shop.token, SAVE, { s: settings(), b: BANK });
  await request.dispose();
});

const call = <T>(request: APIRequestContext, query: string, variables: Record<string, unknown> = {}) => owner<T>(request, shop.token, query, variables);

let callers = 0;
/** An order placed as the ordering site places it, from an address of its own: the cloud takes only so many from one. */
async function place(request: APIRequestContext, payWith: "bank_transfer" | "card" = "bank_transfer"): Promise<{ token: string; name: string }> {
  const name = `Guest ${++callers} ${Date.now()}`;
  const answer = await request.post(`${cloud}/graphql?shop=${shop.address}`, {
    headers: { origin: "http://localhost:3001", "do-connecting-ip": `198.51.100.${100 + callers}` },
    data: {
      query: "mutation($i: PlaceOrderInput!) { placeOrder(input: $i) { token } }",
      variables: { i: { customerName: name, phone: `07700 9${String(Date.now() + callers).slice(-5)}`, notes: "", lines: [{ number: 81, qty: 1 }], payWith, allergensConfirmed: true, table: null } },
    },
  });
  const body = (await answer.json()) as { data?: { placeOrder: { token: string } }; errors?: unknown };
  expect(body.errors, JSON.stringify(body.errors)).toBeUndefined();
  return { token: body.data!.placeOrder.token, name };
}

/** The transfer as the shop lists it, waiting or ended: its id and its reference. */
async function listed(request: APIRequestContext, name: string): Promise<{ id: string; reference: string }> {
  const { awaitingPayments } = await call<{ awaitingPayments: { id: string; reference: string; customerName: string }[] }>(request, "{ awaitingPayments(late: true) { id reference customerName } }");
  return awaitingPayments.find((waiting) => waiting.customerName === name)!;
}
const markPaid = (request: APIRequestContext, id: string) => call(request, "mutation($id: ID!) { markBankTransferPaid(id: $id) { id } }", { id });
const notReceived = (request: APIRequestContext, id: string) => call(request, "mutation($id: ID!) { rejectBankTransfer(id: $id) }", { id });

const status = (page: Page) => page.getByTestId("order-status");
const speak = (page: Page, language: Language) => page.getByRole("button", { name: language === "en" ? "EN" : "中文", exact: true }).click();

/** The order's page on a phone, with what it buzzed written down and the errors it threw. */
async function openOrder(page: Page, token: string): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const buzzed: unknown[] = [];
    Object.assign(window, { buzzed });
    navigator.vibrate = (pattern) => Boolean(buzzed.push(pattern));
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/${shop.address}/order/${token}`);
  await expect(status(page)).toBeVisible({ timeout: 15_000 });
  return errors;
}

/** In both languages, at both phones: nothing spills, and a picture of each where DAN_PICTURES names a folder. */
async function look(page: Page, state: string, check: (language: Language) => Promise<void>) {
  for (const [width, height] of [[320, 568], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const language of ["zh", "en"] as const) {
      await speak(page, language);
      await page.evaluate(() => document.fonts.ready);
      await check(language);
      await expect.poll(() => spills(page), { message: `${state}, ${width}px wide, in ${language}`, timeout: 6_000 }).toEqual([]);
      if (process.env.DAN_PICTURES) {
        // What opens and closes has finished.
        await expect(page.locator(".ss-collapse[data-moving]")).toHaveCount(0);
        await page.waitForTimeout(400);
        await page.screenshot({ path: `${process.env.DAN_PICTURES}/${state}-${width}-${language}.png`, fullPage: true });
      }
    }
  }
}

/** The page's words as they stand: the status line also holds, unseen, the sentences it has been through. */
const onShow = (page: Page) =>
  page.locator("main").evaluate((main) => {
    const copy = main.cloneNode(true) as HTMLElement;
    for (const unseen of copy.querySelectorAll(".ss-states__item:not([data-on])")) unseen.remove();
    return copy.textContent ?? "";
  });

/** How many lines these words take in the line of the reference under the bill. */
const linesOf = (page: Page, words: string) =>
  page.getByTestId("order-payment-reference").evaluate((line, sought) => {
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent!.indexOf(sought);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + sought.length);
      return range.getClientRects().length;
    }
    return 0;
  }, words);

/** How far down the order's card its four stages stand. */
const stagesAt = async (page: Page) => {
  await expect(page.locator(".ss-collapse[data-moving]")).toHaveCount(0);
  return Math.round((await page.getByTestId("order-stations").boundingBox())!.y);
};

/** A transfer that was not made: the sentence, the reference to read out, the way to call, and nothing to wait to pay. */
async function notMade(page: Page, sentence: "ranOut" | "notReceived", reference: string, language: Language = "en") {
  await expect(page.getByTestId("order-message")).toHaveText(WORDS[language][sentence]);
  await expect(page.getByTestId("order-reference")).toContainText(WORDS[language].reference);
  await expect(page.getByTestId("order-reference-value")).toHaveText(reference);
  await expect(page.getByTestId("call-shop")).toHaveAttribute("href", "tel:02079460018");
  await expect(page.getByTestId("bank-transfer")).toHaveCount(0);
  await expect(page.getByTestId("order-payment")).toHaveCount(0);
  await expect(page.getByTestId("order-payment-reference")).toHaveCount(0);
  expect(await onShow(page)).not.toContain(WORDS[language].waiting);
  await expect(page.locator("body")).not.toContainText(NOTHING_CHARGED);
}

/** The order, as if it had been paid in time: its number, its stage and how it was paid. */
async function made(page: Page, reference: string, language: Language = "en") {
  await expect(status(page)).toHaveAttribute("data-status", "new", { timeout: 25_000 });
  await expect(page.getByTestId("order-number")).toHaveText(/#\d+/);
  await expect(page.getByTestId("order-stations")).toBeVisible();
  await expect(page.getByTestId("order-payment")).toHaveText(WORDS[language].paid);
  await expect(page.getByTestId("order-payment-reference")).toHaveText(`${WORDS[language].reference} ${reference}`);
  // The reference is read out to the shop: whole, on one line.
  await expect.poll(() => linesOf(page, reference), { message: `lines the reference ${reference} takes` }).toBe(1);
  await expect(page.getByTestId("order-reference")).toHaveCount(0);
  await expect(page.getByTestId("call-shop")).toHaveCount(0);
}

type Leaving = { text: string; width: number; stack: number };

/** From now on, notes each frame's sentence on its way out of the status line: too quick to be asked for from here. */
const noteLeaving = (page: Page) =>
  page.evaluate(() => {
    const leaving: Leaving[] = [];
    Object.assign(window, { leaving });
    const look = () => {
      const gone = document.querySelector("[data-leaving]");
      if (gone) leaving.push({ text: gone.textContent ?? "", width: gone.getBoundingClientRect().width, stack: gone.closest(".words")!.getBoundingClientRect().width });
      requestAnimationFrame(look);
    };
    look();
  });

type Answered = Record<string, unknown> & { status: string };

/** The cloud's answer to `query Order`, changed on its way to this page. */
const changeAnswers = (page: Page, change: (order: Answered) => Answered) =>
  page.route(`${cloud}/graphql**`, async (route) => {
    if (!(route.request().postData() ?? "").includes("query Order(")) return route.fallback();
    const response = await route.fetch();
    const body = (await response.json()) as { data?: { order?: Answered } };
    if (body.data?.order) body.data.order = change(body.data.order);
    await route.fulfill({ response, json: body });
  });

/**
 * An order that waits for its payment, as the cloud answers it once its time
 * has run out (`pending_order_view` in the cloud): `expired`, and nothing left
 * to pay with. Its number stays null and its reference stays.
 */
const ranOut = (order: Answered): Answered =>
  order.status === "awaiting_payment" ? { ...order, status: "expired", payBy: null, bankTransfer: null, clientSecret: null, squarePayment: false } : order;

/** A network with no live connection through: the page asks for its order instead. */
const noLive = (page: Page) => page.routeWebSocket(/\/graphql\/ws/, (socket: WebSocketRoute) => void socket.close({ code: 1006 }));

/** The customer comes back to the page, so it asks for the order again. */
async function comeBack(page: Page) {
  const answered = page.waitForResponse((response) => (response.request().postData() ?? "").includes("query Order("));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await answered;
}

/** A mark on the page that a reload would lose. */
const mark = (page: Page) => page.evaluate(() => Object.assign(window, { stayed: true }));
const stayed = (page: Page) => page.evaluate(() => (window as unknown as { stayed?: boolean }).stayed === true);
const buzzed = (page: Page) => page.evaluate(() => (window as unknown as { buzzed: unknown[] }).buzzed);

test("the time runs out (the cloud's answer changed on its way to the page): the page says who to call, and becomes the order when the shop presses Paid late; a card order that ran out reads as before", async ({ page, context, request }) => {
  const transfer = await place(request);
  const card = await place(request, "card");
  let timeUp = false;
  await changeAnswers(page, (order) => (timeUp ? ranOut(order) : order));
  await noLive(page);
  const errors = await openOrder(page, transfer.token);
  await expect(page.getByTestId("bank-transfer")).toBeVisible({ timeout: 15_000 });
  const { id, reference } = await listed(request, transfer.name);
  timeUp = true;
  await comeBack(page);
  await expect(status(page)).toHaveAttribute("data-status", "expired");
  await look(page, "ran-out", (language) => notMade(page, "ranOut", reference, language));

  const other = await context.newPage();
  await standInStripe(other);
  await changeAnswers(other, ranOut);
  await noLive(other);
  await openOrder(other, card.token);
  await expect(status(other)).toHaveAttribute("data-status", "expired");
  await expect(other.getByTestId("order-message")).toHaveText("This order was not paid in time, so it was not sent to the shop. Nothing was charged.");
  await expect(other.getByTestId("order-reference")).toHaveCount(0);
  await expect(other.getByTestId("call-shop")).toHaveCount(0);
  await speak(other, "zh");
  await expect(other.getByTestId("order-message")).toHaveText("這張訂單未在時限內付款，所以沒有送到店舖，亦沒有收費。");
  await speak(other, "en");
  await other.close();

  await mark(page);
  await noteLeaving(page);
  await markPaid(request, id);
  await made(page, reference);
  expect(await stayed(page), "without a reload").toBe(true);
  expect(await buzzed(page)).toEqual([30]);
  // The transfer's sentence fades where it stood: its words, as wide as the stack, for as long as it is on its way out.
  await expect(page.locator("[data-leaving]")).toHaveCount(0);
  const leaving = await page.evaluate(() => (window as unknown as { leaving: Leaving[] }).leaving);
  expect(leaving.length, "frames with the sentence on its way out").toBeGreaterThan(0);
  for (const frame of leaving) {
    expect(frame.text).toBe(WORDS.en.ranOut);
    expect(Math.abs(frame.width - frame.stack), `${frame.width}px wide in a stack of ${frame.stack}px`).toBeLessThanOrEqual(2);
  }
  // No room is left for the sentence about the transfer: the card stands as it does when the page is opened afresh.
  const asIs = await stagesAt(page);
  await page.reload();
  await made(page, reference);
  await expect.poll(() => stagesAt(page)).toBe(asIs);
  await look(page, "late-paid", (language) => made(page, reference, language));
  expect(errors).toEqual([]);
});

test("marked not received: the reference stays, and a late Paid makes the open page the order, brought by the live connection alone and, where that is refused, by asking", async ({ page, context, request }) => {
  // The live connection open: once the page has it, every question for the order is failed, so only the channel can
  // bring what the shop does next.
  const live = await context.newPage();
  let cut = false;
  await live.route(`${cloud}/graphql**`, (route) => (cut && (route.request().postData() ?? "").includes("query Order(") ? route.abort("failed") : route.fallback()));
  const first = await place(request);
  await openOrder(live, first.token);
  await expect(status(live).getByText("Live", { exact: true })).toBeVisible({ timeout: 15_000 });
  cut = true;
  const brought = await listed(request, first.name);
  await notReceived(request, brought.id);
  await expect(status(live)).toHaveAttribute("data-status", "rejected", { timeout: 25_000 });
  await mark(live);
  await markPaid(request, brought.id);
  await made(live, brought.reference);
  expect(await stayed(live), "without a reload").toBe(true);
  await live.close();

  // The live connection refused: the page asks.
  let asked = 0;
  await page.route(`${cloud}/graphql**`, async (route) => {
    if ((route.request().postData() ?? "").includes("query Order(")) asked += 1;
    await route.continue();
  });
  await noLive(page);
  const transfer = await place(request);
  await openOrder(page, transfer.token);
  const { id, reference } = await listed(request, transfer.name);
  await notReceived(request, id);
  await expect(status(page)).toHaveAttribute("data-status", "rejected", { timeout: 25_000 });
  await look(page, "not-received", (language) => notMade(page, "notReceived", reference, language));

  // Asked as often as for an order that waits for its payment, and no more.
  const before = asked;
  await page.waitForTimeout(21_000);
  expect(asked - before).toBeGreaterThanOrEqual(1);
  expect(asked - before).toBeLessThanOrEqual(3);

  await mark(page);
  await markPaid(request, id);
  await made(page, reference);
  expect(await stayed(page), "without a reload").toBe(true);
});

test("a transfer paid in time shows its reference; one from before references (the cloud's answer changed on its way to the page) has the old line alone", async ({ page, request }) => {
  const transfer = await place(request);
  let before = false;
  await changeAnswers(page, (order) => (before ? { ...order, bankReference: null } : order));
  await noLive(page);
  await openOrder(page, transfer.token);
  const { id, reference } = await listed(request, transfer.name);
  await markPaid(request, id);
  await made(page, reference);
  await speak(page, "zh");
  await made(page, reference, "zh");

  before = true;
  await page.reload();
  for (const language of ["zh", "en"] as const) {
    await speak(page, language);
    await expect(page.getByTestId("order-payment")).toHaveText(WORDS[language].paid);
    await expect(page.getByTestId("order-payment-reference")).toHaveCount(0);
  }
});

test("a shop with no phone number: the reference is there, and no button to call", async ({ page, request }) => {
  const transfer = await place(request);
  const { id, reference } = await listed(request, transfer.name);
  await notReceived(request, id);
  await call(request, SHOP, { p: { phone: "" } });
  try {
    const errors = await openOrder(page, transfer.token);
    await expect(page.getByTestId("order-reference-value")).toHaveText(reference);
    await expect(page.getByTestId("call-shop")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Start a new order" })).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await call(request, SHOP, { p: { phone: PHONE } });
  }
});

test("while a transfer waits, the page shows the account as the shop has it now, also once transfers are switched off", async ({ page, request }) => {
  const transfer = await place(request);
  await openOrder(page, transfer.token);
  await expect(page.getByTestId("bank-account")).toHaveText("12345678", { timeout: 15_000 });
  const reference = (await page.getByTestId("bank-reference").textContent())!;
  try {
    // The owner puts a mistyped number right.
    await call(request, SAVE, { s: settings(), b: { ...BANK, accountNumber: "87654321" } });
    await comeBack(page);
    await expect(page.getByTestId("bank-account")).toHaveText("87654321");

    // Switched off for new orders: this one keeps its details.
    await call(request, SAVE, { s: serving("collection") });
    await comeBack(page);
    await expect(page.getByTestId("bank-account")).toHaveText("87654321");
    await expect(page.getByTestId("bank-reference")).toHaveText(reference);
  } finally {
    await call(request, SAVE, { s: settings(), b: BANK });
  }
});
