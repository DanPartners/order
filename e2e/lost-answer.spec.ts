import { expect, test, type APIRequestContext, type Page, type WebSocketRoute } from "@playwright/test";
import { orderLabel } from "../src/lib/format";
import { toCheck, toPay } from "./checkout";
import { cardAsked, cardPaid, cloud, cloudCommand, cloudShopOn, cloudShopSkip, fakeStripe, itemId, loseAnswers, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";

/**
 * An order whose answer is lost, against a real Dan cloud (DAN-211, text 76):
 * the page says it may have arrived, asks the shop by itself, and never sends
 * a second one for one that has changed without the customer saying so. At a
 * table, a note that did not go is said on the order's page. `loseAnswers`
 * takes the answer away once the shop has the order; `weakLine` can lose the
 * question too, or the whole line.
 */
test.skip(!cloudShopOn, cloudShopSkip);

const SENT = "We could not hear back from the shop. Your order may have arrived. Press the button again to check: the same order is never sent twice.";
const HAS = "The shop already has your first order. To change it, call the shop.";
const PHONE = "0161 496 0000";
const SHOP = "mutation($p: ShopPatch!) { updateShop(patch: $p) { __typename } }";
const SAVE = "mutation($s: OrderingSettingsInput!, $b: BankDetailsInput) { updateOrderingSettings(settings: $s, bank: $b) { __typename } }";
const BANK = { accountName: "Mei Chan Kitchen", sortCode: "123456", accountNumber: "12345678", referencePrefix: "MC" };
const settings = (service: "collection" | "table") => {
  const all = { inPerson: true, card: true, bankTransfer: true };
  return { ...serving(service), bankTransfer: true, payments: { table: all, collection: all, delivery: { inPerson: false, card: true, bankTransfer: true } } };
};

let shop: CloudShop;
let madeAt = 0;
// The cloud closes a shop that has had no dashboard open for five minutes, and this file runs for longer: a case that
// starts when the shop is three minutes old gets a new one.
test.beforeEach(async ({ playwright }) => {
  if (Date.now() - madeAt < 3 * 60_000) return;
  const request = await playwright.request.newContext();
  const started = Date.now();
  shop = await makeCloudShop(request, "lost");
  await owner(request, shop.token, SAVE, { s: settings("collection"), b: BANK });
  await owner(request, shop.token, SHOP, { p: { phone: PHONE } });
  madeAt = started;
  await request.dispose();
});

const call = <T>(request: APIRequestContext, query: string, variables: Record<string, unknown> = {}) => owner<T>(request, shop.token, query, variables);
type Order = { id: string; number: number; customerName: string; notes: string; table: string | null };
const orders = async (request: APIRequestContext) => (await call<{ orders: Order[] }>(request, "{ orders { id number customerName notes table } }")).orders;
const cancel = (request: APIRequestContext, id: string) => call(request, "mutation($id: ID!) { cancelOrder(id: $id) { id } }", { id });
const soldOut = async (request: APIRequestContext, number: number, is: boolean) =>
  call(request, "mutation($id: ID!, $c: ItemPatch!) { updateItem(id: $id, patch: $c) { id } }", { id: await itemId(request, shop, number), c: { soldOut: is } });
const named = async (request: APIRequestContext, name: string) => (await orders(request)).filter((order) => order.customerName === name);
const someone = (who: string) => ({ name: `${who} ${Date.now()}`, phone: `07700 9${String(Date.now()).slice(-5)}` });
const kept = (page: Page) => page.evaluate((key) => localStorage.getItem(key), `dan.send:${shop.address}`);
const speak = (page: Page, language: "en" | "zh") => page.getByRole("button", { name: language === "en" ? "EN" : "中文", exact: true }).first().click();

/**
 * A phone of its own (the cloud counts orders by address) on a line that can
 * go weak. `questions`: what happens to the page's question about an order
 * with no answer: it arrives, it is lost, or only the one a press asks
 * arrives. `unpressed`: what happens to an order the page sends by itself (a
 * table's cart, DAN-257). `from`: the address the next order or question about
 * one goes from. `down`: nothing else it asks arrives either, and nothing the shop
 * says on the live channel; an order placed still reaches the shop.
 */
async function weakLine(page: Page, { width = 390, height = 844 } = {}) {
  const caller = `10.115.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  const sockets: WebSocketRoute[] = [];
  const line = { caller, questions: "arrive" as "arrive" | "lost" | "for a press", unpressed: "arrive" as "arrive" | "lost", from: null as string | null, down: false, asked: [] as string[] };
  await page.route(`${cloud}/graphql**`, async (route) => {
    const data = route.request().postData() ?? "";
    // The button turns while a press sends: the page asks or sends by itself only while nothing is being sent.
    const pressed = async () => (await page.getByTestId("send-order").getAttribute("data-state", { timeout: 1000 }).catch(() => null)) === "busy";
    let from = caller;
    if (data.includes("sentOrder(")) {
      line.asked.push((JSON.parse(data) as { variables: { sendKey: string } }).variables.sendKey);
      if (line.questions === "lost" || (line.questions === "for a press" && !(await pressed()))) return route.abort("connectionreset");
      from = line.from ?? caller;
      line.from = null;
    } else if (line.down && !data.includes("placeOrder")) return route.abort("connectionreset");
    else if (data.includes("placeOrder")) {
      if (line.unpressed === "lost" && !(await pressed())) return route.abort("connectionreset");
      from = line.from ?? caller;
      line.from = null;
    }
    await route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": from } });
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
  // Held until the sentence has been read: the page opens the order as soon as it is answered.
  line.questions = "lost";
  await send(page, { payWith: "bank_transfer" });
  line.questions = "arrive";
  await expect(page.getByTestId("order-status")).toHaveAttribute("data-status", "awaiting_payment", { timeout: 15_000 });
  expect(sent).toHaveLength(1);
});

test("changed and pressed again, the customer is asked, and sees the first order (DAN-211, text 76)", async ({ page, request }) => {
  const line = await weakLine(page);
  await menu(page);
  const sent = await loseAnswers(page, line.caller);
  const who = someone("Sees");
  line.questions = "lost";
  await send(page, who);
  await addNote(page, "No onions");
  line.questions = "for a press";
  await page.getByTestId("send-order").click();
  const asks = page.getByTestId("first-order");
  await expect(asks).toContainText(HAS);
  await expect(page.getByTestId("send-order")).toHaveCount(0);
  await expect(page.getByTestId("checkout-refused")).toHaveCount(0);
  expect(await named(request, who.name)).toHaveLength(1);
  expect(sent).toHaveLength(1);
  await page.getByTestId("see-first-order").click();
  const placed = await named(request, who.name);
  await opened(page, placed[0].number);
  expect(await named(request, who.name)).toEqual([expect.objectContaining({ notes: "" })]);
  expect(sent).toHaveLength(1);
});

test("changed before the line is back, the question comes by itself, and the changed order goes too only when asked (DAN-211, text 76)", async ({ page, request }) => {
  const line = await weakLine(page);
  await menu(page);
  await loseAnswers(page, line.caller);
  const who = someone("Too");
  line.questions = "lost";
  await send(page, who);
  await addNote(page, "No onions");
  line.questions = "arrive";
  // No press: asked about by itself, and the page stays.
  await expect(page.getByTestId("first-order")).toContainText(HAS, { timeout: 15_000 });
  await expect(page.getByTestId("send-order")).toHaveCount(0);
  await expect(page.getByTestId("checkout-refused")).toHaveCount(0);
  expect(await named(request, who.name)).toHaveLength(1);
  await page.getByTestId("send-too").click();
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
  const placed = await named(request, who.name);
  expect(placed.map((order) => order.notes).sort()).toEqual(["", "No onions"]);
  await opened(page, placed.find((order) => order.notes === "No onions")!.number);
  expect(await named(request, who.name)).toHaveLength(2);
});

test("a send that never arrived is followed by the changed order, with no question (DAN-211, text 76)", async ({ page, request }) => {
  const line = await weakLine(page);
  await menu(page);
  const sent: string[] = [];
  await page.route(`${cloud}/graphql**`, async (route) => {
    const data = route.request().postData() ?? "";
    if (!data.includes("placeOrder")) return route.fallback();
    sent.push((JSON.parse(data) as { variables: { input: { sendKey: string } } }).variables.input.sendKey);
    // The first is stopped before the cloud.
    return sent.length === 1 ? route.abort("connectionreset") : route.fallback();
  });
  const who = someone("Never");
  line.questions = "lost";
  await send(page, who);
  expect(await named(request, who.name)).toHaveLength(0);
  await addNote(page, "No onions");
  line.questions = "arrive";
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
  expect(await named(request, who.name)).toEqual([expect.objectContaining({ notes: "No onions" })]);
  expect(sent).toHaveLength(2);
  expect(sent[1]).not.toBe(sent[0]);
});

/** The card payments made on the shop's own Stripe account. */
const payments = async (request: APIRequestContext) =>
  ((await (await request.get(`${fakeStripe}/__state`)).json()) as { intents: { account: string }[] }).intents.filter((intent) => intent.account === shop.account).length;

test("a card order whose answer was lost says nothing of the shop having it, and the same one is paid on the next press (DAN-211, text 76)", async ({ page, request }) => {
  const line = await weakLine(page);
  await menu(page);
  const sent = await loseAnswers(page, line.caller);
  const before = await payments(request);
  const answered = page.waitForResponse((response) => (response.request().postData() ?? "").includes("sentOrder("), { timeout: 15_000 });
  await send(page, { payWith: "card" });
  // Asked about by itself: the shop holds it for its payment, which is not the shop having it.
  await (await answered).finished();
  await page.waitForTimeout(300);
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

test("a bank transfer whose answer was lost counts as with the shop: changed, it is asked about (DAN-211, text 76)", async ({ page }) => {
  const line = await weakLine(page);
  await menu(page);
  const sent = await loseAnswers(page, line.caller);
  line.questions = "lost";
  await send(page, { payWith: "bank_transfer" });
  await addNote(page, "No onions", "bank_transfer");
  line.questions = "for a press";
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("first-order")).toContainText(HAS);
  expect(sent).toHaveLength(1);
  await page.getByTestId("see-first-order").click();
  await expect(page.getByTestId("order-status")).toHaveAttribute("data-status", "awaiting_payment", { timeout: 15_000 });
  expect(sent).toHaveLength(1);
});

test("while the question gets no answer nothing is sent, and the sentence stays (DAN-211, text 76)", async ({ page, request }) => {
  const line = await weakLine(page);
  await menu(page);
  const sent = await loseAnswers(page, line.caller);
  const who = someone("Unheard");
  line.questions = "lost";
  await send(page, who);
  await addNote(page, "No onions");
  const asked = line.asked.length;
  await page.getByTestId("send-order").click();
  await expect.poll(() => line.asked.length).toBeGreaterThan(asked);
  await expect(page.getByTestId("checkout-refused")).toHaveText(SENT);
  await expect(page.getByTestId("send-order")).toBeEnabled();
  await expect(page.getByTestId("first-order")).toHaveCount(0);
  expect(sent).toHaveLength(1);
  expect(await named(request, who.name)).toHaveLength(1);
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

test("loaded again and given another dish, the page asks the customer about the order it finds (DAN-211, text 76)", async ({ page, request }) => {
  const line = await weakLine(page);
  await menu(page);
  await loseAnswers(page, line.caller);
  const who = someone("Another");
  line.questions = "lost";
  await send(page, who);
  await page.reload();
  // The address still names the bill's step, so it is up again: down, to take another dish from the menu.
  await page.getByTestId("bill-close").click();
  await page.getByRole("button", { name: /^Add: 1 / }).click();
  await page.getByTestId("basket-bar").click();
  line.questions = "arrive";
  await expect(page.getByTestId("first-order")).toContainText(HAS, { timeout: 15_000 });
  expect(await named(request, who.name)).toHaveLength(1);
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

// The lost order itself can be what sells the dish out. The page loaded again takes it off (DAN-261), which is not the customer's change.
for (const [which, another] of [["with another dish", true], ["alone", false]] as const) {
  test(`the last portion of a dish ${which}, its answer lost, opens the order after a reload with no question (DAN-211, text 76)`, async ({ page, request }) => {
    test.setTimeout(150_000);
    const line = await weakLine(page);
    const id = await itemId(request, shop, 81);
    const left = "mutation($id: ID!, $r: Int) { setItemRemaining(id: $id, remaining: $r) { id } }";
    try {
      // Portions are Dan Pro's, which a running cloud takes up to a minute to know.
      cloudCommand(["shop", "plan", shop.address, "pro"]);
      await expect(async () => void (await call(request, left, { id, r: 1 }))).toPass({ timeout: 90_000, intervals: [3_000] });
      await menu(page);
      await loseAnswers(page, line.caller);
      const who = someone("Last portion");
      if (another) await page.getByRole("button", { name: /^Add: 1 / }).click();
      line.questions = "lost";
      await send(page, who);
      line.questions = "arrive";
      await page.reload();
      const placed = await named(request, who.name);
      expect(placed).toHaveLength(1);
      await opened(page, placed[0].number);
      // It was the last one: the menu this page read on that load had it sold out.
      await expect(page.getByTestId("dish-81")).toContainText("Sold out");
      expect(await named(request, who.name)).toHaveLength(1);
    } finally {
      await call(request, left, { id, r: null });
      // The next case has a shop of its own, not on Pro.
      madeAt = 0;
    }
  });
}

test("a shop with no phone number is not to be called about the first order (DAN-211, text 76)", async ({ page, request }) => {
  await call(request, SHOP, { p: { phone: "" } });
  try {
    const line = await weakLine(page);
    await menu(page);
    await loseAnswers(page, line.caller);
    line.questions = "lost";
    await send(page, someone("Ask"));
    await addNote(page, "No onions");
    line.questions = "arrive";
    const asks = page.getByTestId("first-order");
    await expect(asks).toContainText("The shop already has your first order. To change it, ask at the shop.", { timeout: 15_000 });
    await page.getByTestId("bill-close").click();
    await speak(page, "zh");
    await page.getByTestId("basket-bar").click();
    await expect(asks).toContainText("店舖已收到你剛才的訂單。如要更改，請到店舖查詢。");
  } finally {
    await call(request, SHOP, { p: { phone: PHONE } });
  }
});

/** An address the cloud takes no more requests from for a minute: its own limit, met for real (DAN-260). */
async function spent(request: APIRequestContext) {
  const address = `10.116.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  for (let round = 0; round < 40; round += 1) {
    const answers = await Promise.all(Array.from({ length: 50 }, () => request.post(`${cloud}/graphql?shop=${shop.address}`, { headers: { origin: "http://localhost:3001", "do-connecting-ip": address }, data: { query: "{ __typename }" } })));
    if (answers.some((answer) => answer.status() === 429)) return address;
  }
  throw new Error("The cloud's limit was not met.");
}

/** The bill after a reload or a change, taken to where the note is written, with what is to be confirmed ticked again. */
async function toNote(page: Page) {
  await expect(page.getByTestId("checkout-step")).toBeVisible();
  if ((await page.getByTestId("checkout-step").getAttribute("data-step")) === "pay") await page.getByTestId("checkout-back").click();
  await toCheck(page);
  if (await page.getByTestId("add-note").count()) await page.getByTestId("add-note").click();
  await expect(page.locator("#notes")).toBeVisible();
}

test("a note typed after a reload is not dropped with the first order: the customer is asked, and told on its page (DAN-211, text 76)", async ({ page, request }) => {
  const line = await weakLine(page);
  await menu(page);
  const sent = await loseAnswers(page, line.caller);
  const who = someone("Peanut");
  line.questions = "lost";
  await send(page, who);
  await page.reload();
  await toNote(page);
  await page.locator("#notes").fill("No peanuts");
  await toPay(page, { payWith: "at_shop", ...who });
  const asked = line.asked.length;
  await page.getByTestId("send-order").click();
  await expect.poll(() => line.asked.length).toBeGreaterThan(asked);
  await expect(page.getByTestId("checkout-refused")).toHaveText(SENT);
  line.questions = "arrive";
  await expect(page.getByTestId("first-order")).toContainText(HAS, { timeout: 15_000 });
  await expect(page.getByTestId("order-status")).toHaveCount(0);
  expect(await named(request, who.name)).toHaveLength(1);
  expect(sent).toHaveLength(1);
  // The note is still on the bill.
  await page.getByTestId("checkout-back").click();
  await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "check");
  await expect(page.locator("#notes")).toHaveValue("No peanuts");
  await page.getByTestId("see-first-order").click();
  await expect(page.getByTestId("missed-note")).toContainText("Your order had already gone, without your note. Tell the staff: No peanuts.", { timeout: 15_000 });
  expect(await named(request, who.name)).toEqual([expect.objectContaining({ notes: "" })]);
});

