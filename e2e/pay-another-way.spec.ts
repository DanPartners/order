import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { toCheck, toPay } from "./checkout";
import { cardPaid, cloud, cloudCommand, cloudShopOn, cloudShopSkip, fakeSquare, fakeStripe, makeCloudShop, itemId, onSquare, owner, serving, SQUARE_STUB, squareSkip, standInStripe, type CloudShop } from "./cloud-shop";

/**
 * After a payment that did not go through, a customer goes back and pays
 * another way (DAN-211, text 05): "Pay another way", "Back" on the page and on
 * the phone. The order is given up at a real Dan cloud, with Stripe and Square
 * stood in for. Each test is a phone on an address of its own, as the cloud
 * counts orders and tries by address.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.describe.configure({ timeout: 180_000 });

const SAVE = "mutation($s: OrderingSettingsInput!, $b: BankDetailsInput) { updateOrderingSettings(settings: $s, bank: $b) { __typename } }";
const SAVE_CODE = "mutation($i: PromoCodeInput!) { savePromoCode(input: $i) { id } }";
const LEFT = "mutation($id: ID!, $n: Int) { setItemRemaining(id: $id, remaining: $n) { id } }";
const way = { inPerson: true, card: true, bankTransfer: true };
const every = { ...serving("collection"), bankTransfer: true, payments: { table: way, collection: way, delivery: { inPerson: false, card: true, bankTransfer: true } } };
// Made-up details: a test shop's, never a real account.
const BANK = { accountName: "Mei Chan Kitchen", sortCode: "123456", accountNumber: "12345678", referencePrefix: "MC" };
const PHONE = { width: 390, height: 844 };

let shop: CloudShop;
/** On Dan Pro, for promo codes and stock counts. */
let pro: CloudShop;
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "another");
  await owner(request, shop.token, SAVE, { s: every, b: BANK });
  pro = await makeCloudShop(request, "anotherpro");
  cloudCommand(["shop", "plan", pro.address, "pro"]);
  // A running cloud takes up to a minute to know the plan.
  await expect(async () => {
    const answer = await request.post(`${cloud}/graphql`, { headers: { authorization: `Bearer ${pro.token}` }, data: { query: SAVE_CODE, variables: { i: { code: "ONCE10", kind: "percent", value: 1000, maxUses: 1, ways: ["collection"] } } } });
    expect(((await answer.json()) as { errors?: unknown }).errors).toBeUndefined();
  }).toPass({ timeout: 90_000, intervals: [3_000] });
  await request.dispose();
});

type Sent = { token: string; key: string | undefined };
type Phone = { caller: string; placed: Sent[]; givenUp: number };

/** A phone of its own, with Stripe.js stood in for. Gives what it has sent. */
async function phone(page: Page, { size = PHONE, stripe = true } = {}): Promise<Phone> {
  const told: Phone = { caller: `10.121.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`, placed: [], givenUp: 0 };
  await page.route(`${cloud}/graphql**`, (route) => route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": told.caller } }));
  page.on("request", (asked) => {
    if ((asked.postData() ?? "").includes("giveUpPayment(")) told.givenUp += 1;
  });
  page.on("response", async (answer) => {
    const asked = answer.request().postData() ?? "";
    if (!asked.includes("placeOrder(")) return;
    const body = (await answer.json().catch(() => null)) as { data?: { placeOrder?: { token: string } } } | null;
    const token = body?.data?.placeOrder?.token;
    if (token) told.placed.push({ token, key: (JSON.parse(asked) as { variables: { input: { sendKey?: string } } }).variables.input.sendKey });
  });
  if (stripe) await standInStripe(page);
  await page.setViewportSize(size);
  return told;
}

const step = (page: Page) => page.getByTestId("checkout-step");
const another = (page: Page) => page.getByTestId("pay-another-way");
const failed = (page: Page) => page.getByTestId("pay-failed");
const add = (page: Page, number: number) => page.getByRole("button", { name: new RegExp(`^(Add: |加入.*)${number} `) }).first().click();
const stripeSays = (page: Page, what: { decline?: string | null; hold?: boolean }) => page.evaluate((change) => void Object.assign((window as unknown as { stubStripe: object }).stubStripe, change), what);
const anyPhone = () => `07700 900${100 + Math.floor(Math.random() * 800)}`;

/** These dishes on the bill, and the bill up. */
async function billOf(page: Page, at: CloudShop, numbers: number[]) {
  await page.goto(`/${at.address}`);
  for (const number of numbers) await add(page, number);
  await page.getByTestId("basket-bar").click();
  await expect(step(page)).toHaveAttribute("data-step", "order");
}

/** A note, then "Pay online", and Stripe refuses the card. */
async function refused(page: Page, note = "") {
  await toCheck(page);
  if (note) {
    await page.getByTestId("add-note").click();
    await page.locator("#notes").fill(note);
  }
  await toPay(page);
  await expect(page.getByTestId("send-order")).toBeEnabled();
  await stripeSays(page, { decline: "Your card was declined." });
  await page.getByTestId("send-order").click();
  await expect(failed(page)).toHaveText("Your card was declined.");
}

/** How the cloud says an order stands, asked by its private link. */
async function standing(request: APIRequestContext, at: CloudShop, token: string): Promise<string> {
  const answer = await request.post(`${cloud}/graphql?shop=${at.address}`, { headers: { origin: "http://localhost:3001" }, data: { query: "query($t: String!) { order(token: $t) { status } }", variables: { t: token } } });
  return ((await answer.json()) as { data: { order: { status: string } } }).data.order.status;
}

type Order = { customerName: string; notes: string; totalPence: number; promo: { code: string } | null; payment: { method: string; status: string }; lines: { number: number; qty: number }[] };
const orders = async (request: APIRequestContext, at: CloudShop) =>
  (await owner<{ orders: Order[] }>(request, at.token, "{ orders { customerName notes totalPence promo { code } payment { method status } lines { number qty } } }")).orders;

/** Sends the order that is on the bill, to pay at the counter, and waits for its page. */
async function atTheCounter(page: Page, name: string) {
  await toPay(page, { payWith: "at_shop" });
  if ((await page.getByLabel("Name").inputValue()) === "") {
    await page.getByLabel("Name").fill(name);
    await page.getByLabel("Phone number").fill(anyPhone());
  }
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("order-status")).toHaveAttribute("data-status", "new", { timeout: 20_000 });
}

test("a refused card, 'Pay another way', then the counter: one order reaches the shop, with the same dishes, note and name", async ({ page, request }) => {
  const told = await phone(page);
  await billOf(page, shop, [81, 81, 2]);
  // The name and phone are given for the counter, before the card is chosen after all.
  await toPay(page, { payWith: "at_shop" });
  await page.getByLabel("Name").fill("Dev Patel");
  await page.getByLabel("Phone number").fill(anyPhone());
  await page.getByTestId("checkout-back").click();
  await refused(page, "Blue door");
  const link = another(page);
  await expect(link).toHaveText("Pay another way");
  expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await link.click();
  await expect(step(page)).toHaveAttribute("data-step", "check");
  await expect(page.getByTestId("checkout-method").getByRole("button")).toHaveCount(3);
  await expect(page.locator("#notes")).toHaveValue("Blue door");
  await expect(page.getByTestId("allergen-confirm")).toBeChecked();
  await expect(page.getByTestId("checkout-total")).toHaveText("£12.00");
  await expect(failed(page)).toHaveCount(0);
  await expect(link).toHaveCount(0);
  expect(await standing(request, shop, told.placed[0].token)).toBe("expired");
  await page.getByTestId("checkout-back").click();
  await expect(page.getByTestId("checkout-line")).toHaveCount(2);
  await atTheCounter(page, "not typed again");
  const sent = await orders(request, shop);
  expect(sent.filter((order) => order.customerName === "Dev Patel")).toEqual([
    expect.objectContaining({ notes: "Blue door", totalPence: 1200, payment: { method: "at_shop", status: "due" }, lines: [{ number: 81, qty: 2 }, { number: 2, qty: 1 }] }),
  ]);
  // Another way is a new order, with a key of its own (DAN-257).
  expect(told.placed).toHaveLength(2);
  expect(told.placed[1].key).not.toBe(told.placed[0].key);
});

