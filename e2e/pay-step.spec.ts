import crypto from "node:crypto";
import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { toCheck, toPay } from "./checkout";
import { cloud, cloudCommand, cloudShopOn, cloudShopSkip, fakeSquare, makeCloudShop, onSquare, owner, serving, SQUARE_STUB, squareSkip, standInStripe, type CloudShop } from "./cloud-shop";

/**
 * The last step of the checkout (DAN-263), against a real Dan cloud with
 * Stripe and Square stood in for: only the button sends.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.describe.configure({ timeout: 180_000 });

const SMALL = { width: 320, height: 568 };
const PHONE = { width: 390, height: 844 };
const SAVE = "mutation($s: OrderingSettingsInput!, $b: BankDetailsInput) { updateOrderingSettings(settings: $s, bank: $b) { __typename } }";
// Made-up details: a test shop's, never a real account.
const BANK = { accountName: "Mei Chan Kitchen", sortCode: "123456", accountNumber: "12345678", referencePrefix: "MC" };
const table = serving("table");
const all = {
  ...table, collection: true, delivery: true, deliveryFeePence: 250, deliveryMinimumPence: 0,
  bankTransfer: true, payments: { ...table.payments, table: { inPerson: true, card: true, bankTransfer: true }, collection: { inPerson: true, card: true, bankTransfer: true }, delivery: { inPerson: false, card: true, bankTransfer: true } },
};

/** Tables of the shop's own, and the code on each one's card. A table keeps its cart, so a test that leaves dishes on one has its own. */
async function seats(request: APIRequestContext, shop: CloudShop, count = 1): Promise<string[]> {
  const tables = Array.from({ length: count }, (_, at) => ({ id: `tpay${crypto.randomBytes(6).toString("hex")}`, name: String(at + 1), areaId: null }));
  await owner(request, shop.token, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id } } }", { p: { areas: [], tables } });
  const { tableCodes } = await owner<{ tableCodes: { tableId: string; code: string }[] }>(request, shop.token, "{ tableCodes { tableId code } }");
  return tables.map((table) => tableCodes.find((entry) => entry.tableId === table.id)!.code);
}

/** A phone of its own, on an address of its own. Gives how many orders it has sent. */
async function phone(page: Page, size = PHONE) {
  const caller = `10.117.${crypto.randomInt(1, 250)}.${crypto.randomInt(1, 250)}`;
  const sent = { orders: 0 };
  await page.route(`${cloud}/graphql**`, (route) => {
    if ((route.request().postData() ?? "").includes("placeOrder")) sent.orders += 1;
    return route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } });
  });
  await standInStripe(page);
  await page.setViewportSize(size);
  return sent;
}

const step = (page: Page) => page.getByTestId("checkout-step");
const send = (page: Page) => page.getByTestId("send-order");
const add = (page: Page, number: number) => page.getByRole("button", { name: new RegExp(`^(Add: |加入.*)${number} `) }).first().click();
const chinese = (page: Page) => page.getByRole("button", { name: "中文", exact: true }).first().click();
/** The cloud takes 3 orders from one number in 10 minutes. */
const anyPhone = () => `07700 900${crypto.randomInt(100, 1000)}`;
/** The bill, up: a phone's is opened from its bar, a wide screen's is beside the menu. */
async function openBill(page: Page) {
  const line = page.getByTestId("checkout-line").first();
  if (page.viewportSize()!.width >= PHONE.width * 2) return expect(line).toBeVisible();
  // A tap while the bar is still arriving may not open the bill. A bill that is down counts as visible, and a press on
  // one of its buttons then waits for ever: so the bar is tapped until a dish of the bill is on the screen.
  const bar = page.getByTestId("basket-bar");
  await expect(async () => {
    if (await bar.isVisible()) await bar.click({ timeout: 5_000 });
    await expect(line).toBeInViewport({ timeout: 5_000 });
  }).toPass({ timeout: 30_000 });
}