test("a first order that is over does not hold back the changed one (DAN-211, text 76)", async ({ page, request }) => {
  const line = await weakLine(page);
  await menu(page);
  const sent = await loseAnswers(page, line.caller);
  const who = someone("Over");
  line.questions = "lost";
  await send(page, who);
  await cancel(request, (await named(request, who.name))[0].id);
  await addNote(page, "No onions");
  line.questions = "for a press";
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("first-order")).toHaveCount(0);
  expect((await named(request, who.name)).map((order) => order.notes).sort()).toEqual(["", "No onions"]);
  expect(sent).toHaveLength(2);
});

test("'Send this one too' with the card not filled in leaves the first order to be seen (DAN-211, text 76)", async ({ page, request }) => {
  const line = await weakLine(page);
  await menu(page);
  const sent = await loseAnswers(page, line.caller);
  const who = someone("Empty card");
  line.questions = "lost";
  await send(page, who);
  await page.getByTestId("checkout-back").click();
  await page.getByTestId("pay-card").click();
  await expect(page.getByTestId("stub-card-form")).toBeVisible();
  await page.evaluate(() => void ((window as unknown as { stubStripe: { checks: boolean } }).stubStripe.checks = true));
  line.questions = "arrive";
  await expect(page.getByTestId("first-order")).toContainText(HAS, { timeout: 15_000 });
  await page.getByTestId("send-too").click();
  await expect(page.getByTestId("pay-fill-in")).toBeVisible();
  await expect(page.getByTestId("first-order")).toContainText(HAS);
  expect(sent).toHaveLength(1);
  await page.getByTestId("see-first-order").click();
  await opened(page, (await named(request, who.name))[0].number);
  expect(await named(request, who.name)).toHaveLength(1);
});