test("dishes chosen while the payment waited stay on the bill beside the ones that come back, a dish in both counted together", async ({ page }) => {
  // Beside the menu, where dishes can be added while the bill shows the refused order.
  await phone(page, { size: { width: 1280, height: 900 } });
  await billOf(page, shop, [81]);
  await refused(page);
  await add(page, 81);
  await add(page, 2);
  await another(page).click();
  await expect(step(page)).toHaveAttribute("data-step", "check");
  await expect(page.getByTestId("checkout-total")).toHaveText("£12.00");
  await page.getByTestId("checkout-back").click();
  await expect(page.getByTestId("checkout-line")).toHaveCount(2);
  await expect(page.getByTestId("line-qty")).toHaveText(["2", "1"]);
});

test("a code that works once is taken off the order given up, and works on the next", async ({ page, request }) => {
  const told = await phone(page);
  await billOf(page, pro, [1]);
  await page.getByTestId("promo-input").fill("ONCE10");
  await page.getByTestId("promo-input").press("Enter");
  await expect(page.getByTestId("checkout-total")).toHaveText("£10.62");
  await refused(page);
  await another(page).click();
  await expect(step(page)).toHaveAttribute("data-step", "check");
  await expect(page.getByTestId("checkout-total")).toHaveText("£10.62");
  expect(await standing(request, pro, told.placed[0].token)).toBe("expired");
  await atTheCounter(page, "Code Customer");
  expect((await orders(request, pro)).filter((order) => order.customerName === "Code Customer")).toEqual([expect.objectContaining({ totalPence: 1062, promo: { code: "ONCE10" } })]);
});

test("the last portion of a dish can be ordered again at once", async ({ page, request }) => {
  await owner(request, pro.token, LEFT, { id: await itemId(request, pro, 2), n: 1 });
  const told = await phone(page);
  await billOf(page, pro, [2]);
  await refused(page);
  await another(page).click();
  await expect(step(page)).toHaveAttribute("data-step", "check");
  await expect(page.getByTestId("checkout-total")).toHaveText("£4.20");
  expect(await standing(request, pro, told.placed[0].token)).toBe("expired");
  await atTheCounter(page, "Last Portion");
  expect((await orders(request, pro)).filter((order) => order.customerName === "Last Portion")).toHaveLength(1);
});

test("the payment went through in the same second: the paid order opens with its number, and the bill is empty", async ({ page, request }) => {
  await phone(page);
  // The live channel says nothing, so the page learns of the payment from the answer to giving up.
  await page.routeWebSocket(/\/graphql/, () => {});
  await billOf(page, shop, [81]);
  await refused(page);
  const answers: string[] = [];
  await page.route(`${cloud}/graphql**`, async (route) => {
    if (!(route.request().postData() ?? "").includes("giveUpPayment(")) return route.fallback();
    await cardPaid(request, shop);
    const answer = await route.fetch();
    answers.push(await answer.text());
    await route.fulfill({ response: answer });
  });
  await another(page).click();
  const status = page.getByTestId("order-status");
  await expect(status).toHaveAttribute("data-status", "new", { timeout: 20_000 });
  await expect(status).toHaveAttribute("data-payment", "paid");
  await expect(page.getByTestId("order-number")).toContainText("#");
  expect(answers).toHaveLength(1);
  expect(answers[0]).toContain("already_paid");
  await page.goto(`/${shop.address}`);
  await expect(page.getByTestId("basket-bar")).toHaveCount(0);
});

/** What the stand-in Stripe says of the shop's latest payment: with the bank, not answering, or (no word) waiting as before. */
async function stripeHas(request: APIRequestContext, at: CloudShop, as: "processing" | "down" | "") {
  const state = (await (await request.get(`${fakeStripe}/__state`)).json()) as { intents: { id: string; account: string | null }[] };
  const intent = state.intents.filter((entry) => entry.account === at.account).at(-1)!;
  await request.post(`${fakeStripe}/__intent?id=${intent.id}&as=${as}`);
}

test("the bank is still working, or the payment cannot be stopped: each is said, nothing comes back, and it can be tried again", async ({ page, request }) => {
  const told = await phone(page);
  await billOf(page, shop, [81]);
  await refused(page);
  const processing = "Your bank is still working on this payment. It may still go through: wait a moment before you pay again.";
  const stopped = "We could not stop the payment just now. Try again in a moment.";
  const tried = async (says: string) => {
    const before = told.givenUp;
    await another(page).click();
    await expect.poll(() => told.givenUp).toBe(before + 1);
    await expect(failed(page)).toHaveText(says);
    await expect(another(page)).toBeEnabled();
    await expect(step(page)).toHaveAttribute("data-step", "pay");
  };
  await stripeHas(request, shop, "processing");
  await tried(processing);
  await stripeHas(request, shop, "down");
  await tried(stopped);
  // The line to the shop drops, so there is no answer at all.
  await stripeHas(request, shop, "");
  let dropped = false;
  await page.route(`${cloud}/graphql**`, (route) => {
    if (dropped || !(route.request().postData() ?? "").includes("giveUpPayment(")) return route.fallback();
    dropped = true;
    return route.abort("connectionreset");
  });
  await tried(stopped);
  // The order is still there to pay, as it was.
  expect(await standing(request, shop, told.placed[0].token)).toBe("awaiting_payment");
  await expect(page.getByTestId("checkout-total")).toHaveText("£3.90");
  await expect(page.getByTestId("send-order")).toBeEnabled();
  // And the next try gives it up.
  await another(page).click();
  await expect(step(page)).toHaveAttribute("data-step", "check");
  expect(await standing(request, shop, told.placed[0].token)).toBe("expired");
});

test("a bank transfer is stamped at once and its page shows no link (a guard: the rule is `canGiveUp`'s own test)", async ({ page }) => {
  await phone(page);
  await billOf(page, shop, [81]);
  await toPay(page, { payWith: "bank_transfer", name: "Bank Payer", phone: anyPhone() });
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 20_000 });
  await expect(another(page)).toHaveCount(0);
  await page.goto(`/${shop.address}`);
  await expect(page.getByTestId("your-order")).toBeVisible();
  await expect(another(page)).toHaveCount(0);
});

test("at a shop that takes cards through Square: a refused card, 'Pay another way', then the counter", async ({ page, request }) => {
  test.skip(!fakeSquare, squareSkip);
  const square = await makeCloudShop(request, "anothersq");
  await onSquare(request, square);
  const told = await phone(page, { stripe: false });
  await page.route("https://*.squarecdn.com/**", (route) => route.fulfill({ contentType: "application/javascript", body: SQUARE_STUB }));
  await billOf(page, square, [81, 81]);
  await toCheck(page);
  await page.getByTestId("add-note").click();
  await page.locator("#notes").fill("No onion");
  await toPay(page);
  await expect(page.getByTestId("send-order")).toBeEnabled();
  await page.evaluate(() => (window as unknown as { squareAnswers: unknown[] }).squareAnswers.push({ status: "OK", token: "cnon:declined" }));
  await page.getByTestId("send-order").click();
  await expect(failed(page)).toContainText("The payment did not go through.");
  await expect(another(page)).toHaveText("Pay another way");
  await another(page).click();
  await expect(step(page)).toHaveAttribute("data-step", "check");
  await expect(page.locator("#notes")).toHaveValue("No onion");
  expect(await standing(request, square, told.placed[0].token)).toBe("expired");
  await atTheCounter(page, "Square Customer");
  expect(await orders(request, square)).toEqual([expect.objectContaining({ notes: "No onion", payment: { method: "at_shop", status: "due" }, lines: [{ number: 81, qty: 2 }] })]);
});

