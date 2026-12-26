import { expect, test, type Browser, type Page, type Route } from "@playwright/test";
import { toPay } from "./checkout";
import { cloud, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";

/**
 * A restaurant's own Wi-Fi (DAN-260): all its phones share one address, and
 * the cloud counts by address. What a phone reads when the cloud says there
 * are too many, and how a phone keeps from asking more than it needs to. The
 * cloud's limits are too high to reach in a test, so its refusal is stood in
 * for (`refuse`); everything else is the real cloud.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.describe.configure({ timeout: 120_000 });

const SMALL = { width: 320, height: 568 };
const SAVE = "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }";
const SERVICE = { id: "service", nameEn: "Service charge", nameZh: "服務費", level: "bill", kind: "percent", value: 1000, auto: true, required: true };
type Language = "en" | "zh";

let shop: CloudShop;
/** The card of each table, the first for table 1. */
let cards: string[];
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "wifi");
  await owner(request, shop.token, SAVE, { s: { ...serving("table"), collection: true } });
  // With a charge of its own, the shop works out each bill (`quote`).
  await owner(request, shop.token, "mutation($a: [AddonInput!]!) { updateAddons(addons: $a) { id } }", { a: [SERVICE] });
  const tables = [1, 2, 3, 4, 5, 6].map((n) => ({ id: `twifi${Date.now()}${n}`, name: String(n), areaId: null }));
  await owner(request, shop.token, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id } } }", { p: { areas: [], tables } });
  const { tableCodes } = await owner<{ tableCodes: { tableId: string; code: string }[] }>(request, shop.token, "{ tableCodes { tableId code } }");
  cards = tables.map((table) => tableCodes.find((entry) => entry.tableId === table.id)!.code);
  await request.dispose();
});

/** The calls a test looks at, by what stands in each. */
const CALLS = { join: "joinTable(", menu: "deliveryQuoted", quote: "quote(input" } as const;
type Call = keyof typeof CALLS;

/**
 * This phone's network, on an address of its own: how often it has asked for
 * each thing, and which of them the cloud refuses. The limit on all requests
 * answers with HTTP 429, and a limit of one call's own with 200: the same code.
 */
