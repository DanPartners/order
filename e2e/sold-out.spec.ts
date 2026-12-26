import { expect, test, type APIRequestContext, type Browser, type Page, type Route } from "@playwright/test";
import { toCheck, toPay } from "./checkout";
import { cloud, cloudCommand, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";
import { spills } from "./spills";

/**
 * A dish sells out, or is taken off the menu, while it is on an order
 * (DAN-261), on one shop of its own. The refusal names the dish, how many are
 * left or the set meal that cannot be made; what has gone comes off the order,
 * and the guest is told which. Nothing is charged when the shop refuses.
 * DAN_PICTURES=<folder> also saves pictures there, at both phones' sizes.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.use({ viewport: { width: 390, height: 844 } });

const MENU = `number,name_en,name_zh,price,category_en,category_zh,allergens,description_en,includes,sold_out
11,Prawn toast,蝦多士,5.60,Appetisers,小食,crustaceans,,,
13,Won ton soup,雲吞湯,3.50,Appetisers,小食,,,,
25,Sweet & sour pork,咕嚕肉,7.90,Mains,主菜,gluten,,,
42,Crispy chilli beef,乾炒脆牛,8.50,Mains,主菜,soya,,,
81,Egg fried rice,蛋炒飯,3.90,Rice,飯,eggs,,,
100,Set meal for one,一人套餐,12.50,Set meals,套餐,,Feeds one.,25x1;81x1,`;

const both = serving("collection");
const SETTINGS = {
  ...both,
  table: true,
  bankTransfer: true,
  payments: { ...both.payments, collection: { inPerson: true, card: true, bankTransfer: true }, table: { inPerson: true, card: true, bankTransfer: false } },
};
// Made-up details: a test shop's, never a real account.
const BANK = { accountName: "Mei Chan Kitchen", sortCode: "123456", accountNumber: "12345678", referencePrefix: "MC" };
const DISHES = [11, 13, 25, 42, 81, 100];

let shop: CloudShop;
const ids = new Map<number, string>();
/** The card of each table. Each test takes tables nobody has used. */
let cards: string[];
let used = 0;

const staff = <T,>(request: APIRequestContext, query: string, variables: Record<string, unknown> = {}) => owner<T>(request, shop.token, query, variables);
const patch = (request: APIRequestContext, number: number, p: Record<string, unknown>) =>
  staff(request, "mutation($id: ID!, $p: ItemPatch!) { updateItem(id: $id, patch: $p) { id } }", { id: ids.get(number)!, p });
const soldOut = (request: APIRequestContext, ...numbers: number[]) => Promise.all(numbers.map((number) => patch(request, number, { soldOut: true })));
const offMenu = (request: APIRequestContext, number: number) => patch(request, number, { draft: true });
const count = (request: APIRequestContext, number: number, remaining: number | null) =>
  staff(request, "mutation($id: ID!, $r: Int) { setItemRemaining(id: $id, remaining: $r) { id } }", { id: ids.get(number)!, r: remaining });
const orders = async (request: APIRequestContext) => (await staff<{ orders: { id: string }[] }>(request, "{ orders { id } }")).orders.length;

test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "soldout");
  await staff(request, "mutation($s: OrderingSettingsInput!, $b: BankDetailsInput) { updateOrderingSettings(settings: $s, bank: $b) { __typename } }", { s: SETTINGS, b: BANK });
  const { importMenuCsv } = await staff<{ importMenuCsv: { id: string } }>(request, "mutation($c: String!) { importMenuCsv(csv: $c) { id } }", { c: MENU });
  await staff(request, "mutation($id: ID!) { publishMenuImport(id: $id) { id } }", { id: importMenuCsv.id });
  const { catalog } = await staff<{ catalog: { items: { id: string; number: number }[] } }>(request, "{ catalog { items { id number } } }");
  for (const item of catalog.items) ids.set(item.number, item.id);
  // More than the tests sit down at in one run: a table used twice still has the first test's dishes.
  const tables = Array.from({ length: 48 }, (_, at) => ({ id: `tsold${Date.now()}${at}`, name: String(at + 1), areaId: null }));
  await staff(request, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id } } }", { p: { areas: [], tables } });
  const { tableCodes } = await staff<{ tableCodes: { tableId: string; code: string }[] }>(request, "{ tableCodes { tableId code } }");
  cards = tables.map((table) => tableCodes.find((entry) => entry.tableId === table.id)!.code);
  await request.dispose();
});

/**
 * A dashboard looks in before each test. The cloud closes a shop that no dashboard has had open for five minutes (DAN-88),
 * and this file takes longer than that, so its last tests found the shop closed on a slower run.
 */
test.beforeEach(async () => {
  const line = new WebSocket(`${cloud.replace(/^http/, "ws")}/graphql/ws`, "graphql-transport-ws");
  await new Promise<void>((done, failed) => {
    line.onopen = () => line.send(JSON.stringify({ type: "connection_init", payload: { token: shop.token } }));
    line.onmessage = (message) => (String(message.data).includes("connection_ack") ? done() : undefined);
    line.onclose = (event) => failed(new Error(`The shop's live channel closed: ${event.code} ${event.reason}`));
  });
  line.close();
});

/**
 * Stock counts and promo codes are part of Dan Pro: asked for by the tests that need them. A running cloud takes up to a
 * minute to know the plan.
 */
let onPro = false;
async function pro(request: APIRequestContext) {
  if (onPro) return;
  test.setTimeout(180_000);
  cloudCommand(["shop", "plan", shop.address, "pro"]);
  await expect
    .poll(
      async () => {
        const answer = await request.post(`${cloud}/graphql`, {
          headers: { authorization: `Bearer ${shop.token}` },
          data: { query: "mutation($i: PromoCodeInput!) { savePromoCode(input: $i) { id } }", variables: { i: { code: "FREEMEAL", kind: "fixed", value: 50000, ways: ["collection"] } } },
        });
        return ((await answer.json()) as { errors?: unknown }).errors;
      },
      { timeout: 90_000, intervals: [2000] },
    )
    .toBeUndefined();
  onPro = true;
}

// Every dish on sale, none counted, before each test.
test.beforeEach(async ({ request }) => {
  for (const number of DISHES) {
    await patch(request, number, { soldOut: false, draft: false });
    if (onPro) await count(request, number, null);
  }
});

type Stub = { wallet: string[]; confirms: unknown[] };
const seen = (page: Page) => page.evaluate(() => (window as unknown as { stubStripe: Stub }).stubStripe);