test("a wallet pressed after 'Send this one too' stopped short is asked about the first order again, and sends nothing (DAN-211, text 76)", async ({ page, request }) => {
  const line = await weakLine(page);
  await page.addInitScript(() => void ((window as unknown as { stubWallet: boolean }).stubWallet = true));
  await menu(page);
  const sent = await loseAnswers(page, line.caller);
  const who = someone("Wallet after");
  line.questions = "lost";
  await send(page, who);
  await page.getByTestId("checkout-back").click();
  await page.getByTestId("pay-card").click();
  await expect(page.getByTestId("stub-card-form")).toBeVisible();
  await page.evaluate(() => void ((window as unknown as { stubStripe: { checks: boolean } }).stubStripe.checks = true));
  line.questions = "arrive";
  await expect(page.getByTestId("first-order")).toContainText(HAS, { timeout: 15_000 });
  await page.getByTestId("send-too").click();
  await expect(page.getByTestId("pay-fill-in")).toBeVisible();
  await page.getByTestId("wallet-buttons").getByRole("button").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { stubStripe: { wallet: string[] } }).stubStripe.wallet)).toEqual(["opened", "failed"]);
  await expect(page.getByTestId("first-order")).toContainText(HAS);
  expect(sent).toHaveLength(1);
  expect(await named(request, who.name)).toHaveLength(1);
});

