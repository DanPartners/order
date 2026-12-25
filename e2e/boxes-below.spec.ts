import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { cloud, cloudCommand, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";

/**
 * On a small phone with large text the box to tick on the checkout's second step
 * can be below the edge, and that step has no button of its own (DAN-218). While
 * a box is down there, one line under the total says so, and a tap on it brings
 * the box up (DAN-211, text 75). On a shop of its own, at its tables.
 *
 * With DAN_PICTURES=<folder>, the line and what a tap on it brings up are saved
 * at 320 x 568 and 375 x 553, in both languages.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.setTimeout(240_000);

const SMALL = { width: 320, height: 568 };
const SAFARI = { width: 375, height: 553 };
const TALL = { width: 390, height: 1400 };
const WORDS = {
  en: { one: "One box to tick below", two: "2 boxes to tick below" },
  zh: { one: "下面還有一項要剔選", two: "下面還有 2 項要剔選" },
};
type Language = keyof typeof WORDS;

const MENU = `number,name_en,name_zh,price,category_en,category_zh,allergens,description_en,includes,sold_out
11,Prawn toast,蝦多士,5.60,Appetisers,小食,crustaceans;gluten,,,
13,Satay skewers,沙嗲串,6.20,Appetisers,小食,peanuts;soya,,,
61,House fried rice,招牌炒飯,3.90,Rice,飯,eggs;milk,,,
62,Sesame greens,芝麻時菜,4.20,Rice,飯,sesame;celery,,,
12,Plain rice,白飯,2.90,Rice,飯,,,,
81,Rice wine,米酒,4.50,Drinks,飲品,,,,`;
/** Eight allergens between them. */
const DISHES = [11, 13, 61, 62];
const SAVE_GROUPS = "mutation($g: [ConstraintGroupInput!]!) { saveConstraintGroups(groups: $g) { id entries { id } } }";
const ageLimit = { nameEn: "Age limit", nameZh: "年齡限制", confirmEn: "I am over 18.", confirmZh: "本人已年滿十八歲。", ask: "when_tagged", on: true };

let shop: CloudShop;
/** A table for each visit: what is on a table's bill stays there. */
let cards: string[];
let seated = 0;
let age: { id: string; entries: { id: string }[] };

const allergenCheck = (request: APIRequestContext, on: boolean) =>
  owner(request, shop.token, SAVE_GROUPS, { g: [{ id: "allergens", on }, { ...ageLimit, id: age.id, entries: [{ id: age.entries[0].id, nameEn: "18+", nameZh: "18+" }] }] });

test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "below");
  const staff = <T,>(query: string, variables: Record<string, unknown> = {}) => owner<T>(request, shop.token, query, variables);
  const { importMenuCsv } = await staff<{ importMenuCsv: { id: string } }>("mutation($c: String!) { importMenuCsv(csv: $c) { id } }", { c: MENU });
  await staff("mutation($id: ID!) { publishMenuImport(id: $id) { id } }", { id: importMenuCsv.id });
  const saved = await staff<{ saveConstraintGroups: { id: string; entries: { id: string }[] }[] }>(SAVE_GROUPS, { g: [{ ...ageLimit, entries: [{ nameEn: "18+", nameZh: "18+" }] }] });
  age = saved.saveConstraintGroups.find((each) => each.id !== "allergens")!;
  const { catalog } = await staff<{ catalog: { items: { id: string; number: number }[] } }>("{ catalog { items { id number } } }");
  await staff("mutation($id: ID!, $p: ItemPatch!) { updateItem(id: $id, patch: $p) { id } }", {
    id: catalog.items.find((item) => item.number === 81)!.id,
    p: { constraints: [`${age.id}/${age.entries[0].id}`] },
  });
  await staff("mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", { s: serving("table") });
  const tables = Array.from({ length: 16 }, (_, n) => ({ id: `tbelow${Date.now()}${n}`, name: String(n + 1), areaId: null }));
  await staff("mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { __typename } }", { p: { areas: [], tables } });
  const { tableCodes } = await staff<{ tableCodes: { tableId: string; code: string }[] }>("{ tableCodes { tableId code } }");
  cards = tables.map((table) => tableCodes.find((entry) => entry.tableId === table.id)!.code);
  await request.dispose();
});

const step = (page: Page) => page.getByTestId("checkout-step");
const line = (page: Page) => page.getByTestId("boxes-below");
const allergens = (page: Page) => page.getByTestId("allergen-confirm");
const agebox = (page: Page) => page.getByTestId(`constraint-confirm-${age.id}`);

/**
 * A guest's phone at a free table, on an address of its own, with these dishes
 * on the bill, at the checkout's first step. `sent` counts the orders it sends.
 */
