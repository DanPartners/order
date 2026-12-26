import { expect, test, type Page, type Route } from "@playwright/test";
import { cloud, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";

/*
 * A guest at a table is told every time a dish was not added or a change was refused (DAN-279), at the foot of the
 * screen, with or without a bill. Signal is cut and answers are held back on the page's own clock, against the real cloud.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.use({ viewport: { width: 320, height: 568 } });

const LANGUAGES = ["en", "zh"] as const;
type Language = (typeof LANGUAGES)[number];
const NOT_ADDED = { en: "Egg fried rice was not added. Check your connection and press + again.", zh: "蛋炒飯未能加入。請檢查網絡，再按一次 +。" };
const CHANGED = { en: "Someone at your table changed the order. Check it and try again.", zh: "同枱有人更改了訂單。請查看後再試。" };

let shop: CloudShop;
let cards: string[];
let used = 0;

test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "weakwifi");
  await owner(request, shop.token, "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", { s: serving("table") });
  const tables = Array.from({ length: 16 }, (_, at) => ({ id: `tweak${Date.now()}${at}`, name: String(at + 1), areaId: null }));
  await owner(request, shop.token, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id } } }", { p: { areas: [], tables } });
  const { tableCodes } = await owner<{ tableCodes: { tableId: string; code: string }[] }>(request, shop.token, "{ tableCodes { tableId code } }");
  cards = tables.map((table) => tableCodes.find((entry) => entry.tableId === table.id)!.code);
  await request.dispose();
});

/** A card nobody has sat down at, and on a worker started afresh one from further along. */
const card = () => {
  used += 1;
  return cards[(test.info().workerIndex * 5 + used) % cards.length];
};

/** Sits this phone, on an address of its own, at a table. */
async function sit(page: Page, at: string, language: Language) {
  const caller = `10.122.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  await page.route(`${cloud}/graphql**`, (route) => route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } }));
  await standInStripe(page);
  await page.goto(`/${shop.address}/t/${at}`);
  await expect(page.getByTestId("ordering-for")).toBeVisible();
  if (language === "zh") {
    await page.getByRole("button", { name: "中文", exact: true }).first().click();
    await expect(page.getByRole("button", { name: /^加入.*/ }).first()).toBeVisible();
  }
}

const asked = (route: Route) => route.request().postData() ?? "";
const add = (page: Page) => page.getByTestId("add-81").or(page.getByTestId("more-81"));
const note = (page: Page) => page.getByTestId("cart-problem");
const inOrder = (page: Page) => page.getByTestId("qty-81");

/** Cuts the signal for what is asked about the table's order, until the returned function is called. */
async function cut(page: Page) {
  const lost = (route: Route) => (/addToTableCart|setTableCartLine|query Table\(/.test(asked(route)) ? route.abort() : route.fallback());
  await page.route(`${cloud}/graphql**`, lost);
  return () => page.unroute(`${cloud}/graphql**`, lost);
}

for (const language of LANGUAGES) {
  test(`every dish not added is said by name, the first on an empty bill too, and + tries again (${language})`, async ({ page }) => {
    await page.clock.install();
    await sit(page, card(), language);
    const back = await cut(page);
    for (let time = 0; time < 3; time += 1) {
      await add(page).click();
      await expect(note(page)).toHaveText(NOT_ADDED[language]);
      await expect(note(page)).toHaveCount(1);
      await expect(add(page)).not.toHaveAttribute("aria-busy", "true");
      // It goes by itself, and the next failure is said again.
      await page.clock.fastForward(5_000);
      await expect(note(page)).toHaveCount(0);
    }
    await add(page).click();
    await expect(note(page)).toBeVisible();
    await page.getByTestId("cart-problem-close").click();
    await expect(note(page)).toHaveCount(0);
    await back();
    await add(page).click();
    await expect(inOrder(page)).toHaveText("1");
    await expect(note(page)).toHaveCount(0);
    // With a bill up: the note stands above it.
    await cut(page);
    await add(page).click();
    await expect(note(page)).toBeVisible();
    const [above, below] = await Promise.all([note(page).boundingBox(), page.getByTestId("basket-bar").boundingBox()]);
    expect(above!.y + above!.height).toBeLessThanOrEqual(below!.y);
    await page.screenshot({ path: `test-results/add-failed-${language}.png`, animations: "disabled" });
  });

  test(`a dish that arrived with its answer lost is not said to have failed (${language})`, async ({ page }) => {
    await sit(page, card(), language);
    const drop = async (route: Route) => {
      if (!asked(route).includes("addToTableCart")) return route.fallback();
      await route.fetch();
      await route.abort();
    };
    await page.route(`${cloud}/graphql**`, drop);
    await add(page).click();
    await expect(inOrder(page)).toHaveText("1");
    await expect(add(page)).not.toHaveAttribute("aria-busy", "true");
    await expect(note(page)).toHaveCount(0);
  });

  test(`+ waits while its dish is on the way and sends no second, and one that lands late takes its note away (${language})`, async ({ page }) => {
    await page.clock.install();
    await sit(page, card(), language);
    const held: Route[] = [];
    let sends = 0;
    const hold = (route: Route) => {
      if (!asked(route).includes("addToTableCart")) return route.fallback();
      sends += 1;
      held.push(route);
    };
    await page.route(`${cloud}/graphql**`, hold);
    await add(page).click();
    await expect(add(page)).toHaveAttribute("aria-busy", "true");
    await add(page).click({ force: true });
    expect(sends).toBe(1);
    // The page gives up, reads the order, finds nothing and says so.
    await page.clock.fastForward(31_000);
    await expect(note(page)).toHaveText(NOT_ADDED[language]);
    // Then the shop gets it after all.
    await held[0].fetch();
    await expect(inOrder(page)).toHaveText("1");
    await expect(note(page)).toHaveCount(0);
    expect(sends).toBe(1);
  });

  test(`a change of number that the table's order has moved past is said (${language})`, async ({ page, browser }) => {
    const seat = card();
    await sit(page, seat, language);
    await add(page).click();
    await expect(inOrder(page)).toHaveText("1");
    let held: Route | null = null;
    await page.route(`${cloud}/graphql**`, (route) => {
      if (!asked(route).includes("setTableCartLine")) return route.fallback();
      held = route;
    });
    await page.getByTestId("less-81").click();
    await expect.poll(() => held !== null).toBe(true);
    const other = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    await sit(other, seat, language);
    await add(other).click();
    await expect(other.getByTestId("qty-81").or(other.getByTestId("in-order-81")).first()).toBeAttached();
    await held!.fallback();
    await expect(note(page)).toHaveText(CHANGED[language]);
    await other.context().close();
  });
}