test("'Send this one too' refused by the shop leaves the first order to be seen, after a reload too (DAN-211, text 76)", async ({ page, request }) => {
  const line = await weakLine(page);
  await menu(page);
  const sent = await loseAnswers(page, line.caller);
  const who = someone("Refused");
  await page.getByRole("button", { name: /^Add: 1 / }).click();
  line.questions = "lost";
  await send(page, who);
  await addNote(page, "No onions");
  line.questions = "arrive";
  await expect(page.getByTestId("first-order")).toContainText(HAS, { timeout: 15_000 });
  try {
    await soldOut(request, 81, true);
    await page.getByTestId("send-too").click();
    // Refused as sold out: the dish comes off the bill, and the line that says so is the refusal (DAN-261).
    await expect(page.getByTestId("taken-off")).toContainText("81 Egg fried rice");
    await expect(page.getByTestId("first-order")).toContainText(HAS);
    expect(sent).toHaveLength(2);
    // The bill is now without that dish, and a page loaded again does not know it took it off: it asks, and the first order is there to see.
    await page.reload();
    await expect(page.getByTestId("first-order")).toContainText(HAS, { timeout: 15_000 });
    await page.getByTestId("see-first-order").click();
    await opened(page, (await named(request, who.name))[0].number);
    expect(await named(request, who.name)).toHaveLength(1);
  } finally {
    await soldOut(request, 81, false);
  }
});