test.describe("only the button sends", () => {
  let shop: CloudShop;
  test.beforeAll(async ({ playwright }) => {
    const request = await playwright.request.newContext();
    shop = await makeCloudShop(request, "paystep");
    await owner(request, shop.token, SAVE, { s: all, b: BANK });
    await request.dispose();
  });

  /** One egg fried rice, on the last step, with everything that step asks filled in. */
  async function filled(page: Page, way: "collection" | "delivery", payWith: "card" | "at_shop" | "bank_transfer") {
    await page.goto(`/${shop.address}`);
    await add(page, 81);
    await openBill(page);
    await page.getByTestId(`way-${way}`).check();
    await toPay(page, { payWith });
    if (way === "delivery") {
      await page.locator("#address").fill("4 Mill Lane, Flat 2");
      await page.locator("#postcode").fill("RG1 1AA");
    }
    await page.locator("#name").fill("Bea Jones");
    await page.locator("#phone").fill(anyPhone());
  }

  /** Return in this field: the keyboard is put away, and nothing is sent. */
  async function returnSendsNothing(page: Page, id: string, sent: { orders: number }) {
    const field = page.locator(`#${id}`);
    // In the step's first half second nothing is sent whatever the field does with the key.
    await expect(send(page)).toHaveCSS("pointer-events", "auto");
    await field.press("Enter");
    // An order sent by the key would have left by now.
    await page.waitForTimeout(600);
    expect(sent.orders).toBe(0);
    await expect(field).not.toBeFocused();
    await expect(field).toHaveAttribute("enterkeyhint", "done");
  }

  /** The button then sends one order, which also shows that the orders are counted. */
  async function buttonSendsOne(page: Page, sent: { orders: number }) {
    await send(page).click();
    await expect.poll(() => sent.orders).toBe(1);
  }

  test("return in the address of a delivery paid by card sends nothing, and the button then sends one order", async ({ page }) => {
    const sent = await phone(page);
    await filled(page, "delivery", "card");
    await returnSendsNothing(page, "address", sent);
    await buttonSendsOne(page, sent);
  });

  for (const [id, way, payWith] of [
    ["phone", "collection", "at_shop"],
    ["name", "collection", "at_shop"],
    ["postcode", "delivery", "bank_transfer"],
  ] as const) {
    test(`return in the ${id} field sends nothing (${payWith})`, async ({ page }) => {
      const sent = await phone(page, SMALL);
      await filled(page, way, payWith);
      await returnSendsNothing(page, id, sent);
      await buttonSendsOne(page, sent);
    });
  }

  test("a return that only accepts characters being composed is left alone", async ({ page }) => {
    const sent = await phone(page);
    await filled(page, "delivery", "card");
    const field = page.locator("#address");
    await field.focus();
    const key = { key: "Enter", code: "Enter", bubbles: true, cancelable: true };
    await field.dispatchEvent("keydown", { ...key, isComposing: true });
    await expect(field).toBeFocused();
    expect(sent.orders).toBe(0);
    // The same key once the characters are in puts the keyboard away: the one above did reach the field.
    await field.dispatchEvent("keydown", key);
    await expect(field).not.toBeFocused();
    expect(sent.orders).toBe(0);
  });

  test("a keyboard's Tab to the button, and Enter there, still sends one order", async ({ page }) => {
    const sent = await phone(page);
    await filled(page, "collection", "at_shop");
    await page.locator("#phone").focus();
    for (let presses = 0; presses < 8 && !(await send(page).evaluate((button) => button === document.activeElement)); presses += 1) await page.keyboard.press("Tab");
    await expect(send(page)).toBeFocused();
    // A key does not wait for the button as a click does: in the step's first half second it is not taken.
    await expect(send(page)).toHaveCSS("pointer-events", "auto");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 20_000 });
    expect(sent.orders).toBe(1);
  });
});

