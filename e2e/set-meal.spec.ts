import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { toCheck, toPay } from "./checkout";
import { cloudCommand, cloudShopOn, cloudShopSkip, itemId, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";

/**
 * A set meal's sheet and its row say what its dishes contain, and how many of
 * each there are (DAN-211, text 69), on one shop of its own. A set is made as
 * a shop makes one, from a menu file. A dish of a set is taken off the menu by
 * making it a draft: the shop cannot delete a dish that a set has.
 * DAN_PICTURES=<folder> also saves pictures there.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.use({ viewport: { width: 390, height: 844 } });

const MENU = `number,name_en,name_zh,price,category_en,category_zh,allergens,description_en,includes,sold_out
11,Prawn toast,蝦多士,5.60,Appetisers,小食,crustaceans;gluten,,,
12,Plain rice,白飯,2.90,Rice,飯,,,,
13,Satay skewers,沙嗲串,6.20,Appetisers,小食,peanuts,,,
25,Sweet & sour pork,咕嚕肉,7.90,Mains,主菜,gluten,,,
61,House fried rice,招牌炒飯,3.90,Rice,飯,eggs,,,
101,Set meal for one,一人套餐,14.00,Set meals,套餐,,Feeds one.,11x1;25x2;61x2,
102,Rice and skewers,飯配串燒,8.00,Set meals,套餐,,,12x2;13x1,
103,Toast and skewers,多士配串燒,9.00,Set meals,套餐,,,11x1;12x1;13x1,`;

const SAVE_GROUPS = "mutation($g: [ConstraintGroupInput!]!) { saveConstraintGroups(groups: $g) { id entries { id } } }";
const ageLimit = { nameEn: "Age limit", nameZh: "年齡限制", confirmEn: "I am over 18.", confirmZh: "本人已年滿十八歲。", ask: "when_tagged", on: true };
const entry = { nameEn: "18+", nameZh: "18+" };

let shop: CloudShop;
let group: { id: string; entries: { id: string }[] };
/** The allergen check on or off; the shop's own group stays. */
const checkAllergens = (request: APIRequestContext, on: boolean) =>
  owner(request, shop.token, SAVE_GROUPS, { g: [{ id: "allergens", on }, { ...ageLimit, id: group.id, entries: [{ ...entry, id: group.entries[0].id }] }] });

test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "setmeal");
  const staff = <T,>(query: string, variables: Record<string, unknown> = {}) => owner<T>(request, shop.token, query, variables);
  const { importMenuCsv } = await staff<{ importMenuCsv: { id: string } }>("mutation($c: String!) { importMenuCsv(csv: $c) { id } }", { c: MENU });
  await staff("mutation($id: ID!) { publishMenuImport(id: $id) { id } }", { id: importMenuCsv.id });
  const saved = await staff<{ saveConstraintGroups: { id: string; entries: { id: string }[] }[] }>(SAVE_GROUPS, { g: [{ ...ageLimit, entries: [entry] }] });
  group = saved.saveConstraintGroups.find((each) => each.id !== "allergens")!;
  // The pork is cooked with wine. A dish taken off the menu after the sets were made.
  const UPDATE = "mutation($id: ID!, $p: ItemPatch!) { updateItem(id: $id, patch: $p) { id } }";
  await staff(UPDATE, { id: await itemId(request, shop, 25), p: { constraints: ["allergens/gluten", `${group.id}/${group.entries[0].id}`] } });
  await staff(UPDATE, { id: await itemId(request, shop, 13), p: { draft: true } });
  await request.dispose();
});

async function freshMenu(page: Page) {
  await standInStripe(page);
  await page.goto(`/${shop.address}`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByTestId("dish-101")).toBeVisible();
}

const chooser = (page: Page) => page.getByTestId("dish-chooser");
const allergens = (page: Page) => chooser(page).getByTestId("chooser-allergens");
const open = async (page: Page, number: number) => {
  await page.getByTestId(`dish-${number}`).locator('button[aria-haspopup="dialog"]').first().click();
  await expect(chooser(page)).toBeVisible();
};
const shut = async (page: Page) => {
  await page.keyboard.press("Escape");
  await expect(chooser(page)).toHaveCount(0);
};