test("the bill emptied while the question is up, the first order opens (DAN-211, text 76)", async ({ page, request }) => {
  const line = await weakLine(page);
  await menu(page);
  await loseAnswers(page, line.caller);
  const who = someone("Emptied");
  line.questions = "lost";
  await send(page, who);
  await addNote(page, "No onions");
  line.questions = "arrive";
  await expect(page.getByTestId("first-order")).toContainText(HAS, { timeout: 15_000 });
  await page.getByTestId("checkout-back").click();
  await page.getByTestId("checkout-back").click();
  await page.getByRole("button", { name: "Remove one: 81", exact: true }).click();
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("order-number")).toHaveText(orderLabel((await named(request, who.name))[0].number));
});

test("an empty bill does not say to press a button it has not got (DAN-211, text 76)", async ({ page }) => {
  const line = await weakLine(page);
  await menu(page);
  await loseAnswers(page, line.caller);
  line.questions = "lost";
  await send(page, someone("Bare"));
  await page.getByTestId("checkout-back").click();
  await page.getByTestId("checkout-back").click();
  await page.getByRole("button", { name: "Remove one: 81", exact: true }).click();
  await expect(page.getByTestId("bill-empty")).toBeVisible();
  await expect(page.getByTestId("bill-empty")).not.toContainText("Press the button");
});

test("the question is part of the bill that scrolls, not of its foot, and comes into view (DAN-211, text 76)", async ({ page }) => {
  const line = await weakLine(page, { width: 320, height: 568 });
  await menu(page);
  await loseAnswers(page, line.caller);
  line.questions = "lost";
  await send(page, someone("Scrolls"));
  await toNote(page);
  await page.locator("#notes").fill("No onions");
  await page.locator("#notes").focus();
  line.questions = "arrive";
  const asks = page.getByTestId("first-order");
  await expect(asks).toBeAttached({ timeout: 15_000 });
  // It does not take the field being typed in out from under the customer.
  await expect(page.locator("#notes")).toBeInViewport({ ratio: 1 });
  expect(await asks.evaluate((element) => element.closest(".overflow-y-auto") !== null)).toBe(true);
  await page.locator("#notes").blur();
  await expect(asks).toBeInViewport({ ratio: 1 });
});

test("the page asks about the order again where the cloud says there are too many requests (DAN-211, text 76)", async ({ page, request }) => {
  const line = await weakLine(page);
  await menu(page);
  await loseAnswers(page, line.caller);
  line.questions = "lost";
  await send(page, someone("Limit"));
  line.from = await spent(request);
  line.questions = "arrive";
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 25_000 });
});

test("what opens an order is gone from the phone 3 hours after it was sent, as soon as a page of the shop is loaded (DAN-211, text 76)", async ({ page }) => {
  const line = await weakLine(page);
  await menu(page);
  await loseAnswers(page, line.caller);
  line.questions = "lost";
  await send(page, someone("Old"));
  await page.evaluate((key) => {
    const kept = JSON.parse(localStorage.getItem(key)!) as { at: number; sent: { at?: number } };
    const ago = 4 * 60 * 60 * 1000;
    kept.at -= ago;
    if (kept.sent.at) kept.sent.at -= ago;
    localStorage.setItem(key, JSON.stringify(kept));
  }, `dan.send:${shop.address}`);
  // A page with no bill on it.
  await page.goto(`/${shop.address}/book`);
  await expect.poll(() => kept(page)).toBeNull();
});