test.describe("no press in the first half second of the last step", () => {
  test.use({ hasTouch: true });
  let shop: CloudShop;
  let card: string;
  test.beforeAll(async ({ playwright }) => {
    const request = await playwright.request.newContext();
    shop = await makeCloudShop(request, "payhalf");
    await owner(request, shop.token, SAVE, { s: all, b: BANK });
    [card] = await seats(request, shop);
    await request.dispose();
  });

  /** From here the page's clock moves only as far as it is told to. */
  const stopClock = async (page: Page) => page.clock.pauseAt((await page.evaluate(() => Date.now())) + 500);

  /** A finger, or a mouse, on the spot where the button is: no tool's wait for the button to take it. */
  async function onTheButton(page: Page, how: "tap" | "click") {
    const box = (await send(page).boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await (how === "tap" ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  }

  /** The press was not taken: nothing sent, and nothing said or shown about it. */
  async function nothingCameOfIt(page: Page, sent: { orders: number }) {
    await page.waitForTimeout(400);
    expect(sent.orders).toBe(0);
    await expect(step(page)).toHaveAttribute("data-step", "pay");
    await expect(send(page)).toHaveAttribute("data-state", "idle");
    await expect(page.getByTestId("bill").getByRole("alert")).toHaveCount(0);
  }

  test("a tablet held sideways at a table: two quick taps on Pay at the counter show step 3 and send nothing", async ({ page }) => {
    const sent = await phone(page, { width: 1180, height: 820 });
    await page.clock.install();
    await page.goto(`/${shop.address}/t/${card}`);
    await expect(page.getByTestId("ordering-for")).toBeVisible();
    await add(page, 81);
    await openBill(page);
    await toCheck(page);
    await stopClock(page);

    await page.getByTestId("pay-at_shop").tap();
    await expect(step(page)).toHaveAttribute("data-step", "pay");
    await page.clock.runFor(170);
    await onTheButton(page, "tap");
    await nothingCameOfIt(page, sent);
    await expect(send(page)).toHaveCSS("pointer-events", "none");
    // A click that reaches the button all the same, as a browser's late one does.
    await send(page).dispatchEvent("click");
    await nothingCameOfIt(page, sent);

    // Back and on again, the half second starts again, however long the step was up before.
    await page.clock.runFor(2_000);
    await page.getByTestId("checkout-back").tap();
    await expect(step(page)).toHaveAttribute("data-step", "check");
    // The page hears that it has arrived back by a timer of its own.
    await page.clock.runFor(50);
    await page.getByTestId("pay-at_shop").tap();
    await expect(step(page)).toHaveAttribute("data-step", "pay");
    await send(page).focus();
    await page.keyboard.press("Enter");
    await nothingCameOfIt(page, sent);
    await page.clock.runFor(500);
    await expect(send(page)).toHaveCSS("pointer-events", "auto");
    await send(page).tap();
    await page.clock.resume();
    await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 20_000 });
    expect(sent.orders).toBe(1);
  });

  test("a double click of a mouse on Bank transfer, for a collection, shows step 3 and sends nothing", async ({ page }) => {
    const sent = await phone(page, { width: 1280, height: 900 });
    await page.clock.install();
    await page.goto(`/${shop.address}`);
    await add(page, 81);
    await openBill(page);
    await page.getByTestId("way-collection").check();
    await toCheck(page);
    await stopClock(page);

    await page.getByTestId("pay-bank_transfer").click();
    await expect(step(page)).toHaveAttribute("data-step", "pay");
    await page.clock.runFor(170);
    await onTheButton(page, "click");
    await nothingCameOfIt(page, sent);

    // The half second over (500ms from when the step was shown), one press sends one order.
    await page.clock.runFor(330);
    await send(page).click();
    await page.clock.resume();
    await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 20_000 });
    expect(sent.orders).toBe(1);
  });

  test("a click made the moment step 3 appears waits for the button, and sends one order", async ({ page }) => {
    const sent = await phone(page);
    await page.goto(`/${shop.address}`);
    await add(page, 81);
    await openBill(page);
    await page.getByTestId("way-collection").check();
    await toCheck(page);
    await page.getByTestId("pay-bank_transfer").click();
    await send(page).click();
    await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 20_000 });
    expect(sent.orders).toBe(1);
  });
});

