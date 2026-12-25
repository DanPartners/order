import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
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
  await request.dispose();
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
    await lineRows(page).getByRole("button", { name: /: 81$/ }).first().click();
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
    await lineRows(page).getByRole("button", { name: /: 100$/ }).first().click();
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
  await lineRows(page).getByRole("button", { name: /: 81$/ }).first().click();
  // The sets alone still want three: said still, at once, with their line marked.
  await expect(refused(page)).toHaveText(WORDS.en.left);
  await expect(lineRows(page).locator("[data-short]")).toHaveCount(1);
  await lineRows(page).getByRole("button", { name: /: 100$/ }).first().click();
  await expect(refused(page)).toHaveCount(0);
  await toPay(page, { payWith: "at_shop" });
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });
  expect(sent.orders).toBe(2);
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