test.describe("a dish the page itself took off", () => {
  test("does not make the page ask whether to send the rest again (DAN-211, text 76)", async ({ page, request }) => {
    test.setTimeout(240_000);
    const lunch = await makeCloudShop(request, "lostlunch");
    const ask = <T>(query: string, variables: Record<string, unknown> = {}) => owner<T>(request, lunch.token, query, variables);
    await ask(SAVE, { s: settings("collection"), b: BANK });
    cloudCommand(["shop", "plan", lunch.address, "pro"]);
    const { catalog } = await ask<{ catalog: { items: { number: number; categoryId: string }[] } }>("{ catalog { items { number categoryId } } }");
    const starters = catalog.items.find((item) => item.number === 1)!.categoryId;
    // Served today until a quarter hour that is 20 to 35 minutes off, by the UK's clock.
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date()).map((part) => [part.type, part.value]));
    const weekday = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(parts.weekday) + 1;
    const end = Math.min(24 * 60, Math.ceil((Number(parts.hour) * 60 + Number(parts.minute) + 20) / 15) * 15);
    const to = `${String(Math.floor(end / 60)).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`;
    const SAVE_MENU = "mutation($i: TimedMenuInput!) { saveTimedMenu(input: $i) { menus { id } } }";
    const starterMenu = { nameEn: "Starters", nameZh: "小食", categories: [starters] };
    let id = "";
    // A running cloud takes up to a minute to know the plan.
    await expect(async () => {
      id = (await ask<{ saveTimedMenu: { menus: { id: string }[] } }>(SAVE_MENU, { i: { ...starterMenu, hours: [{ weekday, from: "00:00", to }] } })).saveTimedMenu.menus[0].id;
    }).toPass({ timeout: 90_000, intervals: [3_000] });

    const line = await weakLine(page);
    await page.clock.install();
    await menu(page, `/${lunch.address}`);
    const sent = await loseAnswers(page, line.caller);
    await page.getByRole("button", { name: /^Add: 1 / }).click();
    line.questions = "lost";
    await send(page, someone("Lunch"));
    // The starters are not served today any more, and the page reads the menu again when it was due to.
    await ask(SAVE_MENU, { i: { id, ...starterMenu, hours: [{ weekday: (weekday % 7) + 1, from: "00:00", to: "00:15" }] } });
    await page.clock.fastForward((end - (Number(parts.hour) * 60 + Number(parts.minute)) + 2) * 60_000);
    await expect(page.getByTestId("taken-off")).toBeVisible({ timeout: 15_000 });
    line.questions = "arrive";
    await page.clock.runFor(5_000);
    await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("first-order")).toHaveCount(0);
    expect(sent).toHaveLength(1);
  });
});

/** A table of its own at the shop, serving tables: its name and its card's code. */
async function layTable(request: APIRequestContext, name: string) {
  await call(request, SAVE, { s: settings("table"), b: BANK });
  const id = `t${name.toLowerCase().replace(/\W+/g, "")}${Date.now()}`;
  const { floorPlan } = await call<{ floorPlan: { tables: { id: string; name: string }[] } }>(request, "{ floorPlan { tables { id name } } }");
  const tables = [...floorPlan.tables, { id, name }].map((table) => ({ ...table, areaId: null }));
  await call(request, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { __typename } }", { p: { areas: [], tables } });
  const { tableCodes } = await call<{ tableCodes: { tableId: string; code: string }[] }>(request, "{ tableCodes { tableId code } }");
  return { id, name, code: tableCodes.find((entry) => entry.tableId === id)!.code };
}