/** A phone of its own, on an address of its own. Gives how many orders it has sent. */
async function phone(page: Page, { wallet }: { wallet?: "applePay" | "googlePay" } = {}) {
  const caller = `10.119.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  const sent = { orders: 0 };
  await page.route(`${cloud}/graphql**`, (route) => {
    if ((route.request().postData() ?? "").includes("placeOrder(")) sent.orders += 1;
    return route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } });
  });
  await standInStripe(page);
  if (wallet) await page.addInitScript((which) => void ((window as unknown as { stubWallet: string }).stubWallet = which), wallet);
  return sent;
}

/**
 * Does `change` while this phone's next order is on its way to the shop. At a table, a reading of it takes a dish off the
 * cart as soon as it has sold out, and one that came before the press would leave nothing to refuse. This only times the
 * change: the order goes on unchanged, and the shop answers as it would.
 */
async function asSent(page: Page, change: () => Promise<unknown>) {
  let due = true;
  await page.route(`${cloud}/graphql**`, async (route) => {
    if (due && (route.request().postData() ?? "").includes("placeOrder(")) {
      due = false;
      await change();
    }
    await route.fallback();
  });
}

/**
 * For this phone's next send: the dish sells out and the friend's phone reads the table, which takes it off the cart,
 * before the order reaches the shop.
 */
const readFirst = (page: Page, other: Page, request: APIRequestContext, number: number) =>
  asSent(page, async () => {
    await soldOut(request, number);
    await other.reload();
    await expect(note(other)).toContainText(String(number));
  });

/** The menu with nothing kept from before, in English or in Chinese. */
async function menu(page: Page, language: "en" | "zh" = "en") {
  await page.goto(`/${shop.address}`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByTestId("dish-81")).toBeVisible();
  if (language === "zh") {
    await page.getByRole("button", { name: "中文", exact: true }).first().click();
    await expect(page.getByRole("button", { name: /^加入.*81 / }).first()).toBeVisible();
  }
}

const add = (page: Page, number: number, times = 1) =>
  test.step(`add ${times} of ${number}`, async () => {
    const first = page.getByRole("button", { name: new RegExp(`^(Add: |加入.*)${number} `) }).first();
    for (let at = 0; at < times; at += 1) await first.click();
  });
const openBill = async (page: Page) => {
  await page.getByTestId("basket-bar").click();
  await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "order");
};
const step = (page: Page) => page.getByTestId("checkout-step");
const lineRows = (page: Page) => page.getByTestId("checkout-line");
const line = (page: Page, name: string) => lineRows(page).filter({ hasText: name });
const note = (page: Page) => page.getByTestId("taken-off");
const refused = (page: Page) => page.getByTestId("checkout-refused").getByRole("alert");
/** The dishes kept on this phone's own order. */
const kept = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).flatMap((key) => (JSON.parse(localStorage.getItem(key) ?? "{}") as { basket?: { number: number }[] }).basket ?? []).map((entry) => entry.number));

/** To the last step, paying this way, ready to send. */
async function ready(page: Page, payWith: "at_shop" | "card" | "bank_transfer" = "at_shop") {
  await openBill(page);
  await toPay(page, { payWith });
  await details(page);
  if (payWith === "card") await page.getByLabel("Stand-in card number").fill("4242424242424242");
}

/** The name and phone, where this order asks for them: by what the boxes are for, so in either language. */
async function details(page: Page) {
  const asked = page.getByTestId("checkout-details");
  if (!(await asked.count())) return;
  await asked.locator('input[autocomplete="name"]').fill("Sam");
  // A number of its own: the shop takes only a few orders from one in a while.
  await asked.locator('input[autocomplete="tel"]').fill(`07700 9${String(Math.floor(Math.random() * 100_000)).padStart(5, "0")}`);
}

/**
 * Saves pictures at both phones' sizes of what `about` shows, with nothing cut off or run sideways, and a note over the
 * menu clear of the bill's bar.
 */
async function pictures(page: Page, name: string, about: ReturnType<Page["getByTestId"]>) {
  const folder = process.env.DAN_PICTURES;
  for (const [width, height] of [[390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    await about.scrollIntoViewIfNeeded();
    // The bill, a sheet and the note have arrived.
    await page.waitForTimeout(700);
    // The menu's row of category tabs scrolls sideways, so the last of them is off the page by design.
    expect((await spills(page)).filter((entry) => !/^"(Appetisers|Mains|Rice|Set meals|小食|主菜|飯|套餐)" off the page/.test(entry)), `${name} at ${width}`).toEqual([]);
    const float = page.getByTestId("taken-off-note");
    const bar = page.locator('[data-testid="bill"][data-bill-state="peek"]');
    if ((await float.count()) && (await bar.count())) {
      const above = (await float.boundingBox())!;
      const peek = (await page.getByTestId("basket-bar").boundingBox())!;
      expect(above.y + above.height, `the note is over the bill's bar at ${width}`).toBeLessThanOrEqual(peek.y);
    }
    if (folder) await page.screenshot({ path: `${folder}/${name}-${width}.png` });
  }
  await page.setViewportSize({ width: 390, height: 844 });
}

const WORDS = {
  en: {
    only: "42 Crispy chilli beef has just sold out, so your order was not sent. Choose something else.",
    gone: "No longer available, so taken off your order: 42 Crispy chilli beef.",
    left: "Only 2 left of 81 Egg fried rice. Take one off to go on.",
    setSold: "100 Set meal for one cannot be made now: 25 Sweet & sour pork is sold out. Take it off to go on.",
    setOff: "100 Set meal for one cannot be made now. Take it off to go on.",
  },
  zh: {
    only: "42 乾炒脆牛剛剛沽清，訂單未有送出。請選擇其他項目。",
    gone: "已沽清或已下架，已從你的訂單移除：42 乾炒脆牛。",
    left: "81 蛋炒飯只剩 2 份，請減少數量再試。",
    setSold: "100 一人套餐暫時未能供應：25 咕嚕肉已沽清。請移除後再試。",
    setOff: "100 一人套餐暫時未能供應，請移除後再試。",
  },
} as const;
const LANGUAGES = ["en", "zh"] as const;

for (const language of LANGUAGES) {
  test(`the only dish of an order sells out as it is sent: the note stays over the menu, and the next order starts clean (${language})`, async ({ page, request }) => {
    await phone(page);
    await menu(page, language);
    await add(page, 42);
    await ready(page);
    await soldOut(request, 42);
    const before = await orders(request);
    await page.getByTestId("send-order").click();
    // The bill has nothing left and goes down; what happened stays over the menu until it is closed.
    await expect(page.locator('[data-testid="bill"]')).toHaveAttribute("data-bill-state", "away");
    await expect(note(page)).toHaveText(WORDS[language].only);
    await page.waitForTimeout(1500);
    await expect(note(page)).toBeInViewport();
    await pictures(page, `only-dish-${language}`, note(page));
    expect(await kept(page)).toEqual([]);
    expect(await orders(request)).toBe(before);
    // Back on sale, it is not put back by itself.
    await patch(request, 42, { soldOut: false });
    await page.reload();
    await expect(page.getByTestId("dish-42")).toBeVisible();
    expect(await kept(page)).toEqual([]);
    // The next order: no old refusal over it, and the allergens to tick again.
    await add(page, 81);
    await openBill(page);
    await expect(page.getByTestId("checkout-refused")).toHaveCount(0);
    await expect(lineRows(page)).toHaveCount(1);
    await page.getByTestId("checkout-next").click();
    await expect(page.getByTestId("allergen-confirm")).not.toBeChecked();
  });

  test(`a dish taken off the menu as the order is sent comes off it, named, and the rest can be sent (${language})`, async ({ page, request }) => {
    await phone(page);
    await menu(page, language);
    await add(page, 42);
    await add(page, 81);
    await ready(page);
    await offMenu(request, 42);
    await page.getByTestId("send-order").click();
    await expect(step(page)).toHaveAttribute("data-step", "order");
    await expect(note(page)).toHaveText(WORDS[language].gone);
    await expect(lineRows(page)).toHaveCount(1);
    await expect(page.getByTestId("checkout-refused")).toHaveCount(0);
    expect(await kept(page)).toEqual([81]);
    await pictures(page, `off-menu-${language}`, note(page));
    // Closed, the note says no more, and no line about it comes back.
    await page.getByTestId("taken-off-close").click();
    await expect(note(page)).toHaveCount(0);
    await expect(page.getByTestId("checkout-refused")).toHaveCount(0);
    await page.getByTestId("checkout-next").click();
    await page.getByTestId("pay-at_shop").click();
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });
  });

  test(`three of a dish of which two are left: how many, on the bill, until there are two (${language})`, async ({ page, request }) => {
    await pro(request);
    const sent = await phone(page);
    await menu(page, language);
    await add(page, 81, 3);
    await ready(page);
    await count(request, 81, 2);
    await page.getByTestId("send-order").click();
    await expect(step(page)).toHaveAttribute("data-step", "order");
    await expect(refused(page)).toHaveText(WORDS[language].left);
    await expect(page.getByTestId("checkout-refused")).toHaveAttribute("data-at", "items");
    await expect(lineRows(page).locator("[data-short]")).toHaveCount(1);
    await pictures(page, `two-left-${language}`, refused(page));
    // Still three: it is still said on the way back to it.
    await page.getByTestId("checkout-next").click();
    await page.getByTestId("checkout-back").click();
    await expect(refused(page)).toHaveText(WORDS[language].left);
    await lineRows(page).getByRole("button", { name: /[:：] ?81$/ }).first().click();
    await expect(refused(page)).toHaveCount(0);
    await expect(lineRows(page).locator("[data-short]")).toHaveCount(0);
    await toPay(page, { payWith: "at_shop" });
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });
    expect(sent.orders).toBe(2);
  });

  test(`a set meal with a sold-out dish is named at the send, with the dish (${language})`, async ({ page, request }) => {
    await phone(page);
    await menu(page, language);
    await add(page, 100);
    await add(page, 11);
    await ready(page);
    await soldOut(request, 25);
    await page.getByTestId("send-order").click();
    await expect(step(page)).toHaveAttribute("data-step", "order");
    await expect(page.getByRole("alert").filter({ hasText: WORDS[language].setSold })).toBeInViewport();
    await expect(lineRows(page)).toHaveCount(2);
    await pictures(page, `set-sold-${language}`, page.getByRole("alert").filter({ hasText: WORDS[language].setSold }));
    await lineRows(page).getByRole("button", { name: /[:：] ?100$/ }).first().click();
    await expect(page.getByText(WORDS[language].setSold)).toHaveCount(0);
    await toPay(page, { payWith: "at_shop" });
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });
  });

  test(`a set meal with a dish off the menu is named at the send (${language})`, async ({ page, request }) => {
    await phone(page);
    await menu(page, language);
    await add(page, 100);
    await ready(page);
    await offMenu(request, 25);
    await page.getByTestId("send-order").click();
    await expect(step(page)).toHaveAttribute("data-step", "order");
    await expect(page.getByRole("alert").filter({ hasText: WORDS[language].setOff })).toBeInViewport();
    await expect(lineRows(page)).toHaveCount(1);
    await pictures(page, `set-off-${language}`, page.getByRole("alert").filter({ hasText: WORDS[language].setOff }));
  });
}