test("at a Square shop the phone's Back does nothing while the order is on its way, and the card is then charged once", async ({ page, request }) => {
  test.skip(!fakeSquare, squareSkip);
  const square = await makeCloudShop(request, "anothersq");
  await onSquare(request, square);
  await phone(page, { stripe: false });
  await page.route("https://*.squarecdn.com/**", (route) => route.fulfill({ contentType: "application/javascript", body: SQUARE_STUB }));
  await billOf(page, square, [81]);
  await toPay(page);
  await expect(page.getByTestId("send-order")).toBeEnabled();
  let asked = false;
  let answerNow = () => {};
  const waits = new Promise<void>((done) => (answerNow = done));
  await page.route(`${cloud}/graphql**`, async (route) => {
    if ((route.request().postData() ?? "").includes("placeOrder(")) {
      asked = true;
      await waits;
    }
    await route.fallback();
  });
  await page.getByTestId("send-order").click();
  await expect.poll(() => asked).toBe(true);
  await page.goBack();
  await page.waitForTimeout(500);
  await expect(step(page)).toHaveAttribute("data-step", "pay");
  await expect(page).toHaveURL(/#pay$/);
  answerNow();
  const status = page.getByTestId("order-status");
  await expect(status).toHaveAttribute("data-payment", "paid", { timeout: 20_000 });
});

test("closing the bill gives nothing up: the menu keeps the strip that leads to the order", async ({ page, request }) => {
  const told = await phone(page);
  await billOf(page, shop, [81]);
  await refused(page);
  await page.getByTestId("bill-close").click();
  await expect(page.getByTestId("bill")).toHaveAttribute("data-bill-state", "away");
  await expect(page.getByTestId("your-order")).toBeVisible();
  expect(await standing(request, shop, told.placed[0].token)).toBe("awaiting_payment");
  expect(told.givenUp).toBe(0);
});

const cardButton = (page: Page) => page.getByTestId("send-order");
const backButton = (page: Page) => page.getByTestId("checkout-back");

/** The way to pay chosen at step 2 again, the dishes still on the bill. */
async function atTheWays(page: Page, total: string) {
  await expect(step(page)).toHaveAttribute("data-step", "check");
  await expect(page.getByTestId("checkout-method").getByRole("button")).toHaveCount(3);
  await expect(page.getByTestId("checkout-total")).toHaveText(total);
}

test("the phone's Back after a refusal: one press shows the ways to pay with the dishes, the next the order", async ({ page, request }) => {
  const told = await phone(page);
  await billOf(page, shop, [81, 2]);
  await refused(page, "Side door");
  await page.goBack();
  await atTheWays(page, "£8.10");
  await expect(page.locator("#notes")).toHaveValue("Side door");
  expect(await standing(request, shop, told.placed[0].token)).toBe("expired");
  expect(told.givenUp).toBe(1);
  await page.goBack();
  await expect(step(page)).toHaveAttribute("data-step", "order");
  await expect(page.getByTestId("checkout-line")).toHaveCount(2);
  await expect(page.getByTestId("bill")).toHaveAttribute("data-bill-state", "open");
  // And the one after puts the bill down: nothing of the order given up is left in the history.
  await page.goBack();
  await expect(page.getByTestId("bill")).toHaveAttribute("data-bill-state", "peek");
});

test("'Back' stays on the page once Pay is pressed, and does the same", async ({ page, request }) => {
  const told = await phone(page);
  await billOf(page, shop, [81]);
  await refused(page);
  await expect(backButton(page)).toBeEnabled();
  expect((await backButton(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await backButton(page).click();
  await atTheWays(page, "£3.90");
  expect(await standing(request, shop, told.placed[0].token)).toBe("expired");
  // On, and Back from there is to the order, as on any visit.
  await backButton(page).click();
  await expect(step(page)).toHaveAttribute("data-step", "order");
});

test("while the payment is going through neither Back does anything: as it is sent, with Stripe, and waiting for the bank", async ({ page }) => {
  const told = await phone(page);
  await billOf(page, shop, [81]);
  await toPay(page);
  await expect(cardButton(page)).toBeEnabled();
  // The order is slow to be answered: there is nothing to give up yet.
  let answerNow = () => {};
  const waits = new Promise<void>((done) => (answerNow = done));
  await page.route(`${cloud}/graphql**`, async (route) => {
    if ((route.request().postData() ?? "").includes("placeOrder(")) await waits;
    await route.fallback();
  });
  await stripeSays(page, { hold: true, decline: "Your card was declined." });
  await cardButton(page).click();
  const stays = async () => {
    await page.goBack();
    await page.waitForTimeout(500);
    await expect(step(page)).toHaveAttribute("data-step", "pay");
    await expect(backButton(page)).toBeDisabled();
    await expect(page).toHaveURL(/#pay$/);
    expect(told.givenUp).toBe(0);
  };
  await stays();
  answerNow();
  // With Stripe.
  await expect.poll(() => page.evaluate(() => (window as unknown as { stubStripe: { confirms: unknown[] } }).stubStripe.confirms.length)).toBe(1);
  await stays();
  await page.evaluate(() => (window as unknown as { stubStripe: { release: () => void } }).stubStripe.release());
  await expect(failed(page)).toHaveText("Your card was declined.");
  // Paid this time, and the shop's word still to come.
  await stripeSays(page, { hold: false, decline: null });
  await cardButton(page).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { stubStripe: { confirms: unknown[] } }).stubStripe.confirms.length)).toBe(2);
  await stays();
  await expect(another(page)).toHaveCount(0);
});

test("pressed twice before the shop has answered, the phone's Back gives the order up once", async ({ page }) => {
  const told = await phone(page);
  await billOf(page, shop, [81]);
  await refused(page);
  let answerNow = () => {};
  const waits = new Promise<void>((done) => (answerNow = done));
  await page.route(`${cloud}/graphql**`, async (route) => {
    if ((route.request().postData() ?? "").includes("giveUpPayment(")) await waits;
    await route.fallback();
  });
  await page.goBack();
  await expect(backButton(page)).toBeDisabled();
  await expect(another(page)).toBeDisabled();
  await expect(cardButton(page)).toBeDisabled();
  await page.goBack();
  await expect(step(page)).toHaveAttribute("data-step", "pay");
  answerNow();
  await atTheWays(page, "£3.90");
  expect(told.givenUp).toBe(1);
  await page.goBack();
  await expect(step(page)).toHaveAttribute("data-step", "order");
});

test("the bill still closes while the order is on its way to the shop", async ({ page }) => {
  await phone(page);
  await billOf(page, shop, [81]);
  await toPay(page);
  await expect(cardButton(page)).toBeEnabled();
  await page.route(`${cloud}/graphql**`, async (route) => {
    if ((route.request().postData() ?? "").includes("placeOrder(")) await new Promise((done) => setTimeout(done, 3_000));
    await route.fallback();
  });
  await cardButton(page).click();
  await page.getByTestId("bill-close").click();
  await expect(page.getByTestId("bill")).not.toHaveAttribute("data-bill-state", "open");
  await expect(page).not.toHaveURL(/#/);
});

const PRICE = "mutation($id: ID!, $c: ItemPatch!) { updateItem(id: $id, patch: $c) { id } }";

for (const by of ["Pay another way", "Back"] as const) {
  test(`after a total that changed, '${by}' gives the order up and shows today's prices, on the order and in the total`, async ({ page, request }) => {
    const told = await phone(page);
    await billOf(page, shop, [81]);
    await toPay(page);
    await expect(cardButton(page)).toBeEnabled();
    const id = await itemId(request, shop, 81);
    await owner(request, shop.token, PRICE, { id, c: { pricePence: 450 } });
    try {
      await cardButton(page).click();
      await expect(failed(page)).toHaveText("The total is now £4.50. Nothing has been charged. If that is right, press Pay.");
      await expect(another(page)).toHaveText("Pay another way");
      await (by === "Back" ? backButton(page) : another(page)).click();
      await atTheWays(page, "£4.50");
      expect(await standing(request, shop, told.placed[0].token)).toBe("expired");
      await backButton(page).click();
      // The menu was read again: the dish stands at today's price, where it can be taken off.
      await expect(page.getByTestId("line-total")).toHaveText("£4.50");
      await expect(page.getByTestId("checkout-total")).toHaveText("£4.50");
      expect(told.placed).toHaveLength(1);
    } finally {
      await owner(request, shop.token, PRICE, { id, c: { pricePence: 390 } });
    }
  });
}

test("a delivery priced by Uber keeps its address and has to be priced again (the shop's word that Uber prices it, and Uber's price, are stood in for: no cloud that asks Uber is in this test)", async ({ page, request }) => {
  const delivers = await makeCloudShop(request, "anotheruber");
  await owner(request, delivers.token, SAVE, { s: { ...every, delivery: true, deliveryFeePence: 250, deliveryMinimumPence: 0 }, b: BANK });
  const told = await phone(page);
  let priced = 0;
  const sentQuotes: (string | undefined)[] = [];
  await page.route(`${cloud}/graphql**`, async (route) => {
    const asked = route.request().postData() ?? "";
    const headers = { ...route.request().headers(), "do-connecting-ip": told.caller };
    if (asked.includes("deliveryQuote(")) {
      priced += 1;
      const quote = { token: `uber-${priced}`, feePence: 250, expiresAt: new Date(Date.now() + 900_000).toISOString() };
      return route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: { data: { deliveryQuote: quote } } });
    }
    if (asked.includes("placeOrder(")) {
      // This cloud prices the delivery at the shop's own fee, and knows nothing of the stand-in's price.
      const body = JSON.parse(asked) as { variables: { input: { deliveryQuote?: string } } };
      sentQuotes.push(body.variables.input.deliveryQuote);
      delete body.variables.input.deliveryQuote;
      return route.continue({ headers, postData: JSON.stringify(body) });
    }
    if (asked.includes("deliveryQuoted")) {
      const answer = await route.fetch({ headers });
      const json = (await answer.json()) as { data?: { shop?: { ordering: { deliveryQuoted?: boolean } } } };
      if (json.data?.shop) json.data.shop.ordering.deliveryQuoted = true;
      return route.fulfill({ response: answer, json });
    }
    return route.fallback();
  });
  await billOf(page, delivers, [81]);
  await page.getByTestId("way-delivery").check();
  await toPay(page);
  await page.getByLabel("Delivery address").fill("1 High Street");
  await page.getByLabel("Postcode").fill("M1 1AE");
  await page.getByLabel("Phone number").fill("07700 900456");
  await page.getByLabel("Name").fill("Ann Lee");
  await page.getByTestId("get-quote").click();
  await expect(page.getByTestId("quote-fee")).toHaveText("£2.50");
  await expect(cardButton(page)).toBeEnabled();
  await stripeSays(page, { decline: "Your card was declined." });
  await cardButton(page).click();
  await expect(failed(page)).toHaveText("Your card was declined.");
  await another(page).click();
  await expect(step(page)).toHaveAttribute("data-step", "check");
  expect(await standing(request, delivers, told.placed[0].token)).toBe("expired");
  // To pay another way: the address is there, and the price is to be asked for.
  await page.getByTestId("pay-card").click();
  await expect(page.getByLabel("Delivery address")).toHaveValue("1 High Street");
  await expect(page.getByLabel("Postcode")).toHaveValue("M1 1AE");
  await expect(page.getByTestId("quote-fee")).toHaveCount(0);
  await stripeSays(page, { decline: null });
  await cardButton(page).click();
  await expect(page.getByTestId("delivery-quote")).toContainText("Get the delivery price first.");
  expect(told.placed).toHaveLength(1);
  expect(priced).toBe(1);
  await page.getByTestId("get-quote").click();
  await expect(page.getByTestId("quote-fee")).toHaveText("£2.50");
  await cardButton(page).click();
  await expect.poll(() => told.placed.length).toBe(2);
  expect(sentQuotes).toEqual(["uber-1", "uber-2"]);
});

const HOLDS = "Your order waiting for payment may be using it. Open it from the menu to pay.";
const holds = (page: Page) => page.getByTestId("waiting-holds");

/** The bill closed with its order still waiting, and the same dishes chosen again. */
async function againAfterClosing(page: Page, numbers: number[]) {
  await page.getByTestId("bill-close").click();
  await expect(page.getByTestId("your-order")).toBeVisible();
  for (const number of numbers) await add(page, number);
  await page.getByTestId("basket-bar").click();
  await expect(step(page)).toHaveAttribute("data-step", "order");
}

test("a code that the waiting order holds: the refusal says which order may be using it, and not on a phone without one", async ({ page, browser, request }) => {
  await owner(request, pro.token, SAVE_CODE, { i: { code: "HELD1", kind: "percent", value: 1000, maxUses: 1, ways: ["collection"] } });
  // A code that stays good, so that the shop goes on showing the field.
  await owner(request, pro.token, SAVE_CODE, { i: { code: "ALWAYS5", kind: "percent", value: 500, ways: ["collection"] } });
  const useCode = async (on: Page) => {
    await on.getByTestId("promo-input").fill("HELD1");
    await on.getByTestId("promo-input").press("Enter");
  };
  await phone(page);
  await billOf(page, pro, [1]);
  await useCode(page);
  await expect(page.getByTestId("checkout-total")).toHaveText("£10.62");
  await refused(page);
  await againAfterClosing(page, [1]);
  // The code was still on: the shop takes it off, and says so by the button.
  await expect(page.getByTestId("promo-dropped")).toHaveAttribute("data-code", "promo_used_up");
  await expect(holds(page)).toHaveText(HOLDS);
  await expect(holds(page)).toBeInViewport();
  // The page loaded again has forgotten the code: typed again, it is refused under its field.
  await page.reload();
  await billOf(page, pro, [1]);
  await useCode(page);
  await expect(page.getByTestId("promo-error")).toHaveAttribute("data-code", "promo_used_up");
  await expect(holds(page)).toHaveText(HOLDS);

  const context = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const other = await context.newPage();
  await phone(other);
  await billOf(other, pro, [1]);
  await useCode(other);
  await expect(other.getByTestId("promo-error")).toHaveAttribute("data-code", "promo_used_up");
  await other.waitForTimeout(1_000);
  await expect(holds(other)).toHaveCount(0);
  await context.close();
});

for (const [how, put] of [
  ["the X", (page: Page) => page.getByTestId("bill-close").click()],
  ["one press of the phone's Back", (page: Page) => page.goBack().then(() => {})],
] as const) {
  test(`the last portion that the waiting order holds, alone on the bill: the refusal stays up and says so, until ${how} puts the bill down`, async ({ page, request }) => {
    await owner(request, pro.token, LEFT, { id: await itemId(request, pro, 2), n: 1 });
    await phone(page);
    await billOf(page, pro, [2]);
    await refused(page);
    // The menu on this phone was read before the order took it.
    await againAfterClosing(page, [2]);
    await toPay(page, { payWith: "at_shop", name: "Late Comer", phone: anyPhone() });
    await page.getByTestId("send-order").click();
    // The cloud names the dish, so the note that says what came off says the refusal (DAN-261).
    await expect(page.getByTestId("bill-empty").getByTestId("taken-off")).toContainText("2 Mini vegetable spring rolls has just sold out, so your order was not sent.");
    // The menu has been read again by now, without the dish: the bill is still up.
    await page.waitForTimeout(1_500);
    await expect(page.getByTestId("bill")).toHaveAttribute("data-bill-state", "open");
    await expect(holds(page)).toHaveText(HOLDS);
    await expect(holds(page)).toBeInViewport();
    // Nothing is on it: no number or count in its head, no total and nothing to send.
    await expect(page.getByTestId("bill-about")).not.toContainText("·");
    await expect(page.getByTestId("checkout-total")).toHaveCount(0);
    await expect(page.getByTestId("send-order")).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("held.png") });
    await put(page);
    await expect(page.getByTestId("bill")).toHaveAttribute("data-bill-state", "away");
    await expect(page.getByTestId("your-order")).toBeVisible();
    await expect(page).not.toHaveURL(/#/);
  });
}