/** Saves a picture at both phones' sizes, with nothing sideways. */
async function pictures(page: Page, name: string, show: () => Promise<unknown>) {
  const folder = process.env.DAN_PICTURES ?? test.info().outputDir;
  for (const [width, height] of [[390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    await show();
    // The sheet has risen, and the rows have arrived.
    await page.waitForTimeout(700);
    expect(await page.evaluate(() => [document.documentElement, document.querySelector("dialog[open]")].every((each) => !each || each.scrollWidth <= each.clientWidth)), `nothing sideways at ${width}`).toBe(true);
    await page.screenshot({ path: `${folder}/${name}-${width}.png` });
  }
  await page.setViewportSize({ width: 390, height: 844 });
}

const WORDS = {
  en: {
    includes: "Includes: Prawn toast, 2 × Sweet & sour pork, 2 × House fried rice",
    some: "Includes: 2 × Plain rice",
    rest: "Includes: Prawn toast, Plain rice",
    heading: "Allergens",
    none: "No listed allergens",
    // Plain rice is not filled in (DAN-211, text 55), and this shop has no phone number.
    blank: "The shop has not filled in the allergens for this item. Ask the shop before you order.",
    named: "No allergens are given for: Plain rice.",
    all: ["Crustaceans", "Eggs", "Gluten"],
    toast: ["Crustaceans", "Gluten"],
    age: "Age limit: 18+",
    ownGroup: "Age limit",
  },
  "zh-Hant": {
    includes: "包括：蝦多士、咕嚕肉 ×2、招牌炒飯 ×2",
    some: "包括：白飯 ×2",
    rest: "包括：蝦多士、白飯",
    heading: "致敏原",
    none: "沒有列出致敏原",
    blank: "店舖尚未填寫此項目的致敏原資料。點餐前請先向店舖查詢。",
    named: "以下項目未有致敏原資料：白飯。",
    all: ["甲殼類", "蛋", "麩質"],
    toast: ["甲殼類", "麩質"],
    age: "年齡限制：18+",
    ownGroup: "年齡限制",
  },
} as const;

for (const check of [true, false]) {
  for (const locale of ["en", "zh-Hant"] as const) {
    test(`a set's row and sheet say what its dishes contain, in ${locale}, with the allergen check ${check ? "on" : "off"}`, async ({ page, request }) => {
      await checkAllergens(request, check);
      const words = WORDS[locale];
      await freshMenu(page);
      if (locale === "zh-Hant") await page.locator('[data-language="zh-Hant"]').click();

      // The row's sign, and the shop's own group: on a set as on a dish.
      await expect(page.getByTestId("allergens-101")).toHaveText(words.heading);
      await expect(page.getByTestId("constraints-101")).toHaveText(words.age);
      await expect(page.getByTestId("allergens-103")).toHaveText(words.heading);
      // Nothing it is known to have lists anything.
      await expect(page.getByTestId("allergens-102")).toHaveCount(0);
      await expect(page.getByTestId("constraints-102")).toHaveCount(0);
      if (check) await pictures(page, `row-set-${locale}`, () => page.getByTestId("dish-101").evaluate((row) => row.scrollIntoView({ block: "center", behavior: "instant" })));
      if (check) await pictures(page, `row-missing-${locale}`, () => page.getByTestId("dish-103").evaluate((row) => row.scrollIntoView({ block: "center", behavior: "instant" })));

      await open(page, 101);
      await expect(chooser(page).getByText(words.includes, { exact: true })).toBeVisible();
      await expect(allergens(page).getByRole("listitem")).toHaveText([...words.all]);
      await expect(allergens(page)).toContainText(words.age);
      await expect(chooser(page).getByText(words.none)).toHaveCount(0);
      if (check) await pictures(page, `sheet-set-${locale}`, () => allergens(page).scrollIntoViewIfNeeded());
      await shut(page);

      // One dish not filled in, the other off the menu: the first is named, and nothing says the set has none.
      await open(page, 102);
      await expect(chooser(page).getByText(words.some, { exact: true })).toBeVisible();
      await expect(allergens(page)).toContainText(words.named);
      await expect(chooser(page).getByText(words.none)).toHaveCount(0);
      if (check) await pictures(page, `sheet-missing-none-${locale}`, async () => {});
      await shut(page);

      // A dish off the menu beside one that lists some and one that lists none: the others are named.
      await open(page, 103);
      await expect(chooser(page).getByText(words.rest, { exact: true })).toBeVisible();
      await expect(allergens(page).getByRole("listitem")).toHaveText([...words.toast]);
      await expect(allergens(page)).toContainText(words.named);
      await expect(chooser(page).getByText(words.none)).toHaveCount(0);
      if (check) await pictures(page, `sheet-missing-some-${locale}`, () => allergens(page).scrollIntoViewIfNeeded());
      await shut(page);

      // A dish alone that is not filled in says so.
      await open(page, 12);
      await expect(allergens(page)).toContainText(words.blank);
      await shut(page);
    });
  }
}

/** The set of the finding, added from its sheet, on the bill's check. */
async function setOnTheCheck(page: Page) {
  await open(page, 101);
  await page.getByTestId("chooser-add").click();
  await page.getByTestId("basket-bar").click();
  await toCheck(page);
}

for (const locale of ["en", "zh-Hant"] as const) {
  test(`the bill names what the set's sheet does, and no other, in ${locale}`, async ({ page, request }) => {
    await checkAllergens(request, true);
    const words = WORDS[locale];
    await freshMenu(page);
    if (locale === "zh-Hant") await page.locator('[data-language="zh-Hant"]').click();
    await setOnTheCheck(page);
    await expect(page.getByTestId("allergen-check").getByRole("listitem")).toHaveText([...words.all]);
    // The shop's own group beside them, and no third thing to confirm.
    const own = page.getByTestId(`constraint-check-${group.id}`);
    await expect(own.getByRole("heading")).toHaveText(words.ownGroup);
    await expect(own.getByRole("listitem")).toHaveText(["18+"]);
    await expect(page.locator("[data-constraint]")).toHaveCount(2);
  });

  test(`a set sent from a table carries its sign under "Order again", in ${locale}`, async ({ page, request }) => {
    const staff = <T,>(query: string, variables: Record<string, unknown> = {}) => owner<T>(request, shop.token, query, variables);
    const SETTINGS = "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }";
    await checkAllergens(request, true);
    await staff(SETTINGS, { s: serving("table") });
    try {
      const tableId = `t${locale.toLowerCase().replace(/\W/g, "")}${Date.now()}`;
      // The tables already there stay: the other language's has its order open.
      const { floorPlan } = await staff<{ floorPlan: { tables: { id: string; name: string }[] } }>("{ floorPlan { tables { id name } } }");
      const tables = [...floorPlan.tables, { id: tableId, name: `Nook ${locale.slice(0, 2)}` }].map((table) => ({ ...table, areaId: null }));
      await staff("mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { __typename } }", { p: { areas: [], tables } });
      const { tableCodes } = await staff<{ tableCodes: { tableId: string; code: string }[] }>("{ tableCodes { tableId code } }");
      await freshMenu(page);
      await page.goto(`/${shop.address}/t/${tableCodes.find((each) => each.tableId === tableId)!.code}`);
      await expect(page).toHaveURL(new RegExp(`\\?t=${tableId}&k=`));
      if (locale === "zh-Hant") await page.locator('[data-language="zh-Hant"]').click();
      await setOnTheCheck(page);
      await page.getByTestId(`constraint-confirm-${group.id}`).check();
      await toPay(page, { payWith: "at_shop" });
      await page.getByTestId("send-order").click();
      await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 10_000 });
      // Back on the menu, the dishes this phone sent are offered again.
      await page.goto(`/${shop.address}`);
      await expect(page.getByTestId("again-101")).toBeVisible();
      await expect(page.getByTestId("again-allergens-101")).toHaveText(WORDS[locale].heading);
    } finally {
      await staff(SETTINGS, { s: serving("collection") });
    }
  });
}

