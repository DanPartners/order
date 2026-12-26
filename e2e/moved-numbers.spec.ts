import { expect, test, type APIRequestContext, type Browser, type Page, type Route } from "@playwright/test";
import { toCheck, toPay } from "./checkout";
import { cloud, cloudShopOn, cloudShopSkip, loseAnswers, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";

/**
 * The owner gives a dish's number to another dish while it is on somebody's
 * order (DAN-211, text 81), on one shop of its own. The order stays the dish
 * that was chosen: it is found by its id, shown and sent under the number it
 * has now, and never taken for the dish that has its old one.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.use({ viewport: { width: 390, height: 844 } });

const both = serving("collection");
const SETTINGS = { ...both, table: true };
const RICE = { en: "Egg fried rice", zh: "蛋炒飯" };
const ROLLS = { en: "Mini vegetable spring rolls", zh: "迷你菜春卷" };
const CHANGED = { en: "The menu has changed. Check your order and try again.", zh: "餐牌已更改。請檢查訂單後再試。" };
const LANGUAGES = ["en", "zh"] as const;
type Language = (typeof LANGUAGES)[number];

let shop: CloudShop;
let rice = "";
let rolls = "";
let cards: string[];
let used = 0;

const staff = <T,>(request: APIRequestContext, query: string, variables: Record<string, unknown> = {}) => owner<T>(request, shop.token, query, variables);
const patch = (request: APIRequestContext, id: string, p: Record<string, unknown>) =>
  staff(request, "mutation($id: ID!, $p: ItemPatch!) { updateItem(id: $id, patch: $p) { id } }", { id, p });
/** The rice and the rolls, under these numbers. By way of two that nothing has, as no two dishes may have one. */
async function numbered(request: APIRequestContext, ofRice: number, ofRolls: number) {
  await patch(request, rice, { number: 901 });
  await patch(request, rolls, { number: 902 });
  await patch(request, rice, { number: ofRice });
  await patch(request, rolls, { number: ofRolls });
}
/** The owner swaps the two numbers, and puts the rice up. */
async function swap(request: APIRequestContext) {
  await numbered(request, 2, 81);
  await patch(request, rice, { pricePence: 440 });
}
type Placed = { id: string; totalPence: number; lines: { number: number; nameEn: string; qty: number }[] };
const placed = async (request: APIRequestContext) => (await staff<{ orders: Placed[] }>(request, "{ orders { id totalPence lines { number nameEn qty } } }")).orders;
/** The one order placed since `before` was read. */
async function sentSince(request: APIRequestContext, before: Placed[]) {
  const [order, ...more] = (await placed(request)).filter((entry) => !before.some((old) => old.id === entry.id));
  expect(more).toEqual([]);
  return { dishes: order.lines.map((line) => `${line.qty} x ${line.number} ${line.nameEn}`).sort(), totalPence: order.totalPence };
}

test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "moved");
  await staff(request, "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", { s: SETTINGS });
  const { catalog } = await staff<{ catalog: { items: { id: string; number: number }[] } }>(request, "{ catalog { items { id number } } }");
  rice = catalog.items.find((item) => item.number === 81)!.id;
  rolls = catalog.items.find((item) => item.number === 2)!.id;
  const tables = Array.from({ length: 8 }, (_, at) => ({ id: `tmoved${Date.now()}${at}`, name: String(at + 1), areaId: null }));
  await staff(request, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id } } }", { p: { areas: [], tables } });
  const { tableCodes } = await staff<{ tableCodes: { tableId: string; code: string }[] }>(request, "{ tableCodes { tableId code } }");
  cards = tables.map((table) => tableCodes.find((entry) => entry.tableId === table.id)!.code);
  await request.dispose();
});

test.beforeEach(async ({ request }) => {
  await numbered(request, 81, 2);
  await patch(request, rice, { pricePence: 390 });
});