test("the last portions that the waiting order holds, taken off by hand: the refusal is over, and no empty bill stays up for it", async ({ page, request }) => {
  await owner(request, pro.token, LEFT, { id: await itemId(request, pro, 2), n: 3 });
  await phone(page);
  await billOf(page, pro, [2]);
  await refused(page);
  // The menu on this phone was read before the order took one of the three.
  await againAfterClosing(page, [2, 2, 2]);
  await toPay(page, { payWith: "at_shop", name: "Late Comer", phone: anyPhone() });
  await page.getByTestId("send-order").click();
  await expect(step(page)).toHaveAttribute("data-step", "order");
  await expect(holds(page)).toHaveText(HOLDS);
  const less = page.getByTestId("bill").getByRole("button", { name: "Remove one: 2", exact: true });
  for (let left = 0; left < 3; left++) await less.click();
  await expect(page.getByTestId("bill")).toHaveAttribute("data-bill-state", "away");
  await expect(page.getByTestId("your-order")).toBeVisible();
});

test("on a phone that knows no earlier order, the bill whose only dish sold out goes down as before", async ({ page, browser, request }) => {
  await owner(request, pro.token, LEFT, { id: await itemId(request, pro, 2), n: 1 });
  await phone(page);
  await billOf(page, pro, [2]);
  await toPay(page, { payWith: "at_shop", name: "Second Comer", phone: anyPhone() });
  const context = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const other = await context.newPage();
  await phone(other);
  await billOf(other, pro, [2]);
  await atTheCounter(other, "First Comer");
  await context.close();
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("bill")).toHaveAttribute("data-bill-state", "away");
});