test("two dishes gone at once: both come off, both are named, and the third can be sent", async ({ page, request }) => {
  await phone(page);
  await menu(page);
  await add(page, 13);
  await add(page, 42);
  await add(page, 81);
  await ready(page);
  await soldOut(request, 13, 42);
  await page.getByTestId("send-order").click();
  await expect(note(page)).toHaveText("Just sold out, so taken off your order: 13 Won ton soup, 42 Crispy chilli beef.");
  await expect(lineRows(page)).toHaveCount(1);
  expect(await kept(page)).toEqual([81]);
});

test("one rice and three sets where two rice are left: the guest is led out without a second refusal", async ({ page, request }) => {
  await pro(request);
  const sent = await phone(page);
  await menu(page);
  await add(page, 81);
  await add(page, 100, 3);
  await ready(page);
  await count(request, 81, 2);
  await page.getByTestId("send-order").click();
  await expect(refused(page)).toHaveText(WORDS.en.left);
  // Both lines have rice in them.
  await expect(lineRows(page).locator("[data-short]")).toHaveCount(2);
  await lineRows(page).getByRole("button", { name: /[:：] ?81$/ }).first().click();
  // The sets alone still want three: said still, at once, with their line marked.
  await expect(refused(page)).toHaveText(WORDS.en.left);
  await expect(lineRows(page).locator("[data-short]")).toHaveCount(1);
  await lineRows(page).getByRole("button", { name: /[:：] ?100$/ }).first().click();
  await expect(refused(page)).toHaveCount(0);
  await toPay(page, { payWith: "at_shop" });
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });
  expect(sent.orders).toBe(2);
});

// "Remove" puts away what was said of the code and of the 30p (DAN-263), not what the order is still short of.
test("a code removed after a refusal for what is short leaves those words and the marked lines", async ({ page, request }) => {
  await pro(request);
  await staff(request, "mutation($i: PromoCodeInput!) { savePromoCode(input: $i) { id } }", { i: { code: "KEEP10", kind: "percent", value: 1000, ways: ["collection"] } });
  await phone(page);
  await menu(page);
  await add(page, 81);
  await add(page, 100, 3);
  await openBill(page);
  await page.getByTestId("promo-input").fill("KEEP10");
  await page.getByTestId("promo-input").press("Enter");
  await expect(page.getByTestId("promo-applied")).toBeVisible();
  await toPay(page, { payWith: "at_shop" });
  await details(page);
  await count(request, 81, 2);
  await page.getByTestId("send-order").click();
  await expect(refused(page)).toHaveText(WORDS.en.left);
  await page.getByTestId("promo-remove").click();
  await expect(page.getByTestId("promo-applied")).toHaveCount(0);
  await expect(refused(page)).toHaveText(WORDS.en.left);
  await expect(lineRows(page).locator("[data-short]")).toHaveCount(2);
});

// Every way to pay: the refusal comes before any money is asked for.
for (const way of ["card", "bank_transfer", "wallet", "free"] as const) {
  test(`nothing is charged when the shop refuses, paying by ${way}`, async ({ page, request }) => {
    if (way === "free") await pro(request);
    await phone(page, way === "wallet" ? { wallet: "googlePay" } : {});
    await menu(page);
    await add(page, 42);
    await add(page, 81);
    await openBill(page);
    if (way === "free") {
      await page.getByTestId("promo-input").fill("FREEMEAL");
      await page.getByTestId("promo-input").press("Enter");
      await expect(page.getByTestId("checkout-total")).toHaveText("£0.00");
      await toCheck(page);
      await page.getByTestId("checkout-next").click();
    } else await toPay(page, { payWith: way === "bank_transfer" ? "bank_transfer" : "card" });
    await details(page);
    if (way === "card") await page.getByLabel("Stand-in card number").fill("4242424242424242");
    await soldOut(request, 42);
    const before = await orders(request);
    if (way === "wallet") await page.getByTestId("wallet-buttons").getByRole("button").click();
    else await page.getByTestId("send-order").click();
    await expect(note(page)).toHaveText("Just sold out, so taken off your order: 42 Crispy chilli beef.");
    await expect(step(page)).toHaveAttribute("data-step", "order");
    await expect(lineRows(page)).toHaveCount(1);
    expect(await orders(request)).toBe(before);
    if (way === "card" || way === "wallet") expect((await seen(page)).confirms).toHaveLength(0);
    if (way === "wallet") expect((await seen(page)).wallet).toEqual(["opened", "failed"]);
  });
}

test("on step 1, where the price cannot be worked out for a set meal short of a dish, the set and the dish are named", async ({ page, request }) => {
  await phone(page);
  // A charge for the whole bill, so that the shop works the bill out on step 1.
  const CHARGES = "mutation($a: [AddonInput!]!) { updateAddons(addons: $a) { id } }";
  await staff(request, CHARGES, { a: [{ id: "bag", nameEn: "Carrier bag", nameZh: "膠袋", scope: "bill", level: "bill", targets: [], kind: "fixed", value: 20, auto: true, required: true }] });
  try {
    await menu(page);
    await add(page, 100);
    // The page has not heard of it: the price is asked for as the bill comes up.
    await soldOut(request, 25);
    await openBill(page);
    await expect(page.getByTestId("price-failed").or(page.getByTestId("set-short")).getByRole("alert")).toHaveText(WORDS.en.setSold);
    await expect(page.getByText("The price could not be worked out.")).toHaveCount(0);
  } finally {
    await staff(request, CHARGES, { a: [] });
  }
});

test("a cloud that names no numbers: the old words, and a sold-out dish still comes off with its note", async ({ page, request }) => {
  await phone(page);
  // As a cloud from before DAN-261 answers: the code alone.
  await page.route(`${cloud}/graphql**`, async (route) => {
    if (!(route.request().postData() ?? "").includes("placeOrder(")) return route.fallback();
    const answer = await route.fetch({ headers: { ...route.request().headers(), origin: new URL(page.url()).origin, "do-connecting-ip": "10.119.251.1" } });
    const body = (await answer.json()) as { errors?: { extensions?: Record<string, unknown> }[] };
    for (const error of body.errors ?? []) error.extensions = { code: error.extensions?.code };
    await route.fulfill({ response: answer, json: body });
  });
  await menu(page);
  await add(page, 42);
  await add(page, 81);
  await ready(page);
  await soldOut(request, 42);
  await page.getByTestId("send-order").click();
  await expect(refused(page)).toHaveText("An item in your order has just sold out. Check your order and try again.");
  await expect(note(page)).toHaveText("Just sold out, so taken off your order: 42 Crispy chilli beef.");
  await expect(lineRows(page)).toHaveCount(1);
  await expect(line(page, "Egg fried rice")).toHaveCount(1);
});

