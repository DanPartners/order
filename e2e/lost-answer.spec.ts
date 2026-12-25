import { expect, test, type APIRequestContext, type Page, type WebSocketRoute } from "@playwright/test";
import { orderLabel } from "../src/lib/format";
import { toPay } from "./checkout";
import { cardAsked, cardPaid, cloud, cloudShopOn, cloudShopSkip, fakeStripe, itemId, loseAnswers, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";

/**
 * An order whose answer is lost, against a real Dan cloud (DAN-211, text 76):
 * the page says it may have arrived, and asks the shop by itself. `loseAnswers`
 * takes the answer away once the shop has the order; `weakLine` can lose the
 * question too, or the whole line.
 */
test.skip(!cloudShopOn, cloudShopSkip);

const SENT = "We could not hear back from the shop. Your order may have arrived. Press the button again to check: the same order is never sent twice.";
const PHONE = "0161 496 0000";
const SHOP = "mutation($p: ShopPatch!) { updateShop(patch: $p) { __typename } }";
const SAVE = "mutation($s: OrderingSettingsInput!, $b: BankDetailsInput) { updateOrderingSettings(settings: $s, bank: $b) { __typename } }";
const BANK = { accountName: "Mei Chan Kitchen", sortCode: "123456", accountNumber: "12345678", referencePrefix: "MC" };
const settings = (service: "collection") => {
  const all = { inPerson: true, card: true, bankTransfer: true };
  return { ...serving(service), bankTransfer: true, payments: { table: all, collection: all, delivery: { inPerson: false, card: true, bankTransfer: true } } };
};

let shop: CloudShop;
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "lost");
  await owner(request, shop.token, SAVE, { s: settings("collection"), b: BANK });
  await owner(request, shop.token, SHOP, { p: { phone: PHONE } });
  await request.dispose();
});

const call = <T>(request: APIRequestContext, query: string, variables: Record<string, unknown> = {}) => owner<T>(request, shop.token, query, variables);
type Order = { number: number; customerName: string; notes: string };
const orders = async (request: APIRequestContext) => (await call<{ orders: Order[] }>(request, "{ orders { number customerName notes } }")).orders;
const named = async (request: APIRequestContext, name: string) => (await orders(request)).filter((order) => order.customerName === name);
const someone = (who: string) => ({ name: `${who} ${Date.now()}`, phone: `07700 9${String(Date.now()).slice(-5)}` });
const kept = (page: Page) => page.evaluate((key) => localStorage.getItem(key), `dan.send:${shop.address}`);

/**
 * A phone of its own (the cloud counts orders by address) on a line that can
 * go weak. `questions`: what happens to the page's question about an order
 * with no answer: it arrives, it is lost, or only the one a press asks
 * arrives. `down`: nothing else it asks arrives either, and nothing the shop
 * says on the live channel; an order placed still reaches the shop.
 */