test("the last portion that the waiting order holds: the refusal as the order is sent says so too", async ({ page, request }) => {
  await owner(request, pro.token, LEFT, { id: await itemId(request, pro, 2), n: 1 });
  await phone(page);
  await billOf(page, pro, [2, 81]);
  await refused(page);
  // The menu on this phone was read before the order took it. With another dish, so that the bill stays up: a phone's
  // bill with nothing left on it goes down, and takes the refusal with it.
  await againAfterClosing(page, [2, 81]);
  await toPay(page, { payWith: "at_shop", name: "Late Comer", phone: anyPhone() });
  await page.getByTestId("send-order").click();
  // The dish is gone itself, so the note that names what came off says the refusal (DAN-261), and the line stands under it.
  await expect(page.getByTestId("bill").getByTestId("taken-off")).toHaveText("Just sold out, so taken off your order: 2 Mini vegetable spring rolls.");
  await expect(holds(page)).toHaveText(HOLDS);
  await expect(holds(page)).toBeInViewport();
  // It is about that note, and goes with it.
  await page.getByTestId("bill").getByTestId("taken-off-close").click();
  await expect(holds(page)).toHaveCount(0);
});

test("the last portion that the waiting order holds, all a bill beside the menu had: the emptied bill says so too", async ({ page, context, request }) => {
  await owner(request, pro.token, LEFT, { id: await itemId(request, pro, 2), n: 1 });
  const size = { width: 1280, height: 900 };
  // A second tab whose menu is read while the last one is still there.
  const other = await context.newPage();
  await phone(other, { size });
  await other.goto(`/${pro.address}`);
  await expect(other.getByRole("button", { name: /^Add: 2 / }).first()).toBeVisible();
  await phone(page, { size });
  await billOf(page, pro, [2]);
  await refused(page);
  await other.bringToFront();
  await add(other, 2);
  await toPay(other, { payWith: "at_shop", name: "Late Comer", phone: anyPhone() });
  await other.getByTestId("send-order").click();
  const empty = other.getByTestId("bill-empty");
  await expect(empty.getByTestId("taken-off")).toHaveText("2 Mini vegetable spring rolls has just sold out, so your order was not sent. Choose something else.");
  await expect(holds(other)).toHaveText(HOLDS);
  await expect(holds(other)).toBeInViewport();
});

/** How much of the screen is taken by what stays under the bill's scrolling body. */
const footShare = (page: Page) =>
  step(page).evaluate((shown) => {
    const body = shown.parentElement!;
    return (body.parentElement!.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom) / window.innerHeight;
  });

/** The reason and the way back are on the screen, in the bill's body, and what is fixed under it takes a third at most. */
async function footLeavesRoom(page: Page) {
  await expect(another(page)).toBeInViewport({ ratio: 1 });
  await expect(failed(page)).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId("send-order")).toBeInViewport({ ratio: 1 });
  await page.waitForTimeout(600);
  expect(await footShare(page)).toBeLessThanOrEqual(1 / 3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
}

for (const language of ["en", "zh"] as const) {
  test(`on a phone under 600px high the reason and the way back scroll with the bill, and the foot stays a third at most (${language})`, async ({ page, request }) => {
    await phone(page, { size: { width: 320, height: 568 } });
    await page.goto(`/${shop.address}`);
    if (language === "zh") await page.getByRole("button", { name: "中文", exact: true }).first().click();
    await add(page, 81);
    await page.getByTestId("basket-bar").click();
    await toPay(page);
    await expect(cardButton(page)).toBeEnabled();
    const id = await itemId(request, shop, 81);
    await owner(request, shop.token, PRICE, { id, c: { pricePence: 450 } });
    try {
      await cardButton(page).click();
      await expect(failed(page)).toContainText("£4.50");
      await footLeavesRoom(page);
      await page.screenshot({ path: test.info().outputPath(`short-total-${language}.png`) });
      await another(page).click();
      await expect(step(page)).toHaveAttribute("data-step", "check");
      await page.getByTestId("pay-card").click();
      await expect(cardButton(page)).toBeEnabled();
      await stripeSays(page, { decline: "Your card was declined." });
      await cardButton(page).click();
      await expect(failed(page)).toHaveText("Your card was declined.");
      await footLeavesRoom(page);
      await page.screenshot({ path: test.info().outputPath(`short-refused-${language}.png`) });
    } finally {
      await owner(request, shop.token, PRICE, { id, c: { pricePence: 390 } });
    }
  });
}

test("the answer is lost after the shop gave the order up: the dishes come back on the ways to pay, and it is never said to have run out of time", async ({ page, request }) => {
  const told = await phone(page);
  await billOf(page, shop, [81]);
  await refused(page);
  let lost = false;
  await page.route(`${cloud}/graphql**`, async (route) => {
    if (lost || !(route.request().postData() ?? "").includes("giveUpPayment(")) return route.fallback();
    lost = true;
    await route.fetch({ headers: { ...route.request().headers(), "do-connecting-ip": told.caller } });
    await route.abort("connectionreset");
  });
  // Watched from here on: it is not to be seen even for a moment.
  await page.evaluate(() => {
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="pay-lapsed"]')) (window as unknown as { ranOut: boolean }).ranOut = true;
    }).observe(document.body, { childList: true, subtree: true });
  });
  await another(page).click();
  await atTheWays(page, "£3.90");
  expect(told.givenUp).toBe(2);
  expect(await page.evaluate(() => (window as unknown as { ranOut?: boolean }).ranOut ?? false)).toBe(false);
  expect(await standing(request, shop, told.placed[0].token)).toBe("expired");
});