/** A card nobody has sat down at, and on a worker started afresh one from further along. */
const table = () => {
  used += 1;
  return cards[(test.info().workerIndex * 8 + used) % cards.length];
};

/** Sits this phone at a table, in this language. */
async function sit(page: Page, card: string, language: "en" | "zh" = "en") {
  await page.goto(`/${shop.address}/t/${card}`);
  await expect(page.getByTestId("ordering-for")).toBeVisible();
  if (language === "zh") {
    await page.getByRole("button", { name: "中文", exact: true }).first().click();
    await expect(page.getByRole("button", { name: /^加入.*81 / }).first()).toBeVisible();
  }
}

/** A second phone at the same table. */
async function friend(browser: Browser, card: string, language: "en" | "zh" = "en") {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await phone(page);
  await sit(page, card, language);
  return page;
}

/** Adds to the table's order, and waits for the shop to have it. */
async function addAtTable(page: Page, number: number, times = 1) {
  for (let at = 0; at < times; at += 1) {
    const taken = page.waitForResponse((response) => /addToTableCart|setTableCartLine/.test(response.request().postData() ?? ""));
    await page.getByRole("button", { name: new RegExp(`^(Add: |加入.*)${number} `) }).first().click();
    await taken;
  }
}

const NOTE_SOLD = { en: "Just sold out, so taken off your order: 42 Crispy chilli beef.", zh: "剛剛沽清，已從你的訂單移除：42 乾炒脆牛。" } as const;

for (const language of LANGUAGES) {
  test(`at a table, a dish sold out comes off for both phones, each is told, and the rest can be sent (${language})`, async ({ page, request, browser }) => {
    await phone(page);
    const card = table();
    await sit(page, card, language);
    const other = await friend(browser, card, language);
    await addAtTable(page, 42);
    await addAtTable(other, 81);
    await ready(page);
    await openBill(other);
    await expect(lineRows(other)).toHaveCount(2);
    const before = await orders(request);
    await asSent(page, () => soldOut(request, 42));
    await page.getByTestId("send-order").click();
    for (const each of [page, other]) {
      await expect(note(each)).toHaveText(NOTE_SOLD[language]);
      await expect(lineRows(each)).toHaveCount(1);
      await expect(each.getByTestId("checkout-refused")).toHaveCount(0);
    }
    await pictures(page, `table-sold-${language}`, note(page));
    expect(await orders(request)).toBe(before);
    // The next press sends it.
    await toPay(page, { payWith: "at_shop" });
    await details(page);
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });
    expect(await orders(request)).toBe(before + 1);
    await other.context().close();
  });

  test(`at a table whose only dish sells out as it is sent, the sender is told that nothing went (${language})`, async ({ page, request, browser }) => {
    await phone(page);
    const card = table();
    await sit(page, card, language);
    const other = await friend(browser, card, language);
    await addAtTable(page, 42);
    await ready(page);
    await asSent(page, () => soldOut(request, 42));
    await page.getByTestId("send-order").click();
    await expect(note(page)).toHaveText(WORDS[language].only);
    await expect(note(other)).toHaveText(NOTE_SOLD[language]);
    await page.waitForTimeout(1500);
    await expect(note(page)).toBeInViewport();
    await pictures(page, `table-only-${language}`, note(page));
    // Back on sale, it is not put back by itself; the next dish starts a clean order.
    await patch(request, 42, { soldOut: false });
    await page.reload();
    await expect(page.getByTestId("dish-42")).toBeVisible();
    await addAtTable(page, 81);
    await openBill(page);
    await expect(lineRows(page)).toHaveCount(1);
    await expect(page.getByTestId("checkout-refused")).toHaveCount(0);
    await other.context().close();
  });
}

test("at a table, a dish taken off the menu is named as no longer available", async ({ page, request }) => {
  await phone(page);
  await sit(page, table(), "zh");
  await addAtTable(page, 42);
  await addAtTable(page, 81);
  await ready(page);
  await asSent(page, () => offMenu(request, 42));
  await page.getByTestId("send-order").click();
  await expect(note(page)).toHaveText(WORDS.zh.gone);
  await expect(lineRows(page)).toHaveCount(1);
  await pictures(page, "table-off-zh", note(page));
});

test("at a table, a dish with some left and a set short of a dish stay, with their words", async ({ page, request }) => {
  await pro(request);
  await phone(page);
  await sit(page, table());
  await addAtTable(page, 81, 3);
  await ready(page);
  await count(request, 81, 2);
  await page.getByTestId("send-order").click();
  await expect(refused(page)).toHaveText(WORDS.en.left);
  await expect(lineRows(page)).toHaveCount(1);
  await expect(lineRows(page).locator("[data-short]")).toHaveCount(1);
  await lineRows(page).getByRole("button", { name: /[:：] ?81$/ }).first().click();
  await expect(refused(page)).toHaveCount(0);
  await count(request, 81, null);
  // A set whose dish has sold out stays too: only the guest takes it off.
  await page.getByTestId("bill-close").click().catch(() => undefined);
  await page.goto(page.url());
  await addAtTable(page, 100);
  await ready(page);
  await soldOut(request, 25);
  await page.getByTestId("send-order").click();
  await expect(refused(page)).toHaveText(WORDS.en.setSold);
  await expect(lineRows(page)).toHaveCount(2);
});

for (const language of LANGUAGES) {
  test(`at a table where a friend is paying by card, a dish that sells out changes nothing under them (${language})`, async ({ page, request, browser }) => {
    await phone(page);
    const card = table();
    await sit(page, card, language);
    const other = await friend(browser, card, language);
    await addAtTable(page, 42);
    await addAtTable(page, 81);
    await ready(other, "card");
    await other.evaluate(() => void ((window as unknown as { stubStripe: { hold: boolean } }).stubStripe.hold = true));
    const total = (await other.getByTestId("checkout-total").textContent())!;
    await other.getByTestId("send-order").click();
    await expect.poll(async () => (await seen(other)).confirms.length).toBe(1);
    await soldOut(request, 42);
    await page.reload();
    await expect(page.getByTestId("dish-81")).toBeVisible();
    await openBill(page);
    // The shop keeps the cart as it is until the payment is done with: nothing is taken off, and nothing said. The other
    // phone shows it whole, at the total being paid.
    await expect(lineRows(page)).toHaveCount(2);
    await expect(page.getByTestId("checkout-total")).toHaveText(total);
    await expect(page.getByTestId("cart-sending")).toHaveAttribute("data-paying", "true");
    await expect(note(page)).toHaveCount(0);
    await expect(page.getByTestId("set-short")).toHaveCount(0);
    await expect(lineRows(page).locator("[data-short]")).toHaveCount(0);
    await pictures(page, `table-held-${language}`, lineRows(page).first());
    // And the allergens of every dish being paid for, the one now sold out too.
    await page.getByTestId("checkout-next").click();
    await expect(page.getByTestId("allergen-check")).toContainText(language === "en" ? "Soya" : "大豆");
    await expect(page.getByTestId("allergen-check")).toContainText(language === "en" ? "Eggs" : "蛋");
    // The friend's payment is still out, for the total they agreed to, with nothing said to them.
    await expect(other.getByTestId("checkout-total")).toHaveText(total);
    await expect(note(other)).toHaveCount(0);
    await expect(other.getByTestId("checkout-refused")).toHaveCount(0);
    expect((await seen(other)).confirms).toHaveLength(1);
    // Off the menu, the dish cannot be drawn: no total is shown rather than one without it.
    await offMenu(request, 42);
    await page.goto(`/${shop.address}`);
    await expect(page.getByTestId("dish-81")).toBeVisible();
    await expect(page.getByTestId("basket-bar")).toBeVisible();
    await expect(page.getByTestId("basket-total")).toHaveCount(0);
    await openBill(page);
    await expect(lineRows(page)).toHaveCount(1);
    await expect(page.getByTestId("checkout-total")).toHaveText("…");
    await pictures(page, `table-held-off-${language}`, lineRows(page).first());
    await patch(request, 42, { draft: false });
    // And the table's cart at the shop has both its dishes: back on sale, they are there as they were.
    await patch(request, 42, { soldOut: false });
    await page.goto(`/${shop.address}`);
    await expect(page.getByTestId("dish-81")).toBeVisible();
    await openBill(page);
    await expect(lineRows(page)).toHaveCount(2);
    await expect(page.getByTestId("checkout-total")).toHaveText(total);
    await other.context().close();
  });
}