test.describe("Stripe or Square out of reach", () => {
  const TRY_AGAIN = {
    en: "Card payment is not available right now. Nothing was charged. Try again in a few minutes, or call the shop.",
    zh: "現在未能用卡付款，沒有扣款。請幾分鐘後再試，或致電店舖。",
  };
  const ASK = {
    en: "Card payment is not available right now. Nothing was charged. Try again in a few minutes, or ask at the shop.",
    zh: "現在未能用卡付款，沒有扣款。請幾分鐘後再試，或到店舖查詢。",
  };
  const AT_THE_SHOP = { en: "Card payment is not available right now. Choose another way to pay.", zh: "現在未能用卡付款。請選擇其他付款方式。" };

  const takes = (collection: { inPerson: boolean; card: boolean; bankTransfer: boolean }) => {
    const base = serving("collection");
    return { ...base, payInPerson: collection.inPerson, bankTransfer: collection.bankTransfer, payments: { ...base.payments, collection } };
  };
  const cardsOnly = takes({ inPerson: false, card: true, bankTransfer: false });

  /** A shop of its own that takes cards, and the counter too where asked, with a phone number unless not. */
  async function cardShop(request: APIRequestContext, { counter = false, number = true } = {}) {
    const shop = await makeCloudShop(request, "paydown");
    await owner(request, shop.token, SAVE, { s: counter ? serving("collection") : cardsOnly });
    if (number) await owner(request, shop.token, "mutation($p: ShopPatch!) { updateShop(patch: $p) { __typename } }", { p: { phone: "020 7946 0018" } });
    return shop;
  }

  /** One egg fried rice, on the last step, to pay by card. */
  async function toCard(page: Page, shop: CloudShop, language: "en" | "zh") {
    await page.goto(`/${shop.address}`);
    if (language === "zh") await chinese(page);
    await add(page, 81);
    await openBill(page);
    await toPay(page, { payWith: "card" });
    await expect(send(page)).toBeEnabled();
  }

  async function refusedWith(page: Page, sent: { orders: number }, words: string) {
    await expect(step(page)).toHaveAttribute("data-step", "check");
    await expect(page.getByTestId("checkout-refused")).toHaveText(words);
    await expect(page.getByTestId("checkout-refused")).toBeInViewport();
    expect(sent.orders).toBe(1);
  }

  async function stripeDown(request: APIRequestContext, shop: CloudShop) {
    expect((await request.post(`${process.env.DAN_E2E_FAKE_STRIPE}/__down?account=${shop.account}`)).ok()).toBe(true);
  }

  for (const [language, size] of [["en", SMALL], ["zh", PHONE]] as const) {
    for (const [which, options, words] of [
      ["cards only", {}, TRY_AGAIN],
      ["cards only, with no phone number", { number: false }, ASK],
      ["cards and the counter", { counter: true }, AT_THE_SHOP],
    ] as const) {
      test(`Stripe out of reach at a shop that takes ${which} (${language})`, async ({ page, request }) => {
        const shop = await cardShop(request, options);
        const sent = await phone(page, size);
        await toCard(page, shop, language);
        await stripeDown(request, shop);
        await send(page).click();
        await refusedWith(page, sent, words[language]);
      });
    }
  }

  test("a shop that takes cards through Square, and no longer can as the customer presses Pay", async ({ page, request }) => {
    test.skip(!fakeSquare, squareSkip);
    const shop = await cardShop(request);
    await onSquare(request, shop);
    const sent = await phone(page);
    await page.route("https://*.squarecdn.com/**", (route) => route.fulfill({ contentType: "application/javascript", body: SQUARE_STUB }));
    await toCard(page, shop, "en");
    await expect(page.getByTestId("stub-square-card")).toBeVisible({ timeout: 15_000 });
    // The owner switches cards off with the page open: the cloud refuses the order, and no payment was asked of Square.
    await owner(request, shop.token, SAVE, { s: takes({ inPerson: false, card: false, bankTransfer: true }), b: BANK });
    await send(page).click();
    // The shop is read again, and the customer chooses from the ways there are now (DAN-277).
    await expect(step(page)).toHaveAttribute("data-step", "check");
    await expect(page.getByTestId("pay-changed")).toHaveText("The shop has changed how you can pay. Choose again.");
    await expect(page.getByTestId("pay-changed")).toBeInViewport();
    await expect(page.getByTestId("checkout-refused")).toHaveCount(0);
    await expect(page.getByTestId("pay-card")).toHaveCount(0);
    await expect(page.getByTestId("pay-bank_transfer")).toBeVisible();
    expect(sent.orders).toBe(1);
  });
});