test("the time to pay runs out with other dishes chosen meanwhile: 'Back to the bill' puts the order's dishes beside them", async ({ page, request }) => {
  const told = await phone(page, { size: { width: 1280, height: 900 } });
  await billOf(page, shop, [81]);
  await refused(page);
  await add(page, 81);
  await add(page, 2);
  // Ended at the shop without a press here, as when its time is up.
  const ended = await request.post(`${cloud}/graphql?shop=${shop.address}`, {
    headers: { origin: "http://localhost:3001", "do-connecting-ip": told.caller },
    data: { query: "mutation($t: String!) { giveUpPayment(token: $t) { status } }", variables: { t: told.placed[0].token } },
  });
  expect(await ended.text()).toContain("expired");
  await page.getByTestId("pay-lapsed").getByRole("button").click();
  await expect(step(page)).toHaveAttribute("data-step", "order");
  await expect(page.getByTestId("checkout-line")).toHaveCount(2);
  await expect(page.getByTestId("line-qty")).toHaveText(["2", "1"]);
});

const UPRIGHT = { width: 834, height: 1194 };
const ACROSS = { width: 1194, height: 834 };

/** Turned while a payment is going through: the phone's Back and the page's own do nothing, and nothing is given up. */
async function turnedMidPayment(page: Page, told: Phone) {
  await page.setViewportSize(ACROSS);
  await expect(page.locator(".bill-sheet")).toHaveCount(0);
  await page.waitForTimeout(500);
  await expect(backButton(page)).toBeDisabled();
  await page.goBack();
  await page.waitForTimeout(500);
  await expect(step(page)).toHaveAttribute("data-step", "pay");
  expect(told.givenUp).toBe(0);
}

test("a tablet turned while the payment is going through with Stripe: neither Back does anything until Stripe has answered", async ({ page }) => {
  const told = await phone(page, { size: UPRIGHT });
  await billOf(page, shop, [81]);
  await toPay(page);
  await expect(cardButton(page)).toBeEnabled();
  await stripeSays(page, { hold: true, decline: "Your card was declined." });
  await cardButton(page).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { stubStripe: { confirms: unknown[] } }).stubStripe.confirms.length)).toBe(1);
  await turnedMidPayment(page, told);
  await page.evaluate(() => (window as unknown as { stubStripe: { release: () => void } }).stubStripe.release());
  // Answered: said on the bill as it now stands, and the way back is there again.
  await expect(failed(page)).toHaveText("Your card was declined.");
  await expect(backButton(page)).toBeEnabled();
});

test("at a Square shop, a tablet turned while the card is being charged: neither Back does anything until Square has answered", async ({ page, request }) => {
  test.skip(!fakeSquare, squareSkip);
  const square = await makeCloudShop(request, "anothersq");
  await onSquare(request, square);
  const told = await phone(page, { size: UPRIGHT, stripe: false });
  await page.route("https://*.squarecdn.com/**", (route) => route.fulfill({ contentType: "application/javascript", body: SQUARE_STUB }));
  await billOf(page, square, [81]);
  await toPay(page);
  await expect(cardButton(page)).toBeEnabled();
  let asked = false;
  let answerNow = () => {};
  const waits = new Promise<void>((done) => (answerNow = done));
  await page.route(`${cloud}/graphql**`, async (route) => {
    if ((route.request().postData() ?? "").includes("paySquareOrder(")) {
      asked = true;
      await waits;
    }
    await route.fallback();
  });
  await cardButton(page).click();
  await expect.poll(() => asked).toBe(true);
  await turnedMidPayment(page, told);
  answerNow();
  await expect(page.getByTestId("order-status")).toHaveAttribute("data-payment", "paid", { timeout: 20_000 });
});

/** Closes the bill with its order still waiting, and follows the menu's strip to that order's own page. */
async function toItsPage(page: Page) {
  await page.getByTestId("bill-close").click();
  await page.getByTestId("your-order").click();
  await expect(page.getByTestId("order-status")).toHaveAttribute("data-status", "awaiting_payment", { timeout: 20_000 });
}

const orderPage = (at: CloudShop, token: string) => `/${at.address}/order/${token}`;
const AT_BANK = "Your bank is still working on this payment. It may still go through: wait a moment before you pay again.";
const NOT_STOPPED = "We could not stop the payment just now. Try again in a moment.";
/** What the Stripe stood in for in the browser says of the payment from now on. */
const intentIs = (page: Page, intent: unknown) => page.evaluate((said) => void ((window as unknown as { stubIntent: unknown }).stubIntent = said), intent);

test("on the order's own page, a refused card, 'Pay another way', then the counter: the bill comes up on the ways to pay, with the dishes, note and name", async ({ page, request }) => {
  const told = await phone(page);
  await billOf(page, shop, [81, 81, 2]);
  await toPay(page, { payWith: "at_shop" });
  await page.getByLabel("Name").fill("Page Patel");
  await page.getByLabel("Phone number").fill(anyPhone());
  await page.getByTestId("checkout-back").click();
  await refused(page, "Red door");
  await toItsPage(page);
  await page.getByTestId("pay-button").click();
  await expect(page.getByTestId("card-payment")).toContainText("Your card was declined.");
  const link = another(page);
  await expect(link).toHaveText("Pay another way");
  expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await link.click();
  await atTheWays(page, "£12.00");
  await expect(page.locator("#notes")).toHaveValue("Red door");
  await expect(page.getByTestId("bill")).toHaveAttribute("data-bill-state", "open");
  expect(await standing(request, shop, told.placed[0].token)).toBe("expired");
  // The phone's Back goes on as from the menu: the order, then the bill is down. The order's page is not come back to.
  await page.goBack();
  await expect(step(page)).toHaveAttribute("data-step", "order");
  await expect(page.getByTestId("line-qty")).toHaveText(["2", "1"]);
  await page.goBack();
  await expect(page.getByTestId("bill")).toHaveAttribute("data-bill-state", "peek");
  expect(new URL(page.url()).pathname).toBe(`/${shop.address}`);
  await page.getByTestId("basket-bar").click();
  await atTheCounter(page, "not typed again");
  expect((await orders(request, shop)).filter((order) => order.customerName === "Page Patel")).toEqual([
    expect.objectContaining({ notes: "Red door", totalPence: 1200, payment: { method: "at_shop", status: "due" }, lines: [{ number: 81, qty: 2 }, { number: 2, qty: 1 }] }),
  ]);
});

test("the order's page loaded afresh, after other dishes were chosen: both are on the bill, with the note and the code the order was sent with", async ({ page, request }) => {
  await owner(request, pro.token, SAVE_CODE, { i: { code: "PAGE10", kind: "percent", value: 1000, ways: ["collection"] } });
  const told = await phone(page);
  await billOf(page, pro, [1]);
  await page.getByTestId("promo-input").fill("PAGE10");
  await page.getByTestId("promo-input").press("Enter");
  await expect(page.getByTestId("checkout-total")).toHaveText("£10.62");
  await toPay(page, { payWith: "at_shop" });
  await page.getByLabel("Name").fill("Own Owen");
  const number = anyPhone();
  await page.getByLabel("Phone number").fill(number);
  await page.getByTestId("checkout-back").click();
  await refused(page, "Side gate");
  await page.getByTestId("bill-close").click();
  await add(page, 81);
  // A page loaded again has none of what was typed: only what the order says.
  await page.goto(orderPage(pro, told.placed[0].token));
  await another(page).click();
  await expect(step(page)).toHaveAttribute("data-step", "check");
  await expect(page.getByTestId("checkout-total")).toHaveText("£14.13");
  await expect(page.locator("#notes")).toHaveValue("Side gate");
  await expect(page.getByTestId("allergen-confirm")).not.toBeChecked();
  expect(await standing(request, pro, told.placed[0].token)).toBe("expired");
  // This is the phone that placed it: who to ask for is back as well.
  await toPay(page, { payWith: "at_shop" });
  await expect(page.getByLabel("Name")).toHaveValue("Own Owen");
  await expect(page.getByLabel("Phone number")).toHaveValue(number);
  await page.getByTestId("checkout-back").click();
  await page.getByTestId("checkout-back").click();
  await expect(page.getByTestId("checkout-line")).toHaveCount(2);
});