/** A second phone sends the table's order to be paid by card, and the payment is left on its way. */
async function friendPaying(other: Page) {
  await ready(other, "card");
  await other.evaluate(() => void ((window as unknown as { stubStripe: { hold: boolean } }).stubStripe.hold = true));
  await other.getByTestId("send-order").click();
  await expect.poll(async () => (await seen(other)).confirms.length).toBe(1);
}

/**
 * A menu by time of day that is served round the clock: nothing changes, but the menu now names the next moment it might,
 * midnight. Gives back what takes it off again. Part of Dan Pro.
 */
async function roundTheClock(request: APIRequestContext) {
  const { catalog } = await staff<{ catalog: { categories: { id: string }[] } }>(request, "{ catalog { categories { id } } }");
  const hours = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, from: "00:00", to: "24:00" }));
  const { saveTimedMenu } = await staff<{ saveTimedMenu: { menus: { id: string }[] } }>(request, "mutation($i: TimedMenuInput!) { saveTimedMenu(input: $i) { menus { id } } }", {
    i: { nameEn: "All day", hours, categories: [catalog.categories[0].id] },
  });
  return () => staff(request, "mutation($id: String!) { removeTimedMenu(id: $id) { menus { id } } }", { id: saveTimedMenu.menus[0].id });
}

/** The phone's clock passes the moment its menu names and the page is come back to: it reads the menu again, and stays. */
async function menuReadAgain(page: Page) {
  const read = page.waitForResponse((answer) => (answer.request().postData() ?? "").includes("changesAt"));
  await page.evaluate(() => {
    const now = Date.now.bind(Date);
    Date.now = () => now() + 48 * 3_600_000;
    document.dispatchEvent(new Event("visibilitychange"));
    Date.now = now;
  });
  await read;
}

test("at a table where a friend is paying, a phone at the last step says no sum without a dish that has left the menu", async ({ page, request, browser }) => {
  await pro(request);
  const takeMenuOff = await roundTheClock(request);
  await phone(page);
  const card = table();
  await sit(page, card);
  const other = await friend(browser, card);
  await addAtTable(page, 42);
  await addAtTable(page, 81);
  await ready(page, "card");
  await friendPaying(other);
  const pay = page.getByTestId("send-order");
  await expect(pay).toContainText("£");
  // The menu is read again, here with the page.
  await offMenu(request, 42);
  await menuReadAgain(page);
  await expect(page.getByTestId("checkout-total")).toHaveText("…");
  await expect(pay).toBeDisabled();
  await expect(pay).not.toContainText("£");
  await pictures(page, "table-held-pay-en", pay);
  await other.context().close();
  await takeMenuOff();
});

test("at a table where a friend is paying, a dish gone from the menu holds the first step, so that no list of allergens leaves it out", async ({ page, request, browser }) => {
  await phone(page);
  const card = table();
  await sit(page, card);
  const other = await friend(browser, card);
  await addAtTable(page, 42);
  await addAtTable(page, 81);
  await friendPaying(other);
  await openBill(page);
  await expect(page.getByTestId("cart-sending")).toHaveAttribute("data-paying", "true");
  const onward = page.getByTestId("checkout-next");
  await expect(onward).toBeEnabled();
  await offMenu(request, 42);
  await page.reload();
  await expect(lineRows(page)).toHaveCount(1);
  // Whether the bill is still up after that hangs on which came first, the page or the table's cart: opened where it is down.
  const bill = page.getByTestId("bill");
  if ((await bill.getAttribute("data-bill-state")) === "peek") await openBill(page);
  await expect(bill).toHaveAttribute("data-bill-state", "open");
  await expect(page.getByTestId("checkout-total")).toHaveText("…");
  await expect(onward).toBeDisabled();
  await pictures(page, "table-held-first-en", onward);
  await other.context().close();
});

/** From now on this phone cannot read the menu again, as where its connection drops: the menu it has stays as it was. Gives what mends it. */
async function menuStays(page: Page) {
  const drop = (route: Route) => ((route.request().postData() ?? "").includes("query Shop") ? route.abort() : route.fallback());
  await page.route(`${cloud}/graphql**`, drop);
  return () => page.unroute(`${cloud}/graphql**`, drop);
}

const placed = async (request: APIRequestContext) => (await staff<{ orders: { id: string; totalPence: number; lines: { number: number; qty: number }[] }[] }>(request, "{ orders { id totalPence lines { number qty } } }")).orders;
/** The order placed since `before` was read: what it holds, and what it comes to. */
async function sentSince(request: APIRequestContext, before: { id: string }[]) {
  const [order, ...more] = (await placed(request)).filter((entry) => !before.some((old) => old.id === entry.id));
  expect(more).toEqual([]);
  return { dishes: order.lines.map((entry) => `${entry.qty} x ${entry.number}`).sort(), totalPence: order.totalPence };
}

const HIDDEN = {
  en: { beef: "Crispy chilli beef", soya: "Soya", eggs: "Eggs", unshown: "There is a dish on your table’s bill that this page cannot show. Refresh the page.", again: "Your order has changed. Read this and tick it again." },
  zh: { beef: "乾炒脆牛", soya: "大豆", eggs: "蛋", unshown: "同枱訂單有一個項目未能在此頁顯示，請重新整理頁面。", again: "你的訂單已更改，請查看後再次剔選。" },
};

// The cart is what is sent: a guest reads every dish of it, with its allergens, before they send it (DAN-261).
for (const language of LANGUAGES) {
  test(`at a table, a dish this phone's menu still calls sold out is on the bill, in its total and its allergens (${language})`, async ({ page, request, browser }) => {
    const words = HIDDEN[language];
    await phone(page);
    const seat = table();
    await soldOut(request, 42);
    await sit(page, seat, language);
    await expect(card(page, 42).getByText(SOLD_TAG[language], { exact: true })).toBeVisible();
    await menuStays(page);
    // Back on sale, and a friend who sits down now puts it on the table's order.
    await patch(request, 42, { soldOut: false });
    const other = await friend(browser, seat, language);
    await addAtTable(other, 42);
    await addAtTable(page, 81);
    await openBill(page);
    await expect.soft(lineRows(page)).toHaveCount(2);
    await expect.soft(page.getByTestId("checkout-total")).toHaveText("£12.40");
    // It keeps this phone's menu's word for it, and no more of it is added from here.
    const beef = line(page, words.beef);
    await expect.soft(beef.getByTestId("line-sold-out")).toHaveText(SOLD_TAG[language]);
    await expect.soft(beef.getByRole("button", { name: /[:：] ?42$/ }).last()).toBeDisabled();
    await pictures(page, `table-stale-${language}`, lineRows(page).first());
    await page.getByTestId("checkout-next").click();
    for (const each of [words.soya, words.eggs]) await expect.soft(page.getByTestId("allergen-check")).toContainText(each);
    const before = await placed(request);
    await toPay(page, { payWith: "at_shop" });
    await details(page);
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });
    expect(await sentSince(request, before)).toEqual({ dishes: ["1 x 42", "1 x 81"], totalPence: 1240 });
    await other.context().close();
  });
}

test("at a table, the menu is read again where the cart has a dish it calls sold out, and the dish is as any other", async ({ page, request, browser }) => {
  await phone(page);
  const seat = table();
  await soldOut(request, 42);
  await sit(page, seat);
  await expect(card(page, 42).getByText("Sold out", { exact: true })).toBeVisible();
  await patch(request, 42, { soldOut: false });
  const other = await friend(browser, seat);
  await addAtTable(other, 42);
  await openBill(page);
  await expect(lineRows(page)).toHaveCount(1);
  await expect(page.getByTestId("line-sold-out")).toHaveCount(0);
  await expect(lineRows(page).getByRole("button", { name: "Add: 42" })).toBeEnabled();
  await other.context().close();
});