test.describe("at a table", () => {
  test.afterEach(async ({ request }) => {
    await call(request, SAVE, { s: settings("collection"), b: BANK });
  });

  const NOTE = "No peanuts, severe allergy";
  const MISSED = `Your order had already gone, without your note. Tell the staff: ${NOTE}.`;
  const at = async (request: APIRequestContext, table: string) => (await orders(request)).filter((order) => order.table === table);
  const sit = async (page: Page, code: string, table: string) => {
    await menu(page, `/${shop.address}/t/${code}`);
    await expect(page.getByTestId("ordering-for")).toContainText(table);
  };

  /** Sends the table's order, whose answer is lost, with the rest of the line down from the press on. */
  async function sendAndLoseLine(page: Page, line: Awaited<ReturnType<typeof weakLine>>) {
    await page.getByRole("button", { name: /^Add: 81 / }).click();
    await page.getByTestId("basket-bar").click();
    await toPay(page, { payWith: "at_shop" });
    line.down = true;
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("checkout-refused")).toHaveText(SENT);
  }

  test("a note written after the order had gone is said on its page, in red, until it is closed, and on that phone alone (DAN-211, text 76)", async ({ page, request, browser }) => {
    const table = await layTable(request, "Alcove 1");
    const line = await weakLine(page);
    await sit(page, table.code, table.name);
    const sent = await loseAnswers(page, line.caller);
    await sendAndLoseLine(page, line);
    await addNote(page, NOTE);
    line.down = false;
    await page.getByTestId("send-order").click();
    const missed = page.getByTestId("missed-note");
    await expect(missed).toContainText(MISSED, { timeout: 15_000 });
    await expect(missed.getByRole("alert")).toBeVisible();
    expect(await at(request, table.name)).toEqual([expect.objectContaining({ notes: "" })]);
    expect(sent).toHaveLength(2);
    // Still said after a reload, and in Chinese.
    await page.reload();
    await expect(missed).toContainText(MISSED);
    await speak(page, "zh");
    await expect(missed).toContainText(`你的訂單早前已送出，但沒有附上這個備註，請直接告訴員工：${NOTE}。`);
    // A second phone at the table, with the order's own link, reads nothing of it.
    const second = await browser.newPage();
    await weakLine(second);
    await second.goto(page.url());
    await expect(second.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
    await expect(second.getByTestId("missed-note")).toHaveCount(0);
    await second.close();
    await page.getByTestId("missed-note-close").click();
    await expect(missed).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("order-status")).toBeVisible();
    await expect(missed).toHaveCount(0);
    await call(request, "mutation($t: String!) { closeTable(tableId: $t) }", { t: table.id });
  });

  test("the note is said too where the page finds the order by itself (DAN-211, text 76)", async ({ page, request }) => {
    const table = await layTable(request, "Alcove 2");
    const line = await weakLine(page);
    await sit(page, table.code, table.name);
    const sent = await loseAnswers(page, line.caller);
    await sendAndLoseLine(page, line);
    await addNote(page, NOTE);
    await line.back();
    await expect(page.getByTestId("missed-note")).toContainText(MISSED, { timeout: 20_000 });
    expect(await at(request, table.name)).toEqual([expect.objectContaining({ notes: "" })]);
    expect(sent).toHaveLength(2);
    await call(request, "mutation($t: String!) { closeTable(tableId: $t) }", { t: table.id });
  });

  test("a guest whose note went with the order reads nothing (DAN-211, text 76)", async ({ page, request }) => {
    const table = await layTable(request, "Alcove 3");
    const line = await weakLine(page);
    await sit(page, table.code, table.name);
    await loseAnswers(page, line.caller);
    await page.getByRole("button", { name: /^Add: 81 / }).click();
    await page.getByTestId("basket-bar").click();
    await toCheck(page);
    await page.getByTestId("add-note").click();
    await page.locator("#notes").fill(NOTE);
    await page.getByTestId("pay-at_shop").click();
    await page.getByTestId("send-order").click();
    // Found by itself, as before (DAN-257).
    await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("missed-note")).toHaveCount(0);
    expect(await at(request, table.name)).toEqual([expect.objectContaining({ notes: NOTE })]);
    await call(request, "mutation($t: String!) { closeTable(tableId: $t) }", { t: table.id });
  });
  test("a table's cart is asked about again where the cloud says there are too many requests (DAN-211, text 76)", async ({ page, request }) => {
    const table = await layTable(request, "Alcove 4");
    const line = await weakLine(page);
    await sit(page, table.code, table.name);
    await loseAnswers(page, line.caller);
    await sendAndLoseLine(page, line);
    line.from = await spent(request);
    await line.back();
    // The page's own asking meets the limit once, and asks again.
    await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 25_000 });
    expect(await at(request, table.name)).toHaveLength(1);
    await call(request, "mutation($t: String!) { closeTable(tableId: $t) }", { t: table.id });
  });

  test("a press refused for too many requests does not forget the table's cart that had no answer (DAN-211, text 76)", async ({ page, request }) => {
    const table = await layTable(request, "Alcove 5");
    const line = await weakLine(page);
    await sit(page, table.code, table.name);
    await loseAnswers(page, line.caller);
    await sendAndLoseLine(page, line);
    await addNote(page, NOTE);
    line.from = await spent(request);
    line.down = false;
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("checkout-refused")).not.toHaveText(SENT);
    await line.back();
    await expect(page.getByTestId("missed-note")).toContainText(MISSED, { timeout: 25_000 });
    expect(await at(request, table.name)).toHaveLength(1);
    await call(request, "mutation($t: String!) { closeTable(tableId: $t) }", { t: table.id });
  });

  test("a note is not sent with a second order while the first cart has had no answer and the bill has moved on (DAN-211, text 76)", async ({ page, request, browser }) => {
    const table = await layTable(request, "Alcove 6");
    const line = await weakLine(page);
    await sit(page, table.code, table.name);
    await loseAnswers(page, line.caller);
    await sendAndLoseLine(page, line);
    // Another guest adds a dish to the table's next order.
    const other = await (await browser.newContext()).newPage();
    await weakLine(other);
    await sit(other, table.code, table.name);
    await other.getByRole("button", { name: /^Add: 1 / }).click();
    await expect(other.getByTestId("basket-bar")).toContainText("£");
    // This phone's line is back, and its own asking has not got through yet as the guest presses.
    line.unpressed = "lost";
    await line.back();
    await expect(page.getByTestId("checkout-total")).toContainText("£11.80");
    await toNote(page);
    await page.locator("#notes").fill(NOTE);
    await toPay(page, { payWith: "at_shop" });
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("missed-note")).toContainText(MISSED, { timeout: 15_000 });
    expect(await at(request, table.name)).toEqual([expect.objectContaining({ notes: "" })]);
    await other.context().close();
    await call(request, "mutation($t: String!) { closeTable(tableId: $t) }", { t: table.id });
  });

  test("an order not yet paid is not said to have gone without the note, and one that is over is not said at all (DAN-211, text 76)", async ({ page, request }) => {
    const table = await layTable(request, "Alcove 7");
    const line = await weakLine(page);
    await sit(page, table.code, table.name);
    await loseAnswers(page, line.caller);
    await page.getByRole("button", { name: /^Add: 81 / }).click();
    await page.getByTestId("basket-bar").click();
    await toPay(page, { payWith: "card" });
    line.down = true;
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("checkout-refused")).toHaveText(SENT);
    await addNote(page, NOTE, "card");
    await page.evaluate(() => void ((window as unknown as { stubStripe: { decline: string } }).stubStripe.decline = "Your card was declined."));
    line.down = false;
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("pay-failed")).toBeVisible({ timeout: 15_000 });
    const token = await page.evaluate((key) => localStorage.getItem(key), `dan.latest:${shop.address}`);
    await page.goto(`/${shop.address}/order/${token}`);
    const status = page.getByTestId("order-status");
    await expect(status).toHaveAttribute("data-status", "awaiting_payment", { timeout: 15_000 });
    const missed = page.getByTestId("missed-note");
    await expect(missed).toHaveCount(0);
    await cardPaid(request, shop);
    await expect(status).toHaveAttribute("data-status", "new", { timeout: 15_000 });
    await expect(missed).toContainText(MISSED);
    await cancel(request, (await at(request, table.name))[0].id);
    await expect(status).toHaveAttribute("data-status", "cancelled", { timeout: 15_000 });
    await expect(missed).toHaveCount(0);
    expect(await page.evaluate((key) => sessionStorage.getItem(key), `dan.note-missed:${token}`)).toBeNull();
    await call(request, "mutation($t: String!) { closeTable(tableId: $t) }", { t: table.id });
  });
});