test("a set's dishes and their numbers are named in an added language", async ({ page, request }) => {
  test.setTimeout(150_000);
  const staff = <T,>(query: string, variables: Record<string, unknown> = {}) => owner<T>(request, shop.token, query, variables);
  // A running cloud applies a new plan within a minute.
  cloudCommand(["shop", "plan", shop.address, "pro"]);
  await expect(async () => {
    await staff("mutation { setMenuLanguages(languages: [ja]) { offered } }");
  }).toPass({ timeout: 90_000, intervals: [5_000] });
  const { menuNames } = await staff<{ menuNames: { names: { key: string; text: string }[] } }>("{ menuNames(language: ja) { names { key text } } }");
  for (const [from, to] of [["Prawn toast", "海老トースト"], ["Sweet & sour pork", "酢豚"], ["House fried rice", "自家製チャーハン"]]) {
    await staff("mutation($k: String!, $n: String!) { setMenuName(language: ja, key: $k, name: $n) { key } }", { k: menuNames.names.find((each) => each.text === from)!.key, n: to });
  }
  await staff("mutation { publishMenuNames(language: ja) { language } }");
  await freshMenu(page);
  await page.getByTestId("language-picker").selectOption("ja");
  await open(page, 101);
  await expect(chooser(page).getByText("Includes: 海老トースト, 2 × 酢豚, 2 × 自家製チャーハン", { exact: true })).toBeVisible();
  await expect(allergens(page).getByRole("listitem")).toHaveText([...WORDS.en.all]);
});