test("on the order's page, a payment that went through in the same second shows the paid order with its number, and nothing goes back on the bill", async ({ page, request }) => {
  const told = await phone(page);
  await page.routeWebSocket(/\/graphql/, () => {});
  await billOf(page, shop, [81]);
  await refused(page);
  await toItsPage(page);
  const answers: string[] = [];
  await page.route(`${cloud}/graphql**`, async (route) => {
    if (!(route.request().postData() ?? "").includes("giveUpPayment(")) return route.fallback();
    await cardPaid(request, shop);
    const answer = await route.fetch({ headers: { ...route.request().headers(), "do-connecting-ip": told.caller } });
    answers.push(await answer.text());
    await route.fulfill({ response: answer });
  });
  await another(page).click();
  const status = page.getByTestId("order-status");
  await expect(status).toHaveAttribute("data-status", "new", { timeout: 20_000 });
  await expect(status).toHaveAttribute("data-payment", "paid");
  await expect(page.getByTestId("order-number")).toContainText("#");
  await expect(another(page)).toHaveCount(0);
  expect(answers[0]).toContain("already_paid");
  await page.goto(`/${shop.address}`);
  await expect(page.getByTestId("your-order")).toBeVisible();
  await expect(page.getByTestId("basket-bar")).toHaveCount(0);
});

test("on the order's page, a payment that cannot be stopped or is with the bank is said so, and nothing is given back", async ({ page, request }) => {
  const told = await phone(page);
  await billOf(page, shop, [81]);
  await refused(page);
  await toItsPage(page);
  const stays = async () => {
    expect(await standing(request, shop, told.placed[0].token)).toBe("awaiting_payment");
    await expect(page).toHaveURL(new RegExp(`/order/${told.placed[0].token}$`));
  };
  await stripeHas(request, shop, "down");
  await another(page).click();
  await expect(failed(page)).toHaveText(NOT_STOPPED);
  await expect(another(page)).toBeEnabled();
  await expect(page.getByTestId("pay-button")).toBeEnabled();
  await stays();
  // Now the bank has it: the shop says so, and so does Stripe when the page asks.
  await stripeHas(request, shop, "processing");
  await intentIs(page, { status: "processing" });
  await another(page).click();
  await expect(page.getByTestId("payment-working")).toHaveText(AT_BANK);
  await expect(another(page)).toHaveCount(0);
  await expect(page.getByTestId("card-payment")).toHaveCount(0);
  await stays();
  // The bank says no: the form is back, with the link, and nothing is said of the bank.
  await stripeHas(request, shop, "");
  await intentIs(page, { status: "requires_payment_method", last_payment_error: { type: "card_error" } });
  await expect(page.getByTestId("payment-refused")).toBeVisible({ timeout: 20_000 });
  await expect(failed(page)).toHaveCount(0);
  await another(page).click();
  await atTheWays(page, "£3.90");
  expect(await standing(request, shop, told.placed[0].token)).toBe("expired");
});

test("on the order's page, the answer lost after the shop gave the order up: the dishes still come back, and it never reads as run out of time", async ({ page }) => {
  const told = await phone(page);
  await billOf(page, shop, [81]);
  await refused(page);
  await toItsPage(page);
  let lost = false;
  await page.route(`${cloud}/graphql**`, async (route) => {
    if (lost || !(route.request().postData() ?? "").includes("giveUpPayment(")) return route.fallback();
    lost = true;
    await route.fetch({ headers: { ...route.request().headers(), "do-connecting-ip": told.caller } });
    await route.abort("connectionreset");
  });
  await page.evaluate(() => {
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="order-status"][data-status="expired"]')) (window as unknown as { ranOut: boolean }).ranOut = true;
    }).observe(document.body, { childList: true, subtree: true, attributes: true });
  });
  await another(page).click();
  await atTheWays(page, "£3.90");
  expect(told.givenUp).toBe(2);
  expect(await page.evaluate(() => (window as unknown as { ranOut?: boolean }).ranOut ?? false)).toBe(false);
});

/** The shop as the cloud answers for one Stripe has paused: with no key to take a card with. */
async function pausedByStripe(page: Page, told: Phone) {
  await page.route(`${cloud}/graphql**`, async (route) => {
    if (!(route.request().postData() ?? "").includes("serving {")) return route.fallback();
    const answer = await route.fetch({ headers: { ...route.request().headers(), "do-connecting-ip": told.caller } });
    const body = (await answer.json()) as { data: { shop: { stripePublishableKey: string | null; stripeAccount: string | null } } };
    Object.assign(body.data.shop, { stripePublishableKey: null, stripeAccount: null });
    await route.fulfill({ response: answer, json: body });
  });
}

test("a shop with only the card has no link on its order's page, and where it cannot take one still offers a new order", async ({ page, request }) => {
  const cards = await makeCloudShop(request, "anothercard");
  const only = { inPerson: false, card: true, bankTransfer: false };
  await owner(request, cards.token, SAVE, { s: { ...serving("collection"), payInPerson: false, payments: { table: way, collection: only, delivery: only } } });
  const told = await phone(page);
  await billOf(page, cards, [81]);
  await refused(page);
  await toItsPage(page);
  await page.getByTestId("pay-button").click();
  await expect(page.getByTestId("card-payment")).toContainText("Your card was declined.");
  await expect(another(page)).toHaveCount(0);
  await pausedByStripe(page, told);
  await page.reload();
  await expect(page.getByTestId("payment-no_card")).toContainText("Please order again and pay another way");
  await expect(page.getByTestId("new-order")).toBeVisible();
  await expect(another(page)).toHaveCount(0);
});

test("on the order's page on a tablet, the link brings the bill beside the menu to its ways to pay", async ({ page, request }) => {
  const told = await phone(page);
  await billOf(page, shop, [81]);
  await refused(page);
  // Ordered on a phone's width, followed on a tablet's.
  await page.setViewportSize(ACROSS);
  await page.goto(orderPage(shop, told.placed[0].token));
  await another(page).click();
  await atTheWays(page, "£3.90");
  expect(await standing(request, shop, told.placed[0].token)).toBe("expired");
});

/** The shop answers every try to give an order up from this page: too many of them. */
const tooMany = (page: Page) =>
  page.route(`${cloud}/graphql**`, async (route) => {
    if (!(route.request().postData() ?? "").includes("giveUpPayment(")) return route.fallback();
    await route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: { data: null, errors: [{ message: "Refused.", extensions: { code: "rate_limited" } }] } });
  });

/** The order ends at the shop without the page asking, as when its time is up. */
async function endedAtTheShop(request: APIRequestContext, at: CloudShop, told: Phone) {
  const ended = await request.post(`${cloud}/graphql?shop=${at.address}`, {
    headers: { origin: "http://localhost:3001", "do-connecting-ip": told.caller },
    data: { query: "mutation($t: String!) { giveUpPayment(token: $t) { status } }", variables: { t: told.placed[0].token } },
  });
  expect(await ended.text()).toContain("expired");
}

const TOO_MANY = { en: "Too many tries to stop this payment. Try again later.", zh: "嘗試停止付款的次數太多，請稍後再試。" };

test("on the order's page, too many tries and then the time runs out: the dishes still come back to the ways to pay", async ({ page, request }) => {
  const told = await phone(page);
  await billOf(page, shop, [81]);
  await refused(page);
  await toItsPage(page);
  await tooMany(page);
  await another(page).click();
  await expect(failed(page)).toHaveText(TOO_MANY.en);
  await endedAtTheShop(request, shop, told);
  await atTheWays(page, "£3.90");
  // The press, and one more on hearing that the order had ended.
  expect(told.givenUp).toBe(2);
  await page.getByTestId("checkout-back").click();
  await expect(page.getByTestId("checkout-line")).toHaveCount(1);
});