test("at a table, while a dish of the cart is not on this phone's menu nothing can be sent, and Continue reads the menu again", async ({ page, request, browser }) => {
  await phone(page);
  const seat = table();
  await offMenu(request, 13);
  await sit(page, seat);
  await expect(page.getByTestId("dish-81")).toBeVisible();
  await expect(page.getByTestId("dish-13")).toHaveCount(0);
  await addAtTable(page, 81);
  await ready(page);
  const mend = await menuStays(page);
  // Put on the menu since, and a friend adds it while this phone is about to send.
  await patch(request, 13, { draft: false });
  const other = await friend(browser, seat);
  await addAtTable(other, 13);
  await expect(step(page)).toHaveAttribute("data-step", "order");
  await expect(page.getByTestId("unshown")).toHaveText(HIDDEN.en.unshown);
  await expect(page.getByTestId("checkout-total")).toHaveText("…");
  await expect(page.getByTestId("send-order")).toHaveCount(0);
  await pictures(page, "table-unshown-en", page.getByTestId("unshown"));
  const before = await placed(request);
  await page.getByTestId("checkout-next").click();
  await expect(step(page)).toHaveAttribute("data-step", "order");
  // Read again, the dish is there, and the order goes with it.
  await mend();
  await page.getByTestId("checkout-next").click();
  await expect(page.getByTestId("unshown")).toHaveCount(0);
  await expect(lineRows(page)).toHaveCount(2);
  await expect(page.getByTestId("checkout-total")).toHaveText("£7.40");
  await toPay(page, { payWith: "at_shop" });
  await details(page);
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });
  expect(await sentSince(request, before)).toEqual({ dishes: ["1 x 13", "1 x 81"], totalPence: 740 });
  await other.context().close();
});

test("at a table whose only dish is not on this phone's menu, the bill is not said to be empty", async ({ page, request, browser }) => {
  await phone(page);
  const seat = table();
  await offMenu(request, 13);
  await sit(page, seat, "zh");
  await expect(page.getByTestId("dish-13")).toHaveCount(0);
  const mend = await menuStays(page);
  await patch(request, 13, { draft: false });
  const other = await friend(browser, seat, "zh");
  await addAtTable(other, 13);
  await expect(page.getByTestId("basket-bar")).toBeVisible();
  await expect(page.getByTestId("basket-total")).toHaveCount(0);
  await openBill(page);
  await expect(page.getByTestId("unshown")).toHaveText(HIDDEN.zh.unshown);
  await expect(page.getByTestId("bill-empty")).toHaveCount(0);
  await expect(page.getByTestId("checkout-total")).toHaveText("…");
  await pictures(page, "table-unshown-zh", page.getByTestId("unshown"));
  await mend();
  await page.getByTestId("checkout-next").click();
  await expect(lineRows(page)).toHaveCount(1);
  await expect(page.getByTestId("unshown")).toHaveCount(0);
  await other.context().close();
});

// What a guest ticked was ticked without a dish their page could not show (DAN-211, text 81).
for (const [was, language] of [["off the menu", "en"], ["off the menu", "zh"], ["sold out", "en"]] as const) {
  test(`at a table, a dish that was ${was} when this phone read the menu appears by itself, and what was ticked comes off (${language})`, async ({ page, request, browser }) => {
    await phone(page);
    const seat = table();
    if (was === "sold out") await soldOut(request, 13);
    else await offMenu(request, 13);
    await sit(page, seat, language);
    await addAtTable(page, 81);
    await openBill(page);
    await toCheck(page);
    await expect(page.getByTestId("allergen-confirm")).toBeChecked();
    // Back since this phone read it, and a friend adds it. The soup lists no allergen: the list is as it was.
    await patch(request, 13, { draft: false, soldOut: false });
    const other = await friend(browser, seat, language);
    await addAtTable(other, 13);
    await expect(page.getByTestId("confirm-problem")).toHaveText(HIDDEN[language].again);
    await expect(page.getByTestId("allergen-confirm")).not.toBeChecked();
    await expect(step(page)).toHaveAttribute("data-step", "check");
    await expect(page.getByTestId("unshown")).toHaveCount(0);
    await page.getByTestId("allergen-confirm").check();
    await expect(page.getByTestId("confirm-problem")).toHaveCount(0);
    const before = await placed(request);
    await page.getByTestId("pay-at_shop").click();
    await details(page);
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });
    expect(await sentSince(request, before)).toEqual({ dishes: ["1 x 13", "1 x 81"], totalPence: 740 });
    await other.context().close();
  });
}

// Less is on the order than was read: the tick stays (DAN-211, text 81).
test("at a table, a dish that sells out under an open bill comes off and what was ticked stays", async ({ page, request, browser }) => {
  await phone(page);
  const seat = table();
  await sit(page, seat);
  const other = await friend(browser, seat);
  await addAtTable(page, 81);
  await addAtTable(page, 13);
  await openBill(page);
  await toCheck(page);
  await soldOut(request, 13);
  // The friend's phone reads the table, and the shop takes the dish off the cart.
  await other.reload();
  await expect(note(page)).toContainText("13");
  await expect(page.getByTestId("allergen-confirm")).toBeChecked();
  await expect(page.getByTestId("confirm-problem")).toHaveCount(0);
  await expect(step(page)).toHaveAttribute("data-step", "check");
  await other.context().close();
});

test("a table on a cloud that does not say why: its cart still comes, and the channel is asked again without", async ({ page }) => {
  await phone(page);
  const unknown = { message: 'Unknown field "reason" on type "TableCartTakenOff".' };
  const asked: boolean[] = [];
  await page.route(`${cloud}/graphql**`, (route) =>
    (route.request().postData() ?? "").includes("nameZh reason }") ? route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: { data: null, errors: [unknown] } }) : route.fallback(),
  );
  await page.routeWebSocket(/\/graphql\/ws/, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      const text = String(message);
      if (text.includes("subscription Table(")) asked.push(text.includes("nameZh reason }"));
      if (text.includes("nameZh reason }")) socket.send(JSON.stringify({ type: "error", id: "1", payload: [unknown] }));
      else server.send(message);
    });
  });
  await sit(page, table());
  await addAtTable(page, 81);
  await openBill(page);
  await expect(lineRows(page)).toHaveCount(1);
  // Asked with it once; from then on without, however often the channel is opened again.
  expect(asked.length).toBeGreaterThan(1);
  expect(asked.map((withReason, at) => withReason === (at === 0))).not.toContain(false);
});

/** The menu's search, with these words. */
async function search(page: Page, words: string) {
  if (!(await page.getByTestId("menu-search").count())) await page.getByTestId("menu-search-open").click();
  await page.getByTestId("menu-search").fill(words);
}
const card = (page: Page, number: number) => page.getByTestId(`dish-${number}`);
const addable = (page: Page, number: number) => card(page, number).getByRole("button", { name: new RegExp(`^(Add: |加入.*)${number} `) });
const SOLD_TAG = { en: "Sold out", zh: "沽清" } as const;