async function sit(browser: Browser, { size = SMALL, language = "en" as Language, large = true, dishes = DISHES } = {}) {
  const page = await (await browser.newContext()).newPage();
  const caller = `10.117.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  const sent = { orders: 0 };
  await page.route(`${cloud}/graphql**`, (route) => {
    if ((route.request().postData() ?? "").includes("placeOrder")) sent.orders += 1;
    return route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } });
  });
  await standInStripe(page);
  await page.setViewportSize(size);
  await page.goto(`/${shop.address}/t/${cards[seated++]}`);
  await expect(page.getByTestId("ordering-for")).toBeVisible();
  if (large) await page.getByRole("button", { name: "Large text" }).click();
  if (language === "zh") await page.getByRole("button", { name: "中文", exact: true }).first().click();
  for (const number of dishes) await page.getByRole("button", { name: new RegExp(`^(Add: |加入.*)${number} `) }).first().click();
  await page.getByTestId("basket-bar").click();
  await expect(step(page)).toHaveAttribute("data-step", "order");
  return { page, sent };
}

async function toStepTwo(page: Page) {
  await page.getByTestId("checkout-next").click();
  await expect(step(page)).toHaveAttribute("data-step", "check");
}

const box = async (page: Page, testId: string) => (await page.getByTestId(testId).boundingBox())!;
const footTop = async (page: Page) => (await box(page, "checkout-bar")).y;
/** Scrolls the bill so the middle of the allergen box stands `past` px below the upper edge of the foot. */
const scrollBoxTo = async (page: Page, where: "whole" | "half") => {
  const tick = await box(page, "allergen-confirm");
  // Its lower edge 2px over the foot's, or its middle on it.
  const by = tick.y + (where === "whole" ? tick.height + 2 : tick.height / 2) - (await footTop(page));
  await allergens(page).evaluate((input, delta) => {
    let at = input.parentElement!;
    while (!/auto|scroll/.test(getComputedStyle(at).overflowY)) at = at.parentElement!;
    at.scrollTop += delta;
  }, by);
};
/** The whole box is above the foot. */
const inSight = async (page: Page, testId: string) => {
  await expect
    .poll(async () => {
      const tick = await box(page, testId);
      return tick.y >= 0 && tick.y + tick.height <= (await footTop(page)) + 0.5;
    })
    .toBe(true);
};

/** Saves a picture, once the fonts are in and what moves has come to rest. */
async function picture(page: Page, name: string) {
  if (!process.env.DAN_PICTURES) return;
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${process.env.DAN_PICTURES}/${name}.png` });
}

for (const [size, language] of [[SMALL, "en"], [SMALL, "zh"], [SAFARI, "en"], [SAFARI, "zh"]] as const) {
  const name = `${size.width}x${size.height}-${language}`;
  test(`a box below the edge is told under the total, and a tap brings it up and sends nothing (${name})`, async ({ browser }) => {
    const { page, sent } = await sit(browser, { size, language });
    const before = (await box(page, "checkout-bar")).height;
    await toStepTwo(page);
    await expect(line(page)).toHaveText(WORDS[language].one);
    await expect(line(page)).toHaveAttribute("type", "button");
    const at = await box(page, "boxes-below");
    expect(at.height).toBeGreaterThanOrEqual(44);
    // The foot is no taller than on the first step, nor than a third of the screen, and nothing runs out sideways.
    const foot = (await box(page, "checkout-bar")).height;
    expect(foot).toBeLessThanOrEqual(before + 0.5);
    expect(foot).toBeLessThanOrEqual(size.height / 3);
    // Asked until the step has slid in.
    await expect
      .poll(() => page.getByTestId("checkout-bar").evaluate((bar) => [document.documentElement, bar, bar.closest("form")!.firstElementChild!].filter((each) => each.scrollWidth > each.clientWidth).length), { message: "nothing sideways" })
      .toBe(0);
    // Its words whole: on one line, or on two beside the total where the phone is 320px wide.
    expect(
      await line(page).evaluate((button) => {
        const range = document.createRange();
        range.selectNodeContents(button.firstChild!);
        return { lines: range.getClientRects().length, cut: button.scrollWidth > button.clientWidth };
      }),
    ).toEqual({ lines: size === SMALL ? 2 : 1, cut: false });
    const tick = await box(page, "allergen-confirm");
    expect(tick.y + tick.height).toBeGreaterThan(await footTop(page));
    await picture(page, `line-${name}`);

    await line(page).click();
    await inSight(page, "allergen-confirm");
    await expect(allergens(page)).toBeFocused();
    await expect(line(page)).toHaveCount(0);
    await picture(page, `after-the-tap-${name}`);
    await expect(step(page)).toHaveAttribute("data-step", "check");
    expect(sent.orders).toBe(0);
    // Space ticks it, and the ways to pay come up as before.
    await page.keyboard.press("Space");
    await expect(allergens(page)).toBeChecked();
    await expect(line(page)).toHaveCount(0);
    await expect(page.getByTestId("checkout-method").getByRole("button").first()).toBeInViewport();
    expect(sent.orders).toBe(0);
  });
}