async function network(page: Page) {
  const caller = `10.117.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  const net = { asked: { join: 0, menu: 0, quote: 0 } as Record<Call, number>, refuse: {} as Partial<Record<Call, { code: string; status: number }>>, variables: [] as unknown[] };
  await page.route(`${cloud}/graphql**`, (route: Route) => {
    const body = route.request().postData() ?? "";
    const query = body ? String((JSON.parse(body) as { query: string }).query) : "";
    const which = (Object.keys(CALLS) as Call[]).find((name) => query.includes(CALLS[name]));
    if (which) {
      net.asked[which] += 1;
      if (which === "join") net.variables.push((JSON.parse(body) as { variables: unknown }).variables);
      const no = net.refuse[which];
      if (no)
        return route.fulfill({
          status: no.status,
          headers: { "access-control-allow-origin": "*" },
          json: { data: null, errors: [{ message: "Too many requests. Wait a minute and try again.", extensions: { code: no.code } }] },
        });
    }
    return route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } });
  });
  await standInStripe(page);
  await page.setViewportSize(SMALL);
  return net;
}
const LIMIT = { code: "rate_limited", status: 429 };

const add = (page: Page, number: number) => page.getByRole("button", { name: new RegExp(`^(Add: |加入.*)${number} `) }).first().click();
const chinese = (page: Page) => page.getByRole("button", { name: "中文", exact: true }).first().click();
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth);

const WIFI = {
  en: "Too many phones on this Wi-Fi just now. Try again in a few minutes, or use mobile data.",
  zh: "這個 Wi-Fi 現時太多手機連線。請過幾分鐘再試，或改用手機數據。",
};
const PRICE = {
  en: "We cannot work out the total just now. Try again in a few minutes, switch to mobile data, or order with our staff.",
  zh: "暫時未能計算總額。請過幾分鐘再試、改用手機數據，或向員工點餐。",
};
const RETRY = { en: "Try again", zh: "再試一次" };

for (const [language, table] of [["en", 1], ["zh", 2]] as [Language, number][]) {
  test(`a first scan refused for its Wi-Fi says so on the menu, and Try again tries the same table (${language})`, async ({ page }) => {
    const net = await network(page);
    net.refuse.join = { code: "rate_limited", status: 200 };
    await page.goto(`/${shop.address}/t/${cards[table - 1]}`);
    const notice = page.getByTestId("table-notice");
    await expect(notice).toBeVisible();
    if (language === "zh") await chinese(page);
    await expect(notice).toContainText(WIFI[language]);
    const retry = notice.getByRole("button", { name: RETRY[language], exact: true });
    expect((await retry.boundingBox())!.height).toBeGreaterThanOrEqual(43.9);
    expect(await wide(page)).toBeLessThanOrEqual(320);
    // Where the two buttons stand side by side, they do not touch.
    const [one, other] = [(await retry.boundingBox())!, (await notice.getByTestId("table-notice-collection").boundingBox())!];
    expect(Math.max(other.x - (one.x + one.width), other.y - (one.y + one.height))).toBeGreaterThanOrEqual(8);
    await page.screenshot({ path: test.info().outputPath("scan-refused.png") });

    // Refused once more, by the limit on all requests, then after a reload, and the card's code is still there to try.
    net.refuse.join = LIMIT;
    await retry.click();
    await expect.poll(() => net.asked.join).toBe(2);
    await expect(notice).toContainText(WIFI[language]);
    await page.reload();
    await expect(notice).toContainText(WIFI[language]);
    delete net.refuse.join;
    await retry.click();
    await expect(page.getByTestId("ordering-for")).toContainText(String(table));
    await expect(page).toHaveURL(/\?t=.*&k=/);
    await expect(notice).toHaveCount(0);
    expect(net.variables).toEqual(Array.from({ length: net.asked.join }, () => ({ code: cards[table - 1] })));
  });

  test(`a menu refused for its Wi-Fi says so, and Try again brings it (${language})`, async ({ page }) => {
    const net = await network(page);
    net.refuse.menu = LIMIT;
    await page.goto(`/${shop.address}`);
    const problem = page.getByTestId("shop-error");
    await expect(problem).toBeVisible();
    if (language === "zh") await chinese(page);
    await expect(problem).toContainText(WIFI[language]);
    await page.screenshot({ path: test.info().outputPath("menu-refused.png") });
    delete net.refuse.menu;
    await problem.getByRole("button", { name: RETRY[language], exact: true }).click();
    await expect(page.getByRole("heading", { name: /Rice|飯/ }).first()).toBeVisible();
  });

  test(`a total refused for its Wi-Fi says what to do instead, and Try again works it out (${language})`, async ({ page }) => {
    const net = await network(page);
    net.refuse.quote = { code: "rate_limited", status: 200 };
    await page.goto(`/${shop.address}`);
    if (language === "zh") await chinese(page);
    await add(page, 81);
    await page.getByTestId("basket-bar").click();
    const failed = page.getByTestId("price-failed");
    await expect(failed).toContainText(PRICE[language]);
    await expect(page.getByTestId("checkout-total")).toHaveText("…");
    await failed.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    expect(await wide(page)).toBeLessThanOrEqual(320);
    await page.screenshot({ path: test.info().outputPath("total-refused.png") });
    delete net.refuse.quote;
    await failed.getByRole("button", { name: RETRY[language], exact: true }).click();
    await expect(page.getByTestId("checkout-total")).toHaveText("£4.29");
    await expect(failed).toHaveCount(0);
  });
}

/** Somebody else at the same table, on a phone of their own. */
async function friend(browser: Browser, table: number) {
  const page = await (await browser.newContext()).newPage();
  const net = await network(page);
  await page.goto(`/${shop.address}/t/${cards[table - 1]}`);
  await expect(page.getByTestId("ordering-for")).toContainText(String(table));
  return { page, net };
}

test("a phone asks for the price only while its own bill is up, whatever is put on the table's bill", async ({ page, browser }) => {
  const net = await network(page);
  await page.goto(`/${shop.address}/t/${cards[2]}`);
  await expect(page.getByTestId("ordering-for")).toContainText("3");
  const ben = await friend(browser, 3);
  await add(ben.page, 81);
  await expect(page.getByTestId("basket-bar")).toBeVisible();
  await add(page, 2);
  await add(ben.page, 81);
  await page.waitForTimeout(1200);
  expect(net.asked.quote).toBe(0);
  expect(ben.net.asked.quote).toBe(0);

  await page.getByTestId("basket-bar").click();
  await expect(page.getByTestId("checkout-total")).toHaveText("£13.20");
  expect(net.asked.quote).toBe(1);
  // Up, it follows what a friend adds, and goes on to pay on the new sum.
  await add(ben.page, 81);
  await expect(page.getByTestId("checkout-total")).toHaveText("£17.49");
  await toPay(page);
  await expect(page.getByTestId("send-order")).toContainText("£17.49");
  // Put down, it asks no more.
  await page.getByTestId("bill-close").click();
  await page.waitForTimeout(600);
  const before = net.asked.quote;
  await add(ben.page, 2);
  await page.waitForTimeout(1200);
  expect(net.asked.quote).toBe(before);
  await page.getByTestId("basket-bar").click();
  await expect(page.getByTestId("checkout-total")).toHaveText("£22.11");
  await ben.page.context().close();
});

test("a phone waiting for its table asks every 30 seconds for ten minutes, then once a minute, and sits down when staff open it", async ({ page }) => {
  await page.clock.install();
  const net = await network(page);
  net.refuse.join = { code: "table_not_open", status: 200 };
  await page.goto(`/${shop.address}/t/${cards[3]}`);
  await expect(page.getByTestId("table-waiting")).toBeVisible();
  const during = async (minutes: number) => {
    const from = net.asked.join;
    for (let i = 0; i < minutes * 6; i += 1) {
      await page.clock.runFor(10_000);
      // The answer comes in the real time, and the next wait starts from it.
      await page.waitForTimeout(25);
    }
    return net.asked.join - from;
  };
  const first = await during(9);
  expect(first).toBeGreaterThanOrEqual(16);
  expect(first).toBeLessThanOrEqual(18);
  await during(2);
  const later = await during(10);
  expect(later).toBeGreaterThanOrEqual(8);
  expect(later).toBeLessThanOrEqual(10);
  // A busy Wi-Fi is waited out as well.
  net.refuse.join = LIMIT;
  await during(2);
  await expect(page.getByTestId("table-waiting")).toBeVisible();
  // Staff open the table: in within a minute.
  delete net.refuse.join;
  await page.clock.runFor(61_000);
  await expect(page.getByTestId("ordering-for")).toContainText("4");
});