/** A phone on an address of its own. */
async function phone(page: Page) {
  const caller = `10.121.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  await page.route(`${cloud}/graphql**`, (route) => route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } }));
  await standInStripe(page);
  return caller;
}

/** The menu with nothing kept from before, in this language. */
async function menu(page: Page, language: Language = "en") {
  await page.goto(`/${shop.address}`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByTestId("dish-81")).toBeVisible();
  if (language === "zh") {
    await page.getByRole("button", { name: "中文", exact: true }).first().click();
    await expect(page.getByRole("button", { name: /^加入.*81 / }).first()).toBeVisible();
  }
}
const addButton = (page: Page, number: number) => page.getByRole("button", { name: new RegExp(`^(Add: |加入.*)${number} `) }).first();
const openBill = async (page: Page) => {
  await page.getByTestId("basket-bar").click();
  await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "order");
};
const step = (page: Page) => page.getByTestId("checkout-step");
const lineRows = (page: Page) => page.getByTestId("checkout-line");
/** A line of the bill says this number (in its picture's place), this dish and this total. */
async function expectLine(page: Page, name: string, number: number, total: string) {
  const row = lineRows(page).filter({ hasText: name });
  await expect(row).toHaveCount(1);
  await expect(row.locator("span[aria-hidden]").first()).toHaveText(String(number));
  await expect(row.getByTestId("line-total")).toHaveText(total);
}
type Kept = { number: number; itemId?: string; qty: number };
const kept = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).flatMap((key) => (JSON.parse(localStorage.getItem(key) ?? "{}") as { basket?: { number: number; itemId?: string; qty: number }[] }).basket ?? []));
const keptDishes = async (page: Page) => (await kept(page) as Kept[]).map((entry) => [entry.number, entry.itemId]);

/** On to paying at the counter, with a name and a phone of its own: the shop takes only a few orders from one number. */
async function ready(page: Page) {
  await toPay(page, { payWith: "at_shop" });
  const asked = page.getByTestId("checkout-details");
  if (!(await asked.count())) return;
  await asked.locator('input[autocomplete="name"]').fill("Sam");
  await asked.locator('input[autocomplete="tel"]').fill(`07700 9${String(Math.floor(Math.random() * 100_000)).padStart(5, "0")}`);
}
async function send(page: Page) {
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });
}

for (const language of LANGUAGES) {
  test(`a kept order, the bill and the order sent stay the dish that was chosen when its number goes to another (${language})`, async ({ page, request }) => {
    await phone(page);
    await menu(page, language);
    await addButton(page, 81).click();
    await addButton(page, 2).click();
    expect(await keptDishes(page)).toEqual([[81, rice], [2, rolls]]);
    await swap(request);
    await page.reload();
    await openBill(page);
    await expectLine(page, RICE[language], 2, "£4.40");
    await expectLine(page, ROLLS[language], 81, "£4.20");
    await expect(lineRows(page)).toHaveCount(2);
    expect(await keptDishes(page)).toEqual([[2, rice], [81, rolls]]);
    const before = await placed(request);
    await ready(page);
    await send(page);
    expect(await sentSince(request, before)).toEqual({ dishes: [`1 x 2 ${RICE.en}`, `1 x 81 ${ROLLS.en}`], totalPence: 860 });
  });

  test(`numbers swapped under an open bill: the send is refused with the words, the bill follows the dish and the next press sends it (${language})`, async ({ page, request }) => {
    await phone(page);
    await menu(page, language);
    await addButton(page, 81).click();
    await openBill(page);
    await ready(page);
    const before = await placed(request);
    await swap(request);
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("checkout-refused").getByRole("alert")).toHaveText(CHANGED[language]);
    await expect(step(page)).toHaveAttribute("data-step", "order");
    await expect(lineRows(page)).toHaveCount(1);
    await expectLine(page, RICE[language], 2, "£4.40");
    expect(await placed(request)).toHaveLength(before.length);
    await ready(page);
    await send(page);
    expect(await sentSince(request, before)).toEqual({ dishes: [`1 x 2 ${RICE.en}`], totalPence: 440 });
  });
}

test("an order kept from before the ids were kept is read by its numbers once, and stays its dishes from then on", async ({ page, request }) => {
  await phone(page);
  await menu(page);
  await addButton(page, 81).click();
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      const record = JSON.parse(localStorage.getItem(key) ?? "{}") as { basket?: { itemId?: string }[] };
      if (!record.basket) continue;
      for (const entry of record.basket) delete entry.itemId;
      localStorage.setItem(key, JSON.stringify(record));
    }
  });
  expect(await keptDishes(page)).toEqual([[81, undefined]]);
  await page.reload();
  await expect.poll(() => keptDishes(page)).toEqual([[81, rice]]);
  await swap(request);
  await page.reload();
  await openBill(page);
  await expectLine(page, RICE.en, 2, "£4.40");
});

test("a dish deleted, with its number given to a new one, comes off by its own name and the new one is not sent in its place", async ({ page, request }) => {
  const create = async (nameEn: string) => {
    const { catalog } = await staff<{ catalog: { items: { categoryId: string }[] } }>(request, "{ catalog { items { categoryId } } }");
    return (await staff<{ createItem: { id: string } }>(request, "mutation($i: NewItem!) { createItem(input: $i) { id } }", { i: { number: 30, nameEn, nameZh: "", pricePence: 500, allergens: [], categoryId: catalog.items[0].categoryId } })).createItem.id;
  };
  const remove = (id: string) => staff(request, "mutation($id: ID!) { deleteItem(id: $id) }", { id });
  const squid = await create("Salt and pepper squid");
  await phone(page);
  await menu(page);
  await addButton(page, 30).click();
  await addButton(page, 81).click();
  await openBill(page);
  await ready(page);
  const before = await placed(request);
  await remove(squid);
  const soup = await create("Duck soup");
  try {
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("taken-off")).toHaveText("No longer available, so taken off your order: 30 Salt and pepper squid.");
    await expect(lineRows(page)).toHaveCount(1);
    await expect(lineRows(page)).toContainText(RICE.en);
    expect(await placed(request)).toHaveLength(before.length);
  } finally {
    await remove(soup);
  }
});

test("an order whose answer was lost, pressed again with nothing changed, is one order", async ({ page, request }) => {
  const caller = await phone(page);
  await menu(page);
  await addButton(page, 81).click();
  await openBill(page);
  await ready(page);
  const before = await placed(request);
  const tries = await loseAnswers(page, caller);
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("checkout-refused")).toBeVisible();
  await send(page);
  expect(tries).toHaveLength(2);
  expect(tries[1].sendKey).toBe(tries[0].sendKey);
  expect(await sentSince(request, before)).toEqual({ dishes: [`1 x 81 ${RICE.en}`], totalPence: 390 });
});

/** A card nobody has sat down at, and on a worker started afresh one from further along. */
const table = () => {
  used += 1;
  return cards[(test.info().workerIndex * 3 + used) % cards.length];
};
/** Sits this phone at a table. */
async function sit(page: Page, card: string, language: Language = "en") {
  await page.goto(`/${shop.address}/t/${card}`);
  await expect(page.getByTestId("ordering-for")).toBeVisible();
  if (language === "zh") {
    await page.getByRole("button", { name: "中文", exact: true }).first().click();
    await expect(page.getByRole("button", { name: /^加入.*/ }).first()).toBeVisible();
  }
}
/** A second phone at the same table. */
async function friend(browser: Browser, card: string, language: Language = "en") {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await phone(page);
  await sit(page, card, language);
  return page;
}
async function addAtTable(page: Page, number: number) {
  const taken = page.waitForResponse((response) => (response.request().postData() ?? "").includes("addToTableCart"));
  await addButton(page, number).click();
  await taken;
}

for (const language of LANGUAGES) {
  test(`at a table, a phone with the menu of before and one that sits down after the numbers moved show the same dishes and total (${language})`, async ({ page, request, browser }) => {
    await phone(page);
    const seat = table();
    await sit(page, seat, language);
    await addAtTable(page, 81);
    await swap(request);
    const other = await friend(browser, seat, language);
    for (const each of [other, page]) {
      await openBill(each);
      await expect(lineRows(each)).toHaveCount(1);
      await expectLine(each, RICE[language], 2, "£4.40");
      await expect(each.getByTestId("checkout-total")).toHaveText("£4.40");
    }
    const before = await placed(request);
    await ready(page);
    await send(page);
    expect(await sentSince(request, before)).toEqual({ dishes: [`1 x 2 ${RICE.en}`], totalPence: 440 });
    await other.context().close();
  });

  test(`at a table, a dish added from a menu of before is refused with the words, and is never added as another dish (${language})`, async ({ page, request }) => {
    await phone(page);
    await sit(page, table(), language);
    // This phone does not read the menu again until it has pressed.
    const drop = (route: Route) => ((route.request().postData() ?? "").includes("query Shop") ? route.abort() : route.fallback());
    await page.route(`${cloud}/graphql**`, drop);
    await swap(request);
    await page.unroute(`${cloud}/graphql**`, drop);
    await addAtTable(page, 81);
    await expect(page.getByTestId("cart-problem")).toHaveText(CHANGED[language]);
    // Read again: the rice is under its new number, and nothing was put on the table's order. By its name too: the rolls
    // had the number before.
    await expect(page.getByRole("button", { name: new RegExp(`^(Add: |加入.*)2 ${RICE[language]}`) })).toBeVisible();
    await expect(page.locator('[data-testid^="in-order-"], [data-testid^="qty-"]')).toHaveCount(0);
    await addAtTable(page, 2);
    await openBill(page);
    await expectLine(page, RICE[language], 2, "£4.40");
    await expect(lineRows(page)).toHaveCount(1);
  });
}

test("at a table, a dish sent is offered again as itself after its number has gone to another", async ({ page, request }) => {
  await phone(page);
  await sit(page, table());
  await addAtTable(page, 81);
  await openBill(page);
  await ready(page);
  await send(page);
  await swap(request);
  await page.goBack();
  await page.goto(`/${shop.address}`);
  const again = page.getByTestId("order-again");
  await expect(again).toContainText(RICE.en);
  await expect(again.getByTestId("again-2")).toContainText(RICE.en);
  await expect(again.locator('[data-testid^="again-81"]')).toHaveCount(0);
});

test("a price worked out by the shop follows the dish to its new number too", async ({ page, request }) => {
  const CHARGES = "mutation($a: [AddonInput!]!) { updateAddons(addons: $a) { id } }";
  await staff(request, CHARGES, { a: [{ id: "bag", nameEn: "Carrier bag", nameZh: "膠袋", scope: "bill", level: "bill", targets: [], kind: "fixed", value: 20, auto: true, required: true }] });
  try {
    await phone(page);
    await menu(page);
    await addButton(page, 81).click();
    await swap(request);
    await openBill(page);
    await expect(page.getByTestId("checkout-total")).toHaveText("£4.60");
    await expect(page.getByTestId("price-failed")).toHaveCount(0);
    await expectLine(page, RICE.en, 2, "£4.40");
    await toCheck(page);
  } finally {
    await staff(request, CHARGES, { a: [] });
  }
});