test.describe("less than 30p to pay by card", () => {
  const WORDS = {
    en: "Card payments start at 30p. Add something, or take the promo code off.",
    zh: "用卡付款最少 30p。請加點其他項目，或移除優惠碼。",
  };
  const CODE = "mutation($i: PromoCodeInput!) { savePromoCode(input: $i) { id } }";
  /** £3.80 off the rice's £3.90 leaves 10p; £3.90 off leaves nothing. */
  const codes = [
    { code: "TENLEFT", kind: "fixed", value: 380, ways: ["collection"] },
    { code: "ALLOFF", kind: "fixed", value: 390, ways: ["collection"] },
  ];
  const till = (request: APIRequestContext, shop: Shop263, number: number, pricePence: number) =>
    owner(request, shop.token, "mutation($i: NewItem!) { createItem(input: $i) { id } }", {
      i: { number, nameEn: `Sweet ${number}`, nameZh: "糖", pricePence, allergens: [], categoryId: shop.category },
    });

  type Shop263 = CloudShop & { category: string; cards: string[] };
  let stripe: Shop263;
  let square: Shop263;

  /** A shop with two codes, two tables, and a sweet for 20p. */
  async function sweetShop(request: APIRequestContext, onIts: "stripe" | "square"): Promise<Shop263> {
    const shop = (await makeCloudShop(request, "paysweet")) as Shop263;
    await owner(request, shop.token, SAVE, { s: all, b: BANK });
    if (onIts === "square") await onSquare(request, shop);
    shop.cards = await seats(request, shop, 2);
    shop.category = (await owner<{ catalog: { items: { number: number; categoryId: string }[] } }>(request, shop.token, "{ catalog { items { number categoryId } } }")).catalog.items.find((item) => item.number === 81)!.categoryId;
    await till(request, shop, 90, 20);
    cloudCommand(["shop", "plan", shop.address, "pro"]);
    // A running cloud takes up to a minute to know the plan.
    await expect(async () => {
      const answer = await request.post(`${cloud}/graphql`, { headers: { authorization: `Bearer ${shop.token}` }, data: { query: CODE, variables: { i: codes[0] } } });
      expect(((await answer.json()) as { errors?: unknown[] }).errors).toBeUndefined();
    }).toPass({ timeout: 90_000, intervals: [3_000] });
    await owner(request, shop.token, CODE, { i: codes[1] });
    return shop;
  }

  test.beforeAll(async ({ playwright }) => {
    test.setTimeout(240_000);
    const request = await playwright.request.newContext();
    stripe = await sweetShop(request, "stripe");
    if (fakeSquare) square = await sweetShop(request, "square");
    await request.dispose();
  });

  async function riceWith(page: Page, shop: Shop263, code: string, language: "en" | "zh" = "en") {
    await page.route("https://*.squarecdn.com/**", (route) => route.fulfill({ contentType: "application/javascript", body: SQUARE_STUB }));
    await page.goto(`/${shop.address}`);
    if (language === "zh") await chinese(page);
    await add(page, 81);
    await openBill(page);
    await page.getByTestId("way-collection").check();
    await page.getByTestId("promo-input").fill(code);
    await page.getByTestId("promo-input").press("Enter");
    await expect(page.getByTestId("checkout-promo-line")).toBeVisible();
  }

  /** On step 1, with the words over the dishes, and on the screen. */
  async function toldOnStepOne(page: Page, words: string) {
    await expect(step(page)).toHaveAttribute("data-step", "order");
    await expect(page.getByTestId("checkout-refused")).toHaveText(words);
    await expect(page.getByTestId("checkout-refused")).toHaveAttribute("data-code", "card_minimum");
    await expect(page.getByTestId("checkout-refused")).toBeInViewport();
  }

  for (const [which, size, language] of [
    ["stripe", PHONE, "en"],
    ["stripe", SMALL, "zh"],
    ["square", SMALL, "en"],
  ] as const) {
    test(`a code leaves 10p to pay by card: said at the tap on Pay online, and nothing is sent (${which}, ${language})`, async ({ page }) => {
      test.skip(which === "square" && !fakeSquare, squareSkip);
      const sent = await phone(page, size);
      await riceWith(page, which === "square" ? square : stripe, "TENLEFT", language);
      // Six tries: one more than the orders the cloud takes from an address in ten minutes.
      for (let tries = 0; tries < 6; tries += 1) {
        // Every other time by the browser's back, which leads to the ways to pay with the words not yet put away.
        if (tries % 2) await page.goBack();
        else await toCheck(page);
        await expect(step(page)).toHaveAttribute("data-step", "check");
        await page.getByTestId("pay-card").click();
        await toldOnStepOne(page, WORDS[language]);
      }
      expect(sent.orders).toBe(0);
      await expect(page.getByTestId("bill")).not.toContainText(language === "en" ? "Too many orders from here." : "送出太多訂單");

      await page.getByTestId("promo-remove").click();
      await expect(page.getByTestId("checkout-refused")).toHaveCount(0);
      await toPay(page, { payWith: "card" });
      await expect(send(page)).toBeEnabled();
      await send(page).click();
      await expect.poll(() => sent.orders).toBe(1);
      await expect(page.getByTestId("checkout-refused")).toHaveCount(0);
    });
  }

  test("the words go once a dish has made the sum enough for a card", async ({ page }) => {
    await phone(page);
    await riceWith(page, stripe, "TENLEFT");
    await toCheck(page);
    await page.getByTestId("pay-card").click();
    await toldOnStepOne(page, WORDS.en);
    await page.getByTestId("checkout-line").getByRole("button", { name: "Add: 81", exact: true }).click();
    await expect(page.getByTestId("checkout-total")).toContainText("£4.00");
    await expect(page.getByTestId("checkout-refused")).toHaveCount(0);
  });

  // The wallet: Stripe's own button, whose sheet would open at the 30p its form is drawn with. Square's: its Google Pay.
  for (const which of ["stripe", "square", "wallet", "square-wallet"] as const) {
    test(`a friend at the table takes the bill under 30p: said at the press on Pay, and nothing is sent (${which})`, async ({ page, browser }) => {
      const bySquare = which === "square" || which === "square-wallet";
      test.skip(bySquare && !fakeSquare, squareSkip);
      const shop = bySquare ? square : stripe;
      const sent = await phone(page);
      if (which === "wallet") await page.addInitScript(() => Object.assign(window, { stubWallet: true }));
      await page.route("https://*.squarecdn.com/**", (route) => route.fulfill({ contentType: "application/javascript", body: SQUARE_STUB }));
      // A table of its own for each of a shop's two cases: it keeps its cart.
      const card = shop.cards[which === "wallet" || which === "square-wallet" ? 1 : 0];
      await page.goto(`/${shop.address}/t/${card}`);
      await expect(page.getByTestId("ordering-for")).toBeVisible();
      await add(page, 81);
      await add(page, 90);
      await openBill(page);
      await toPay(page, { payWith: "card" });
      await expect(send(page)).toBeEnabled();

      const other = await friend(browser, shop, card);
      // The friend's bar says the table's cart before it is opened.
      await expect(other.getByTestId("basket-bar")).toContainText("£4.10");
      await openBill(other);
      await other.getByTestId("checkout-line").getByRole("button", { name: "Remove one: 81", exact: true }).click({ timeout: 15_000 });
      await expect(page.getByTestId("checkout-total")).toContainText("£0.20");
      const button = which === "wallet" ? page.getByRole("button", { name: "Stand-in wallet" }) : which === "square-wallet" ? page.getByTestId("stub-google-pay") : send(page);
      await button.click();
      await toldOnStepOne(page, WORDS.en);
      expect(sent.orders).toBe(0);
      // Square was asked for no token, by the card or by the wallet.
      if (bySquare) expect(await page.evaluate(() => (window as unknown as { squareTold: unknown[] }).squareTold)).toEqual([]);
      if (which === "wallet") expect(await page.evaluate(() => (window as unknown as { stubStripe: { wallet: string[] } }).stubStripe.wallet)).toEqual(["rejected"]);
      await other.context().close();
    });
  }

  async function friend(browser: Browser, shop: Shop263, card: string) {
    const other = await (await browser.newContext()).newPage();
    await phone(other);
    await other.goto(`/${shop.address}/t/${card}`);
    await expect(other.getByTestId("ordering-for")).toBeVisible();
    return other;
  }

  test("the cloud's own refusal, for a price that fell while the page was open, gets the same words and step", async ({ page, request }) => {
    await till(request, stripe, 91, 100);
    const sent = await phone(page);
    await page.goto(`/${stripe.address}`);
    await add(page, 91);
    await openBill(page);
    await page.getByTestId("way-collection").check();
    await toPay(page, { payWith: "card" });
    await expect(send(page)).toBeEnabled();
    const { catalog } = await owner<{ catalog: { items: { id: string; number: number }[] } }>(request, stripe.token, "{ catalog { items { id number } } }");
    await owner(request, stripe.token, "mutation($id: ID!) { updateItem(id: $id, patch: { pricePence: 20 }) { id } }", { id: catalog.items.find((item) => item.number === 91)!.id });
    await send(page).click();
    await toldOnStepOne(page, WORDS.en);
    expect(sent.orders).toBe(1);
  });

  test("a free order goes as today, and a second tap on Continue does not send it", async ({ page }) => {
    const sent = await phone(page);
    await page.clock.install();
    await riceWith(page, stripe, "ALLOFF");
    await toCheck(page);
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 500);
    await page.getByTestId("checkout-next").click();
    await expect(step(page)).toHaveAttribute("data-step", "pay");
    const box = (await send(page).boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(400);
    expect(sent.orders).toBe(0);
    await page.clock.runFor(500);
    await send(page).click();
    await expect.poll(() => sent.orders).toBe(1);
    await page.clock.resume();
    await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 20_000 });
  });
});