async function weakLine(page: Page, { width = 390, height = 844 } = {}) {
  const caller = `10.115.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  const sockets: WebSocketRoute[] = [];
  const line = { caller, questions: "arrive" as "arrive" | "lost" | "for a press", down: false, asked: [] as string[] };
  await page.route(`${cloud}/graphql**`, async (route) => {
    const data = route.request().postData() ?? "";
    if (data.includes("sentOrder(")) {
      line.asked.push((JSON.parse(data) as { variables: { sendKey: string } }).variables.sendKey);
      // The button turns while a press asks: the page asks by itself only while nothing is being sent.
      const pressed = async () => (await page.getByTestId("send-order").getAttribute("data-state", { timeout: 1000 }).catch(() => null)) === "busy";
      if (line.questions === "lost" || (line.questions === "for a press" && !(await pressed()))) return route.abort("connectionreset");
    } else if (line.down && !data.includes("placeOrder")) return route.abort("connectionreset");
    await route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } });
  });
  await page.routeWebSocket(/\/graphql\/ws/, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => {
      if (!line.down) socket.send(message);
    });
    sockets.push(socket);
  });
  await standInStripe(page);
  await page.setViewportSize({ width, height });
  return Object.assign(line, {
    /** The line is back after a while: the live channel is made again. */
    async back() {
      line.down = false;
      for (const socket of sockets.splice(0)) await socket.close({ code: 1006 });
    },
  });
}

async function menu(page: Page, path = `/${shop.address}`) {
  await page.goto(path);
  await expect(page.getByTestId("dish-81")).toBeVisible();
}

/** Egg fried rice on the bill, through to the button that sends it, which is pressed: the answer is to be lost. */
async function send(page: Page, { payWith = "at_shop", name = "", phone = "" }: { payWith?: "card" | "at_shop" | "bank_transfer"; name?: string; phone?: string } = {}) {
  await page.getByRole("button", { name: /^Add: 81 / }).click();
  await page.getByTestId("basket-bar").click();
  await toPay(page, { payWith, name, phone });
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("checkout-refused")).toHaveText(SENT);
}

/** Back to the step with the note, which is written, and on to the way to pay again. */
async function addNote(page: Page, words: string, payWith: "card" | "at_shop" | "bank_transfer" = "at_shop") {
  await page.getByTestId("checkout-back").click();
  await page.getByTestId("add-note").click();
  await page.locator("#notes").fill(words);
  await page.getByTestId(`pay-${payWith}`).click();
}

/** The order's page is up, for the order with this number, and nothing of it is left on the bill. */
async function opened(page: Page, number: number) {
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("order-number")).toHaveText(orderLabel(number));
  expect(await kept(page)).toBeNull();
  await menu(page);
  await expect(page.getByTestId("basket-bar")).toHaveCount(0);
}

test("an order to pay at the counter whose answer was lost opens by itself once the line is back (DAN-211, text 76)", async ({ page, request }) => {
  const line = await weakLine(page);
  await menu(page);
  const sent = await loseAnswers(page, line.caller);
  const who = someone("Alone");
  line.questions = "lost";
  await send(page, who);
  await expect(page.getByTestId("send-order")).toBeEnabled();
  // Asked about by itself, and unheard: the sentence stays.
  await expect.poll(() => line.asked.length, { timeout: 10_000 }).toBeGreaterThan(0);
  await expect(page.getByTestId("checkout-refused")).toHaveText(SENT);
  await expect(page.getByTestId("order-status")).toHaveCount(0);
  line.questions = "arrive";
  const placed = await named(request, who.name);
  expect(placed).toHaveLength(1);
  await opened(page, placed[0].number);
  expect(await named(request, who.name)).toHaveLength(1);
  expect(sent).toHaveLength(1);
  expect(line.asked.every((key) => key === sent[0].sendKey)).toBe(true);
});

test("a bank transfer whose answer was lost counts as with the shop: its page opens by itself (DAN-211, text 76)", async ({ page }) => {
  const line = await weakLine(page);
  await menu(page);
  const sent = await loseAnswers(page, line.caller);
  await send(page, { payWith: "bank_transfer" });
  await expect(page.getByTestId("order-status")).toHaveAttribute("data-status", "awaiting_payment", { timeout: 15_000 });
  expect(sent).toHaveLength(1);
});

/** The card payments made on the shop's own Stripe account. */
const payments = async (request: APIRequestContext) =>
  ((await (await request.get(`${fakeStripe}/__state`)).json()) as { intents: { account: string }[] }).intents.filter((intent) => intent.account === shop.account).length;

test("a card order whose answer was lost says nothing of the shop having it, and the same one is paid on the next press (DAN-211, text 76)", async ({ page, request }) => {
  const line = await weakLine(page);
  await menu(page);
  const sent = await loseAnswers(page, line.caller);
  const before = await payments(request);
  await send(page, { payWith: "card" });
  // Asked about by itself: the shop holds it for its payment, which is not the shop having it.
  await expect.poll(() => line.asked.length, { timeout: 10_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1000);
  await expect(page.getByTestId("first-order")).toHaveCount(0);
  await expect(page.getByTestId("checkout-refused")).toHaveText(SENT);
  await page.getByTestId("send-order").click();
  await cardAsked(page);
  await cardPaid(request, shop);
  await expect(page.getByTestId("bill-stamp")).toHaveAttribute("data-kind", "paid", { timeout: 15_000 });
  await expect(page.getByTestId("order-status")).toHaveAttribute("data-status", "new", { timeout: 15_000 });
  expect(await payments(request)).toBe(before + 1);
  expect(sent).toHaveLength(2);
  expect(sent[1].sendKey).toBe(sent[0].sendKey);
});

test("a card order whose answer was lost, then changed, is followed by the changed one with no question (DAN-211, text 76)", async ({ page, request }) => {
  const line = await weakLine(page);
  await menu(page);
  const sent = await loseAnswers(page, line.caller);
  const note = `Card note ${Date.now()}`;
  await send(page, { payWith: "card" });
  await addNote(page, note, "card");
  await page.getByTestId("send-order").click();
  await cardAsked(page);
  await cardPaid(request, shop);
  await expect(page.getByTestId("bill-stamp")).toHaveAttribute("data-kind", "paid", { timeout: 15_000 });
  await expect(page.getByTestId("order-status")).toHaveAttribute("data-status", "new", { timeout: 15_000 });
  expect((await orders(request)).filter((order) => order.notes === note)).toHaveLength(1);
  expect(sent).toHaveLength(2);
  expect(sent[1].sendKey).not.toBe(sent[0].sendKey);
});

test("loaded again, the page asks about the order by itself and opens it (DAN-211, text 76)", async ({ page, request }) => {
  const line = await weakLine(page);
  await menu(page);
  await loseAnswers(page, line.caller);
  const who = someone("Reload");
  line.questions = "lost";
  await send(page, who);
  line.questions = "arrive";
  await page.reload();
  const placed = await named(request, who.name);
  expect(placed).toHaveLength(1);
  await opened(page, placed[0].number);
});

test("an order one of whose dishes has sold out since opens after a reload, and nothing is said to be taken off (DAN-211, text 76)", async ({ page, request }) => {
  const line = await weakLine(page);
  await menu(page);
  await loseAnswers(page, line.caller);
  const who = someone("Last one");
  const id = await itemId(request, shop, 81);
  const soldOut = "mutation($id: ID!, $c: ItemPatch!) { updateItem(id: $id, patch: $c) { id } }";
  await page.getByRole("button", { name: /^Add: 1 / }).click();
  line.questions = "lost";
  await send(page, who);
  try {
    await call(request, soldOut, { id, c: { soldOut: true } });
    line.questions = "arrive";
    await page.reload();
    await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("taken-off")).toHaveCount(0);
    expect(await named(request, who.name)).toHaveLength(1);
  } finally {
    await call(request, soldOut, { id, c: { soldOut: false } });
  }
});