test("too many tries on the bill and then the time runs out: the dishes still come back to the ways to pay", async ({ page, request }) => {
  const told = await phone(page);
  await billOf(page, shop, [81]);
  await refused(page);
  await tooMany(page);
  await another(page).click();
  await expect(failed(page)).toHaveText(TOO_MANY.en);
  await endedAtTheShop(request, shop, told);
  await atTheWays(page, "£3.90");
  expect(told.givenUp).toBe(2);
  await page.getByTestId("checkout-back").click();
  await expect(page.getByTestId("checkout-line")).toHaveCount(1);
});

test("the order's page says in Chinese that there were too many tries", async ({ page }) => {
  await phone(page);
  await billOf(page, shop, [81]);
  await refused(page);
  await toItsPage(page);
  await page.getByRole("button", { name: "中文", exact: true }).first().click();
  await tooMany(page);
  await another(page).click();
  await expect(failed(page)).toHaveText(TOO_MANY.zh);
  for (const [width, height] of [[390, 844], [320, 568]] as const) {
    await page.setViewportSize({ width, height });
    await another(page).scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.waitForTimeout(600);
    await page.screenshot({ path: test.info().outputPath(`page-too-many-${width}-zh.png`) });
  }
});

test("on a phone that did not place the order, 'Pay another way' brings its dishes and nothing of who ordered", async ({ page, browser, request }) => {
  const told = await phone(page);
  await billOf(page, shop, [81, 81]);
  await toPay(page, { payWith: "at_shop" });
  await page.getByLabel("Name").fill("Theirs Thomas");
  await page.getByLabel("Phone number").fill(anyPhone());
  await page.getByTestId("checkout-back").click();
  await refused(page, "Their note");

  // Somebody else, with the link and a dish of their own.
  const context = await browser.newContext();
  const other = await context.newPage();
  await phone(other);
  await other.goto(`/${shop.address}`);
  await add(other, 2);
  await other.goto(orderPage(shop, told.placed[0].token));
  await another(other).click();
  await atTheWays(other, "£12.00");
  await expect(other.locator("#notes")).not.toBeVisible();
  await toPay(other, { payWith: "at_shop" });
  await expect(other.getByLabel("Name")).toHaveValue("");
  await expect(other.getByLabel("Phone number")).toHaveValue("");
  expect(await standing(request, shop, told.placed[0].token)).toBe("expired");
  await context.close();
});

test("at a Square shop, paid as it was given up and the order cannot be read: the page says the payment is being checked, and shows no form", async ({ page, request }) => {
  test.skip(!fakeSquare, squareSkip);
  const square = await makeCloudShop(request, "anothersq");
  await onSquare(request, square);
  const told = await phone(page, { stripe: false });
  await page.route("https://*.squarecdn.com/**", (route) => route.fulfill({ contentType: "application/javascript", body: SQUARE_STUB }));
  // The page hears nothing by itself: what it knows, it asks for.
  await page.routeWebSocket(/\/graphql/, () => {});
  await billOf(page, square, [81]);
  await toPay(page);
  await expect(page.getByTestId("send-order")).toBeEnabled();
  await page.evaluate(() => (window as unknown as { squareAnswers: unknown[] }).squareAnswers.push({ status: "OK", token: "cnon:declined" }));
  await page.getByTestId("send-order").click();
  await expect(failed(page)).toContainText("The payment did not go through.");
  await toItsPage(page);
  await expect(page.getByTestId("pay-button")).toBeEnabled();
  let readable = false;
  await page.route(`${cloud}/graphql**`, async (route) => {
    if (readable || !(route.request().postData() ?? "").includes("query Order(")) return route.fallback();
    await route.abort("connectionreset");
  });
  // Paid meanwhile, as from another tab.
  const paid = await request.post(`${cloud}/graphql?shop=${square.address}`, {
    headers: { origin: "http://localhost:3001", "do-connecting-ip": told.caller },
    data: { query: "mutation($t: String!, $s: String!) { paySquareOrder(token: $t, sourceId: $s) { status } }", variables: { t: told.placed[0].token, s: "cnon:ok" } },
  });
  expect(await paid.text()).toContain('"new"');
  await another(page).click();
  await expect(page.getByTestId("payment-checking")).toHaveText("We are checking your payment. Do not pay again.");
  await expect(page.getByTestId("pay-button")).toHaveCount(0);
  await expect(another(page)).toHaveCount(0);
  readable = true;
  await expect(page.getByTestId("order-status")).toHaveAttribute("data-payment", "paid", { timeout: 30_000 });
});

test("on the order's page, no giving up while a payment is going through, and no paying while the order is being given up", async ({ page }) => {
  await phone(page);
  await billOf(page, shop, [81]);
  await refused(page);
  await toItsPage(page);
  await stripeSays(page, { hold: true });
  await page.getByTestId("pay-button").click();
  await expect(another(page)).toBeDisabled();
  await page.evaluate(() => (window as unknown as { stubStripe: { release: () => void } }).stubStripe.release());
  await expect(another(page)).toBeEnabled();
  let answerNow = () => {};
  const waits = new Promise<void>((done) => (answerNow = done));
  await page.route(`${cloud}/graphql**`, async (route) => {
    if ((route.request().postData() ?? "").includes("giveUpPayment(")) await waits;
    await route.fallback();
  });
  await another(page).click();
  await expect(another(page)).toBeDisabled();
  await expect(page.locator("[inert] [data-testid=pay-button]")).toHaveCount(1);
  answerNow();
  await atTheWays(page, "£3.90");
});

test("the bill held for its reason, with other dishes left: put down and then emptied from the menu, no empty bar stays", async ({ page, request }) => {
  await owner(request, pro.token, LEFT, { id: await itemId(request, pro, 2), n: 1 });
  await phone(page);
  await billOf(page, pro, [2]);
  await refused(page);
  await againAfterClosing(page, [81, 2]);
  await toPay(page, { payWith: "at_shop", name: "Left Lee", phone: anyPhone() });
  await page.getByTestId("send-order").click();
  await expect(holds(page)).toHaveText(HOLDS);
  // Back, step by step, until the bill is down.
  await expect(async () => {
    if ((await page.getByTestId("bill").getAttribute("data-bill-state")) === "open") await page.goBack();
    await expect(page.getByTestId("bill")).toHaveAttribute("data-bill-state", "peek", { timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
  await page.getByRole("button", { name: /^Remove one: 81/ }).first().click();
  await expect(page.getByTestId("bill")).toHaveAttribute("data-bill-state", "away");
  await expect(page.getByTestId("basket-bar")).toHaveCount(0);
});

for (const [width, height] of [[390, 844], [320, 568]] as const) {
  for (const language of ["en", "zh"] as const) {
    test(`the order's page with the link, at ${width}px in ${language}: under a form, and in place of 'Start a new order'`, async ({ page }) => {
      const told = await phone(page);
      await billOf(page, shop, [81]);
      await refused(page);
      await toItsPage(page);
      await page.setViewportSize({ width, height });
      if (language === "zh") await page.getByRole("button", { name: "中文", exact: true }).first().click();
      const words = language === "en" ? "Pay another way" : "改用其他付款方式";
      const look = async (name: string) => {
        await expect(another(page)).toHaveText(words);
        await another(page).scrollIntoViewIfNeeded();
        expect((await another(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        await page.waitForTimeout(600);
        await page.screenshot({ path: test.info().outputPath(`${name}-${width}-${language}.png`) });
      };
      await expect(page.getByTestId("pay-button")).toBeEnabled();
      await look("page-form");
      await pausedByStripe(page, told);
      await page.reload();
      await expect(page.getByTestId("payment-no_card")).toContainText(language === "en" ? "Not paid? Pay another way." : "如未付款，請改用其他付款方式");
      await expect(page.getByTestId("new-order")).toHaveCount(0);
      await look("page-no-card");
      await another(page).click();
      await expect(step(page)).toHaveAttribute("data-step", "check");
      await expect(page.getByTestId("pay-at_shop")).toBeVisible();
    });
  }
}
