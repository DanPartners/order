import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { toPay } from "./checkout";
import { cloud, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";

/**
 * This site on a cloud from before the ids of an order's dishes and the list
 * that goes with a tick (DAN-211, text 81): it knows neither `itemId` nor
 * `confirmedEntries`, and refuses a request that has one. Such a request goes
 * once more without, and the page then does what the page of before did. For
 * that cloud only: skipped on one that knows the field, which the set-up asks
 * it. Run it with CLOUD_BIN set to a build of the older cloud.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.use({ viewport: { width: 390, height: 844 } });

let shop: CloudShop;
let cards: string[];
let older = false;

const staff = <T,>(request: APIRequestContext, query: string, variables: Record<string, unknown> = {}) => owner<T>(request, shop.token, query, variables);

test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "older");
  const answer = await request.post(`${cloud}/graphql?shop=${shop.address}`, {
    headers: { origin: "http://localhost:3001", "do-connecting-ip": "10.122.0.1" },
    data: { query: "query($i: QuoteInput!) { quote(input: $i) { totalPence } }", variables: { i: { lines: [{ number: 81, qty: 1, itemId: "none" }] } } },
  });
  older = ((await answer.json()) as { errors?: { message: string }[] }).errors?.[0].message.includes('unknown field "itemId"') ?? false;
  const both = serving("collection");
  await staff(request, "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", { s: { ...both, table: true } });
  const tables = Array.from({ length: 4 }, (_, at) => ({ id: `tolder${Date.now()}${at}`, name: String(at + 1), areaId: null }));
  await staff(request, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id } } }", { p: { areas: [], tables } });
  const { tableCodes } = await staff<{ tableCodes: { tableId: string; code: string }[] }>(request, "{ tableCodes { tableId code } }");
  cards = tables.map((table) => tableCodes.find((entry) => entry.tableId === table.id)!.code);
  await request.dispose();
});

test.beforeEach(() => test.skip(!older, "This cloud knows the ids of an order's dishes: run with CLOUD_BIN set to a build from before them."));

/** Whether what was asked has one of the fields the older cloud does not know. */
const hasNew = (variables: unknown) => /"(itemId|confirmedEntries)"/.test(JSON.stringify(variables));

/** A phone on an address of its own. Gives each thing it asked the shop to do with a dish: whether with a newer field. */
async function phone(page: Page) {
  const caller = `10.122.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  const asked: { what: string; withNew: boolean }[] = [];
  await page.route(`${cloud}/graphql**`, (route) => {
    const body = route.request().postData() ?? "";
    const what = /(placeOrder|quote|deliveryQuote|addToTableCart)\(/.exec(body)?.[1];
    if (what) asked.push({ what, withNew: hasNew((JSON.parse(body) as { variables: unknown }).variables) });
    return route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } });
  });
  await standInStripe(page);
  return { asked, caller };
}

async function menu(page: Page) {
  await page.goto(`/${shop.address}`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByTestId("dish-81")).toBeVisible();
}
const addButton = (page: Page, number: number) => page.getByRole("button", { name: new RegExp(`^Add: ${number} `) }).first();
const openBill = async (page: Page) => {
  await page.getByTestId("basket-bar").click();
  await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "order");
};
async function ready(page: Page) {
  await toPay(page, { payWith: "at_shop" });
  const details = page.getByTestId("checkout-details");
  if (!(await details.count())) return;
  await details.locator('input[autocomplete="name"]').fill("Sam");
  await details.locator('input[autocomplete="tel"]').fill(`07700 9${String(Math.floor(Math.random() * 100_000)).padStart(5, "0")}`);
}
async function send(page: Page) {
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });
}
const orders = async (request: APIRequestContext) => (await staff<{ orders: { totalPence: number; lines: { number: number; qty: number }[] }[] }>(request, "{ orders { totalPence lines { number qty } } }")).orders;

test("an order, with the price the shop works out, goes through, and the ids are asked for in vain only once", async ({ page, request }) => {
  const CHARGES = "mutation($a: [AddonInput!]!) { updateAddons(addons: $a) { id } }";
  await staff(request, CHARGES, { a: [{ id: "bag", nameEn: "Carrier bag", nameZh: "膠袋", scope: "bill", level: "bill", targets: [], kind: "fixed", value: 20, auto: true, required: true }] });
  try {
    const { asked } = await phone(page);
    await menu(page);
    await addButton(page, 81).click();
    await openBill(page);
    await expect(page.getByTestId("checkout-total")).toHaveText("£4.10");
    await expect(page.getByTestId("price-failed")).toHaveCount(0);
    const before = (await orders(request)).length;
    await ready(page);
    await send(page);
    expect(asked).toEqual([
      { what: "quote", withNew: true },
      { what: "quote", withNew: false },
      { what: "placeOrder", withNew: false },
    ]);
    expect(await orders(request)).toHaveLength(before + 1);
  } finally {
    await staff(request, CHARGES, { a: [] });
  }
});

test("an order whose answer is lost as it goes without the new fields, pressed again, is one order with the same key", async ({ page, request }) => {
  const { caller } = await phone(page);
  await menu(page);
  await addButton(page, 81).click();
  await openBill(page);
  await ready(page);
  const before = (await orders(request)).length;
  // Every try that reaches the cloud's answer: the first is refused for the ids, the second places the order and is lost.
  const sent: { sendKey?: string; lines: object[] }[] = [];
  let lost = false;
  await page.route(`${cloud}/graphql**`, async (route) => {
    const body = route.request().postData() ?? "";
    if (!body.includes("placeOrder(")) return route.fallback();
    const input = (JSON.parse(body) as { variables: { input: (typeof sent)[number] } }).variables.input;
    sent.push(input);
    if (lost || hasNew(input)) return route.fallback();
    lost = true;
    await route.fetch({ headers: { ...route.request().headers(), origin: new URL(page.url()).origin, "do-connecting-ip": caller } });
    await route.abort("connectionreset");
  });
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("checkout-refused")).toBeVisible();
  await send(page);
  // Refused for the ids, and the list with them: neither is sent again.
  expect(sent.map((input) => hasNew(input))).toEqual([true, false, false]);
  expect("confirmedEntries" in sent[0] && !("confirmedEntries" in sent[1])).toBe(true);
  expect(new Set(sent.map((input) => input.sendKey)).size).toBe(1);
  expect(await orders(request)).toHaveLength(before + 1);
});

test("a delivery's price is asked for once more without the ids, and the shop's own answer to that is said", async ({ page }) => {
  const { asked } = await phone(page);
  // No test cloud has Uber: the shop is shown as one that quotes a delivery, and what it is asked then is its own to answer.
  await page.route(`${cloud}/graphql**`, async (route) => {
    if (!(route.request().postData() ?? "").includes("query Shop")) return route.fallback();
    const answer = await route.fetch({ headers: { ...route.request().headers(), origin: new URL(page.url()).origin, "do-connecting-ip": "10.122.251.1" } });
    const json = (await answer.json()) as { data: { shop: { ordering: Record<string, unknown> } } | null };
    // Refused for a field this cloud does not know, the shop is asked for again without it.
    if (json.data) Object.assign(json.data.shop.ordering, { delivery: true, deliveryQuoted: true });
    await route.fulfill({ response: answer, json });
  });
  await menu(page);
  await addButton(page, 81).click();
  await openBill(page);
  await page.getByTestId("way-delivery").check();
  await toPay(page, { payWith: "card" });
  await page.locator("#address").fill("1 High Street");
  await page.locator("#postcode").fill("M1 2AB");
  await page.getByLabel("Phone number").fill("07700 900123");
  const answered = page.waitForResponse((response) => (response.request().postData() ?? "").includes("deliveryQuote(") && !(response.request().postData() ?? "").includes('"itemId"'));
  await page.getByTestId("get-quote").click();
  const body = (await (await answered).json()) as { errors: { message: string; extensions: { code: string } }[] };
  // A refusal of the cloud's own, with its code: it read the request.
  expect(body.errors[0].extensions.code).toBeTruthy();
  expect(asked.filter((entry) => entry.what === "deliveryQuote").map((entry) => entry.withNew)).toEqual([true, false]);
});

test("a dish added at a table goes on the table's order, which is sent", async ({ page, request }) => {
  const { asked } = await phone(page);
  await page.goto(`/${shop.address}/t/${cards[0]}`);
  await expect(page.getByTestId("ordering-for")).toBeVisible();
  for (const number of [81, 2]) {
    const taken = page.waitForResponse((response) => (response.request().postData() ?? "").includes("addToTableCart") && !(response.request().postData() ?? "").includes('"itemId"'));
    await addButton(page, number).click();
    await taken;
  }
  await openBill(page);
  await expect(page.getByTestId("checkout-line")).toHaveCount(2);
  await expect(page.getByTestId("checkout-total")).toHaveText("£8.10");
  const before = (await orders(request)).length;
  await ready(page);
  await send(page);
  // The first dish added was asked for with its id, once in vain, and nothing after, the send's list included.
  expect(asked.map((entry) => entry.withNew)).toEqual([true, false, false, false]);
  const placed = await orders(request);
  expect(placed).toHaveLength(before + 1);
});