test("a box cut in half at the edge counts, one in sight or scrolled past does not, and a ticked one is done with", async ({ browser }) => {
  const { page } = await sit(browser);
  await toStepTwo(page);
  await expect(line(page)).toHaveText(WORDS.en.one);
  // Its lower edge just over the foot's: all of it is in sight.
  await scrollBoxTo(page, "whole");
  await expect(line(page)).toHaveCount(0);
  // Cut in half.
  await scrollBoxTo(page, "half");
  await expect(line(page)).toHaveText(WORDS.en.one);
  // Gone past, above the screen: the line says "below".
  await allergens(page).evaluate((input) => input.closest("form")!.querySelector("[data-testid='checkout-method'] button:last-of-type")!.scrollIntoView({ block: "start" }));
  await expect(allergens(page)).not.toBeInViewport();
  await expect(line(page)).toHaveCount(0);
  // Down again, and ticked where it cannot be seen.
  await allergens(page).evaluate((input) => {
    let at = input.parentElement!;
    while (!/auto|scroll/.test(getComputedStyle(at).overflowY)) at = at.parentElement!;
    at.scrollTop = 0;
  });
  await expect(line(page)).toHaveText(WORDS.en.one);
  await allergens(page).evaluate((input: HTMLInputElement) => input.click());
  await expect(allergens(page)).toBeChecked();
  await expect(line(page)).toHaveCount(0);
  // Unticked again, it is counted again, and the steps on either side have no line.
  await allergens(page).evaluate((input: HTMLInputElement) => input.click());
  await expect(line(page)).toHaveText(WORDS.en.one);
  await page.getByTestId("checkout-back").click();
  await expect(step(page)).toHaveAttribute("data-step", "order");
  await expect(line(page)).toHaveCount(0);
  await toStepTwo(page);
  await allergens(page).evaluate((input: HTMLInputElement) => input.click());
  await page.getByTestId("pay-at_shop").click();
  await expect(step(page)).toHaveAttribute("data-step", "pay");
  await expect(line(page)).toHaveCount(0);
});

for (const language of ["en", "zh"] as const) {
  test(`with the shop's own box too the line counts both, and one less once the first is ticked (${language})`, async ({ browser }) => {
    const { page, sent } = await sit(browser, { language, dishes: [...DISHES, 81] });
    await toStepTwo(page);
    await expect(line(page)).toHaveText(WORDS[language].two);
    await line(page).click();
    await inSight(page, "allergen-confirm");
    await expect(allergens(page)).toBeFocused();
    await expect(line(page)).toHaveText(WORDS[language].one);
    await page.keyboard.press("Space");
    await expect(allergens(page)).toBeChecked();
    await expect(line(page)).toHaveText(WORDS[language].one);
    await line(page).click();
    await inSight(page, `constraint-confirm-${age.id}`);
    await expect(agebox(page)).toBeFocused();
    await expect(line(page)).toHaveCount(0);
    expect(sent.orders).toBe(0);
  });
}

test("on a tall screen with the usual text there is no line, until the screen is too short for the box", async ({ browser }) => {
  const { page } = await sit(browser, { size: TALL, large: false });
  await toStepTwo(page);
  await expect(allergens(page)).toBeInViewport({ ratio: 1 });
  await expect(line(page)).toHaveCount(0);
  // The line can come on this same page, so it was not there for want of being watched for.
  await page.setViewportSize({ width: 320, height: 420 });
  await expect(line(page)).toHaveText(WORDS.en.one);
  await page.setViewportSize(TALL);
  await expect(line(page)).toHaveCount(0);
});

test("an order with nothing to tick has no line", async ({ browser, request }) => {
  await allergenCheck(request, false);
  try {
    const { page } = await sit(browser);
    await toStepTwo(page);
    await expect(page.getByTestId("pay-at_shop")).toBeAttached();
    await expect(page.locator("[data-constraint]")).toHaveCount(0);
    await expect(line(page)).toHaveCount(0);
  } finally {
    await allergenCheck(request, true);
  }
});

test("a free order has its own button on the second step, and no line", async ({ browser, request }) => {
  cloudCommand(["shop", "plan", shop.address, "pro"]);
  // A running cloud takes up to a minute to put a shop on Dan Pro.
  await expect(async () => {
    const answer = await request.post(`${cloud}/graphql`, {
      headers: { authorization: `Bearer ${shop.token}` },
      data: { query: "mutation($i: PromoCodeInput!) { savePromoCode(input: $i) { id } }", variables: { i: { code: "OPENING", kind: "fixed", value: 50000, ways: ["eat_in"] } } },
    });
    expect(((await answer.json()) as { errors?: unknown }).errors).toBeUndefined();
  }).toPass({ timeout: 90_000, intervals: [3_000] });
  const { page } = await sit(browser);
  await page.getByTestId("promo-input").fill("OPENING");
  await page.getByTestId("promo-input").press("Enter");
  await expect(page.getByTestId("checkout-total")).toHaveText("£0.00");
  await toStepTwo(page);
  await expect(allergens(page)).not.toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId("checkout-next")).toBeVisible();
  await expect(line(page)).toHaveCount(0);
});