for (const language of LANGUAGES) {
  test(`a set meal with a sold-out dish is shown as sold out, and is on sale again by itself when the dish is back (${language})`, async ({ page, request }) => {
    await phone(page);
    await menu(page, language);
    await soldOut(request, 25);
    await page.reload();
    await expect(card(page, 100).getByText(SOLD_TAG[language], { exact: true })).toBeVisible();
    await expect(addable(page, 100)).toHaveCount(0);
    await pictures(page, `set-shown-menu-${language}`, card(page, 100));
    // Its sheet, and the search.
    await card(page, 100).getByRole("button").first().click();
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByText(SOLD_TAG[language], { exact: true }).first()).toBeVisible();
    await expect(sheet.getByRole("button", { name: /£12\.50/ })).toHaveCount(0);
    await pictures(page, `set-shown-sheet-${language}`, sheet);
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await search(page, language === "en" ? "set meal" : "套餐");
    await expect(card(page, 100).getByText(SOLD_TAG[language], { exact: true })).toBeVisible();
    await expect(addable(page, 100)).toHaveCount(0);
    await patch(request, 25, { soldOut: false });
    await page.reload();
    await expect(addable(page, 100)).toHaveCount(1);
    await expect(card(page, 100).getByText(SOLD_TAG[language], { exact: true })).toHaveCount(0);
  });

  test(`on step 1, a set meal with a sold-out dish says so and goes no further until it is off, or the dish is back (${language})`, async ({ page, request }) => {
    await phone(page);
    await menu(page, language);
    await add(page, 100);
    await add(page, 11);
    await soldOut(request, 25);
    await page.reload();
    await openBill(page);
    const words = page.getByTestId("set-short").getByRole("alert");
    await expect(words).toHaveText(WORDS[language].setSold);
    await expect(lineRows(page)).toHaveCount(2);
    // It cannot be made, so it can be taken off and no more of it added.
    await expect(lineRows(page).getByRole("button", { name: /[:：] ?100$/ }).first()).toBeEnabled();
    await expect(lineRows(page).getByRole("button", { name: /[:：] ?100$/ }).last()).toBeDisabled();
    await expect(lineRows(page).getByRole("button", { name: /[:：] ?11$/ }).last()).toBeEnabled();
    await pictures(page, `set-step1-${language}`, words);
    // The reading this press asks for is answered first: one that came after the dish was back would take the words away early.
    const read = page.waitForResponse((response) => (response.request().postData() ?? "").includes("query Shop"));
    await page.getByTestId("checkout-next").click();
    await read;
    await expect(step(page)).toHaveAttribute("data-step", "order");
    // Back on sale meanwhile: going on asks for the menu again, and the words go.
    await patch(request, 25, { soldOut: false });
    await page.getByTestId("checkout-next").click();
    await expect(page.getByTestId("set-short")).toHaveCount(0);
    await page.getByTestId("checkout-next").click();
    await expect(step(page)).toHaveAttribute("data-step", "check");
  });
}

test("a set meal with a dish off the menu is shown as sold out, and says at step 1 that it cannot be made", async ({ page, request }) => {
  await phone(page);
  await menu(page);
  await add(page, 100);
  await offMenu(request, 25);
  await page.reload();
  await expect(card(page, 100).getByText("Sold out", { exact: true })).toBeVisible();
  // The one on the order is said on the card too, which has no buttons for it now.
  await expect(card(page, 100).getByTestId("in-order-100")).toBeVisible();
  await openBill(page);
  await expect(page.getByTestId("set-short").getByRole("alert")).toHaveText(WORDS.en.setOff);
  await lineRows(page).getByRole("button", { name: /[:：] ?100$/ }).first().click();
  await expect(lineRows(page)).toHaveCount(0);
});

test("a set meal short of a dish is not offered to be ordered again", async ({ page, request }) => {
  await phone(page);
  await sit(page, table());
  await addAtTable(page, 100);
  await ready(page);
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });
  await page.goto(`/${shop.address}`);
  await expect(page.getByTestId("order-again")).toContainText("Set meal for one");
  await soldOut(request, 25);
  await page.reload();
  await expect(card(page, 100).getByText("Sold out", { exact: true })).toBeVisible();
  await expect(page.getByTestId("order-again")).toHaveCount(0);
});

test("a cloud that does not say which sets are short: the menu loads as before", async ({ page, request }) => {
  await phone(page);
  await page.route(`${cloud}/graphql**`, (route) =>
    (route.request().postData() ?? "").includes("shortSets {")
      ? route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: { data: null, errors: [{ message: 'Unknown field "shortSets" on type "Catalog".' }] } })
      : route.fallback(),
  );
  await soldOut(request, 25);
  await menu(page);
  await expect(addable(page, 100)).toHaveCount(1);
});

test("a set meal refused as it is sent says so no longer once its dish is back", async ({ page, request }) => {
  await phone(page);
  await menu(page);
  await add(page, 100);
  await ready(page);
  await soldOut(request, 25);
  await page.getByTestId("send-order").click();
  await expect(step(page)).toHaveAttribute("data-step", "order");
  await expect(refused(page)).toHaveText(WORDS.en.setSold);
  await patch(request, 25, { soldOut: false });
  // Going on asks for the menu again: it marks the set no longer.
  await page.getByTestId("checkout-next").click();
  await expect(lineRows(page).locator("[data-short]")).toHaveCount(0);
  await expect(page.getByText(WORDS.en.setSold)).toHaveCount(0);
  await page.getByTestId("checkout-next").click();
  await expect(step(page)).toHaveAttribute("data-step", "check");
});

test("where the shop works the bill out, going on asks for the price again, and a set whose dish is back is priced", async ({ page, request }) => {
  await phone(page);
  const CHARGES = "mutation($a: [AddonInput!]!) { updateAddons(addons: $a) { id } }";
  await staff(request, CHARGES, { a: [{ id: "bag", nameEn: "Carrier bag", nameZh: "膠袋", scope: "bill", level: "bill", targets: [], kind: "fixed", value: 20, auto: true, required: true }] });
  try {
    await menu(page);
    await add(page, 100);
    await soldOut(request, 25);
    await openBill(page);
    await expect(page.getByTestId("price-failed").getByRole("alert")).toHaveText(WORDS.en.setSold);
    await patch(request, 25, { soldOut: false });
    await page.getByTestId("checkout-next").click();
    await expect(page.getByText(WORDS.en.setSold)).toHaveCount(0);
    await expect(page.getByTestId("price-failed")).toHaveCount(0);
    await page.getByTestId("checkout-next").click();
    await expect(step(page)).toHaveAttribute("data-step", "check");
  } finally {
    await staff(request, CHARGES, { a: [] });
  }
});