/** A changed screen at both phones, where DAN_PICTURES names a folder: nothing spills, and its buttons are whole and large enough. */
async function look(page: Page, name: string, buttons: string[] = []) {
  for (const [width, height] of [
    [320, 568],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    // The sheet settles at the new size.
    await page.waitForTimeout(700);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${name} at ${width}`).toBeLessThanOrEqual(width);
    for (const testId of buttons) {
      const button = page.getByTestId(testId);
      await button.scrollIntoViewIfNeeded();
      const box = (await button.boundingBox())!;
      expect(box.height, `${testId} at ${width}`).toBeGreaterThanOrEqual(44);
      expect(box.width, `${testId} at ${width}`).toBeGreaterThanOrEqual(44);
      await expect(button, `${testId} at ${width}`).toBeInViewport({ ratio: 1 });
    }
    if (process.env.DAN_PICTURES) await page.screenshot({ path: `${process.env.DAN_PICTURES}/${name}-${width}.png` });
  }
}

for (const language of ["en", "zh"] as const) {
  test(`the sentence and the question fit both phones (${language}) (DAN-211, text 76)`, async ({ page }) => {
    const line = await weakLine(page);
    await menu(page);
    await speak(page, language);
    await loseAnswers(page, line.caller);
    line.questions = "lost";
    await page.getByTestId("add-81").click();
    await page.getByTestId("basket-bar").click();
    await toPay(page, { payWith: "at_shop" });
    await page.locator("#name").fill(`Picture ${Date.now()}`);
    await page.locator("#phone").fill(`07700 9${String(Date.now()).slice(-5)}`);
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("checkout-refused")).toBeInViewport();
    await look(page, `unanswered-${language}`, ["send-order"]);
    await addNote(page, "No onions");
    line.questions = "arrive";
    await expect(page.getByTestId("first-order")).toBeVisible({ timeout: 15_000 });
    await look(page, `question-${language}`, ["send-too", "see-first-order"]);
  });

  test(`the red note fits both phones (${language}) (DAN-211, text 76)`, async ({ page, request }) => {
    const table = await layTable(request, `Window ${language}`);
    try {
      const line = await weakLine(page);
      await menu(page, `/${shop.address}/t/${table.code}`);
      await speak(page, language);
      await loseAnswers(page, line.caller);
      await page.getByTestId("add-81").click();
      await page.getByTestId("basket-bar").click();
      await toPay(page, { payWith: "at_shop" });
      line.down = true;
      await page.getByTestId("send-order").click();
      await expect(page.getByTestId("checkout-refused")).toBeVisible();
      await addNote(page, "No peanuts, severe allergy");
      line.down = false;
      await page.getByTestId("send-order").click();
      await expect(page.getByTestId("missed-note")).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId("order-status")).toBeVisible();
      // The bill's copy has lifted off the page.
      await page.waitForTimeout(2500);
      await look(page, `missed-note-${language}`, ["missed-note-close"]);
      await call(request, "mutation($t: String!) { closeTable(tableId: $t) }", { t: table.id });
    } finally {
      await call(request, SAVE, { s: settings("collection"), b: BANK });
    }
  });
}