for (const language of LANGUAGES) {
  test(`the only dish of an order sells out as it is sent: the next bill says nothing of it, with no reload (${language})`, async ({ page, request }) => {
    await phone(page);
    await menu(page, language);
    await add(page, 42);
    await ready(page);
    await soldOut(request, 42);
    await page.getByTestId("send-order").click();
    await expect(page.locator('[data-testid="bill"]')).toHaveAttribute("data-bill-state", "away");
    await expect(note(page)).toHaveText(WORDS[language].only);
    // The note is left as it is, and another dish taken: its bill is a new one.
    await add(page, 81);
    await openBill(page);
    await expect(lineRows(page)).toHaveCount(1);
    await expect(note(page)).toHaveCount(0);
    await pictures(page, `next-bill-${language}`, step(page));
    // Over the menu it stays until it is closed.
    await page.getByTestId("bill-close").click();
    await expect(note(page)).toHaveText(WORDS[language].only);
    // The rice sells out too as it is sent alone: it is what did not go, and the beef is said beside it.
    await ready(page);
    await soldOut(request, 81);
    await page.getByTestId("send-order").click();
    // The bill has gone down again, and the note is the one over the menu.
    await expect(page.locator('[data-testid="bill"]')).toHaveAttribute("data-bill-state", "away");
    await expect(note(page)).toHaveText(
      language === "en"
        ? "81 Egg fried rice has just sold out, so your order was not sent. Choose something else. Just sold out, so taken off your order: 42 Crispy chilli beef."
        : "81 蛋炒飯剛剛沽清，訂單未有送出。請選擇其他項目。剛剛沽清，已從你的訂單移除：42 乾炒脆牛。",
    );
    // As the bill goes down the note is drawn over the menu afresh.
    await page.waitForTimeout(1500);
    await pictures(page, `only-more-${language}`, note(page));
  });

  test(`at a table, the sender is told that nothing went although another dish went before, or the note of this one was closed (${language})`, async ({ page, request }) => {
    await phone(page);
    await sit(page, table(), language);
    const close = () => page.getByTestId("taken-off-close").click();
    const sendAlone = async (number: number) => {
      await ready(page);
      await asSent(page, () => soldOut(request, number));
      await page.getByTestId("send-order").click();
    };
    // Rice goes first, and the order has only the beef when it is sent.
    await addAtTable(page, 81);
    await soldOut(request, 81);
    await addAtTable(page, 42);
    await expect(note(page)).toContainText("81");
    await sendAlone(42);
    await expect(page.locator('[data-testid="bill"]')).toHaveAttribute("data-bill-state", "away");
    await expect(note(page)).toContainText(WORDS[language].only);
    // As the bill goes down the note is drawn over the menu afresh.
    await page.waitForTimeout(1500);
    await pictures(page, `table-only-more-${language}`, note(page));
    await close();
    await expect(note(page)).toHaveCount(0);
    // The beef is back, as the menu says when it is read after another refusal, and goes again the same way.
    await patch(request, 42, { soldOut: false });
    await addAtTable(page, 13);
    await sendAlone(13);
    await expect(note(page)).toContainText("13");
    await close();
    await addAtTable(page, 42);
    await sendAlone(42);
    await expect(note(page)).toContainText(WORDS[language].only);
  });

  test(`at a table, nothing is said to have been unsent once the table has ordered something else (${language})`, async ({ page, request, browser }) => {
    await phone(page);
    const card = table();
    await sit(page, card, language);
    const other = await friend(browser, card, language);
    await addAtTable(page, 42);
    await ready(page);
    await asSent(page, () => soldOut(request, 42));
    await page.getByTestId("send-order").click();
    await expect(note(page)).toHaveText(WORDS[language].only);
    // A friend takes something else and sends it; this phone sends nothing.
    await addAtTable(other, 81);
    await ready(other);
    await other.getByTestId("send-order").click();
    await expect(other.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });
    // The same dish again, on the friend's order, and it sells out under it.
    await patch(request, 42, { soldOut: false });
    await other.goto(`/${shop.address}`);
    await expect(other.getByTestId("dish-42")).toBeVisible();
    await addAtTable(other, 42);
    await addAtTable(other, 13);
    await soldOut(request, 42);
    await addAtTable(other, 13);
    await expect(note(page)).toHaveText(NOTE_SOLD[language]);
    await other.context().close();
  });

  test(`at a table, the sender is told that nothing went where the dish was off the cart before the order arrived (${language})`, async ({ page, request, browser }) => {
    await phone(page);
    const card = table();
    await sit(page, card, language);
    const other = await friend(browser, card, language);
    // Both dishes have come off before, as the friend's phone read the table, and the note about them was read and closed.
    await addAtTable(page, 81);
    await soldOut(request, 81);
    await addAtTable(page, 42);
    await soldOut(request, 42);
    await other.reload();
    await expect(note(page)).toContainText("42");
    await page.getByTestId("taken-off-close").click();
    // Back on sale and put on again: this phone's menu, not read again since, never showed it sold out.
    await patch(request, 42, { soldOut: false });
    await other.reload();
    await addAtTable(page, 42);
    const before = await orders(request);
    await ready(page);
    await readFirst(page, other, request, 42);
    await page.getByTestId("send-order").click();
    await expect(page.locator('[data-testid="bill"]')).toHaveAttribute("data-bill-state", "away");
    await expect(note(page)).toContainText(WORDS[language].only);
    // The menu is read again, and marks it.
    await expect(page.getByTestId("dish-42").getByText(SOLD_TAG[language], { exact: true })).toBeVisible();
    expect(await orders(request)).toBe(before);
    await other.context().close();
  });
}

test("at a table beside the menu, the emptied bill says that nothing went, and not that somebody changed the order", async ({ page, request, browser }) => {
  await phone(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  const card = table();
  await sit(page, card);
  const other = await friend(browser, card);
  await addAtTable(page, 42);
  await toPay(page, { payWith: "at_shop" });
  await details(page);
  await readFirst(page, other, request, 42);
  await page.getByTestId("send-order").click();
  const empty = page.getByTestId("bill-empty");
  await expect(empty.getByTestId("taken-off")).toHaveText(WORDS.en.only);
  await expect(empty.getByRole("alert")).toHaveCount(1);
  await other.context().close();
});

test("a dish taken off the menu between two visits comes off the order on the next, and does not come back by itself", async ({ page, request }) => {
  await phone(page);
  await menu(page);
  await add(page, 42);
  await add(page, 81);
  await offMenu(request, 42);
  await page.reload();
  // The menu has its name no longer: it is named as the order kept it (DAN-279).
  await expect(note(page)).toHaveText("No longer available, so taken off your order: 42 Crispy chilli beef.");
  await expect.poll(() => kept(page)).toEqual([81]);
  await patch(request, 42, { draft: false });
  await page.reload();
  await expect(page.getByTestId("dish-42")).toBeVisible();
  await openBill(page);
  await expect(lineRows(page)).toHaveCount(1);
  await expect(line(page, "Egg fried rice")).toHaveCount(1);
});

test("a wallet's sheet is told that the order was refused at once, however long the menu takes to be read", async ({ page, request }) => {
  await phone(page, { wallet: "googlePay" });
  let slow: (() => void) | null = null;
  const read = new Promise<void>((done) => void (slow = done));
  let holding = false;
  // The cloud's own answer, only late: the reading of the menu after the refusal.
  await page.route(`${cloud}/graphql**`, async (route) => {
    if (holding && (route.request().postData() ?? "").includes("catalog {")) await read;
    await route.fallback();
  });
  await menu(page);
  await add(page, 42);
  await add(page, 81);
  await ready(page, "card");
  await soldOut(request, 42);
  holding = true;
  await page.getByRole("button", { name: "Stand-in wallet" }).click();
  await expect.poll(async () => (await seen(page)).wallet).toEqual(["opened", "failed"]);
  slow!();
  await expect(note(page)).toHaveText("Just sold out, so taken off your order: 42 Crispy chilli beef.");
});

// Uber is parked (DAN-89): the cloud prices no delivery, and there is no stand-in for Uber. So, for this test alone, the
// cloud's answer is stood in for as to two things: that this shop's deliveries are priced, and the price's refusal. Every
// other call goes to the test cloud.
test("the refusal of a delivery's price goes with the set it was about", async ({ page, request }) => {
  await phone(page);
  let prices = 0;
  await page.route(`${cloud}/graphql**`, async (route) => {
    const body = route.request().postData() ?? "";
    if (body.includes("deliveryQuote(")) {
      prices += 1;
      return route.fulfill({
        headers: { "access-control-allow-origin": "*" },
        json: { data: null, errors: [{ message: "Sold out.", extensions: { code: "sold_out", item: 100, short: 25, left: 0 } }] },
      });
    }
    if (!body.includes("query Shop")) return route.fallback();
    const answer = await route.fetch({ headers: { ...route.request().headers(), origin: new URL(page.url()).origin, "do-connecting-ip": "10.119.252.1" } });
    const json = (await answer.json()) as { data: { shop: { ordering: Record<string, unknown> } } };
    Object.assign(json.data.shop.ordering, { delivery: true, deliveryQuoted: true });
    await route.fulfill({ response: answer, json });
  });
  await menu(page);
  await add(page, 100);
  await add(page, 13);
  await openBill(page);
  await page.getByTestId("way-delivery").check();
  await toCheck(page);
  await page.getByTestId("pay-card").click();
  await page.locator("#address").fill("1 High Street");
  await page.locator("#postcode").fill("M1 2AB");
  await page.getByLabel("Phone number").fill("07700 900123");
  await soldOut(request, 25);
  await page.getByTestId("get-quote").click();
  // The set cannot be made: the bill is back at its dishes, where it comes off.
  await expect(step(page)).toHaveAttribute("data-step", "order");
  await expect(page.getByTestId("set-short").getByRole("alert")).toHaveText(WORDS.en.setSold);
  expect(prices).toBe(1);
  await lineRows(page).getByRole("button", { name: /[:：] ?100$/ }).first().click();
  await expect(lineRows(page)).toHaveCount(1);
  await toCheck(page);
  await page.getByTestId("pay-card").click();
  await expect(page.getByTestId("get-quote")).toBeVisible();
  await expect(page.getByTestId("delivery-quote").getByRole("alert")).toHaveCount(0);
});
