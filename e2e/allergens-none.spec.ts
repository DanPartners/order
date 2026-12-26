import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { cloud, cloudShopOn, cloudShopSkip, itemId, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";

/*
 * A customer can tell a dish with none of the 14 allergens from one that is not filled in (DAN-211, text 55), on the
 * dish's page and on the bill, against the real cloud. The last part runs on a cloud from before the owner could say so
 * (CLOUD_BIN), where every dish reads as it did.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.use({ viewport: { width: 320, height: 568 } });

const PHONE = "020 7946 0000";
const MENU = `number,name_en,name_zh,price,category_en,category_zh,allergens,description_en,includes,sold_out
11,Prawn toast,蝦多士,5.60,Plain,淨食,crustaceans;gluten,,,
12,Plain rice,白飯,2.90,Plain,淨食,,,,
14,Chicken curry,咖喱雞,8.20,Plain,淨食,,,,
15,Steamed greens,清炒時蔬,5.00,Plain,淨食,,,,
101,Set meal for one,一人套餐,14.00,Sets,套餐,,,11x1;12x1;14x1,
102,Rice and curry,咖喱雞飯,9.00,Sets,套餐,,,12x1;14x1,
103,Rice and greens,菜飯,7.00,Sets,套餐,,,12x1;15x1,`;

const NONE_OF_14 = {
  en: "The shop has checked this item and has none of the 14 allergens to declare. This is not a free-from or gluten-free claim.",
  zh: "店舖已核對此項目，並無 14 種法定致敏原中任何須申報的成分。這並不代表此項目不含致敏原或無麩質。",
};
const NONE = {
  phone: { en: `${NONE_OF_14.en} If you have an allergy, ask the shop about traces before you order: ${PHONE}.`, zh: `${NONE_OF_14.zh}如有過敏，點餐前請先向店舖查詢微量致敏原：${PHONE}。` },
  table: { en: `${NONE_OF_14.en} Ask a member of staff before you order.`, zh: `${NONE_OF_14.zh}點餐前請先向店員查詢。` },
  noPhone: { en: `${NONE_OF_14.en} Ask the shop before you order.`, zh: `${NONE_OF_14.zh}點餐前請先向店舖查詢。` },
};
const BLANK = {
  phone: { en: `The shop has not filled in the allergens for this item. Ask before you order: ${PHONE}.`, zh: `店舖尚未填寫此項目的致敏原資料。點餐前請先查詢：${PHONE}。` },
  table: { en: "The shop has not filled in the allergens for this item. Ask a member of staff before you order.", zh: "店舖尚未填寫此項目的致敏原資料。點餐前請先向店員查詢。" },
  noPhone: { en: "The shop has not filled in the allergens for this item. Ask the shop before you order.", zh: "店舖尚未填寫此項目的致敏原資料。點餐前請先向店舖查詢。" },
};
const NOT_GIVEN = { en: "No allergens are given for: Chicken curry.", zh: "以下項目未有致敏原資料：咖喱雞。" };
const BILL_NONE = {
  en: "The shop has checked these items: none of the 14 allergens to declare. If you have an allergy, ask about traces.",
  zh: "店舖已核對這些項目，並無 14 種法定致敏原中任何須申報的成分。如有過敏，請查詢微量致敏原。",
};
const LANGUAGES = ["en", "zh"] as const;
type Language = (typeof LANGUAGES)[number];

const SAVE_GROUPS = "mutation($g: [ConstraintGroupInput!]!) { saveConstraintGroups(groups: $g) { id } }";
const UPDATE = "mutation($id: ID!, $p: ItemPatch!) { updateItem(id: $id, patch: $p) { id } }";
const SHOP_PATCH = "mutation($p: ShopPatch!) { updateShop(patch: $p) { phone } }";

let shop: CloudShop;
let cards: string[];
let knows = false;

const staff = <T,>(request: APIRequestContext, query: string, variables: Record<string, unknown> = {}) => owner<T>(request, shop.token, query, variables);
const allergens = (request: APIRequestContext, group: { on: boolean; ask?: string }) => staff(request, SAVE_GROUPS, { g: [{ id: "allergens", ...group }] });

test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "noneof14");
  await staff(request, SHOP_PATCH, { p: { phone: PHONE } });
  await staff(request, "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", { s: { ...serving("collection"), table: true } });
  const { importMenuCsv } = await staff<{ importMenuCsv: { id: string } }>(request, "mutation($c: String!) { importMenuCsv(csv: $c) { id } }", { c: MENU });
  await staff(request, "mutation($id: ID!) { publishMenuImport(id: $id) { id } }", { id: importMenuCsv.id });
  const tables = Array.from({ length: 8 }, (_, at) => ({ id: `tnone${Date.now()}${at}`, name: String(at + 1), areaId: null }));
  await staff(request, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id } } }", { p: { areas: [], tables } });
  const { tableCodes } = await staff<{ tableCodes: { tableId: string; code: string }[] }>(request, "{ tableCodes { tableId code } }");
  cards = tables.map((table) => tableCodes.find((entry) => entry.tableId === table.id)!.code);
  const asked = await request.post(`${cloud}/graphql`, { headers: { authorization: `Bearer ${shop.token}` }, data: { query: "{ catalog { items { noAllergens } } }" } });
  knows = !((await asked.json()) as { errors?: unknown }).errors;
  if (knows) {
    const none = async (number: number) => staff(request, UPDATE, { id: await itemId(request, shop, number), p: { noAllergens: true } });
    await none(12);
    await none(15);
    const choice = (id: string, nameEn: string, nameZh: string, extra: object) => ({ id, nameEn, nameZh, pricePence: 0, ...extra });
    const sauces = [choice("chilli", "Chilli sauce", "辣醬", {}), choice("soy", "Soy sauce", "豉油", { allergens: ["soya"] }), choice("salt", "Sea salt", "海鹽", { noAllergens: true })];
    await staff(request, UPDATE, { id: await itemId(request, shop, 15), p: { options: [{ id: "sauce", nameEn: "Sauce", nameZh: "醬汁", kind: "any", choices: sauces }] } });
  }
  await request.dispose();
});

async function open(page: Page, language: Language, at?: string) {
  const caller = `10.124.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  await page.route(`${cloud}/graphql**`, (route) => route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } }));
  await standInStripe(page);
  await page.goto(`/${shop.address}${at ? `/t/${at}` : ""}`);
  await expect(page.getByTestId("dish-12")).toBeVisible();
  if (language === "zh") await page.getByRole("button", { name: "中文", exact: true }).first().click();
}
const chooser = (page: Page) => page.getByTestId("dish-chooser");
async function sheet(page: Page, number: number) {
  if (await chooser(page).count()) {
    await page.keyboard.press("Escape");
    await expect(chooser(page)).toHaveCount(0);
  }
  await page.getByTestId(`dish-${number}`).locator('button[aria-haspopup="dialog"]').first().click();
  await expect(chooser(page)).toBeVisible();
  return chooser(page).getByTestId("chooser-allergens");
}
/** A picture at the smallest phone, and nothing pushed sideways. */
async function look(page: Page, name: string) {
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => [...document.querySelectorAll("[data-testid='dish-chooser'], [data-testid='bill']")].every((node) => node.scrollWidth <= node.clientWidth + 1))).toBe(true);
  await page.screenshot({ path: `/home/user/stack/pictures/O08c/${name}.png` });
}
/** The dishes on a new order, on to the step where the allergens are confirmed. */
async function toAllergens(page: Page, numbers: number[], language: Language = "en") {
  await page.evaluate(() => localStorage.clear());
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  if (language === "zh") await page.getByRole("button", { name: "中文", exact: true }).first().click();
  for (const number of numbers) await page.getByTestId(`add-${number}`).click();
  await page.getByTestId("basket-bar").click();
  await page.getByTestId("checkout-next").click();
  await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "check");
}

test.describe("a cloud that knows the field", () => {
  test.beforeEach(() => test.skip(!knows, "This cloud is from before the owner could say a dish has none of the 14."));

  for (const language of LANGUAGES) {
    test(`a dish's page tells the three states apart, and names the blank part of a set meal (${language})`, async ({ page }) => {
      await open(page, language);
      const listed = await sheet(page, 11);
      await expect(listed.locator("li")).toHaveCount(2);
      await expect(listed.locator("p")).toHaveCount(1);
      await expect(page.getByTestId("chooser-none")).toHaveCount(0);

      await sheet(page, 12);
      await expect(page.getByTestId("chooser-none")).toHaveText(NONE.phone[language]);
      await look(page, `dish-none-${language}`);

      await sheet(page, 14);
      await expect(page.getByTestId("chooser-not-filled")).toHaveText(BLANK.phone[language]);
      await look(page, `dish-blank-${language}`);

      await sheet(page, 15);
      await expect(page.getByTestId("chooser-none")).toHaveText(NONE.phone[language]);
      const choices = chooser(page).locator("[data-testid^='choice-not-filled-']");
      await expect(choices).toHaveCount(1);
      await expect(choices).toHaveText(language === "en" ? "No allergens are given for: Chilli sauce." : "以下項目未有致敏原資料：辣醬。");
      await choices.scrollIntoViewIfNeeded();
      await look(page, `dish-choices-${language}`);

      const set = await sheet(page, 101);
      await expect(set.locator("li")).toHaveCount(2);
      await expect(page.getByTestId("chooser-not-filled")).toContainText(NOT_GIVEN[language]);
      await expect(page.getByTestId("chooser-none")).toHaveCount(0);
      await look(page, `set-listed-and-blank-${language}`);

      await sheet(page, 102);
      await expect(page.getByTestId("chooser-not-filled")).toContainText(NOT_GIVEN[language]);
      await expect(page.getByTestId("chooser-none")).toHaveCount(0);

      await sheet(page, 103);
      await expect(page.getByTestId("chooser-none")).toHaveText(NONE.phone[language]);
    });

    test(`the bill names the blank dishes, and says so where all are checked (${language})`, async ({ page }) => {
      await open(page, language);
      await toAllergens(page, [11, 14], language);
      const check = page.getByTestId("allergen-check");
      await expect(check.locator("li")).toHaveCount(2);
      await expect(check.getByTestId("bill-not-filled")).toHaveText(NOT_GIVEN[language]);
      await check.scrollIntoViewIfNeeded();
      await look(page, `bill-listed-and-blank-${language}`);

      await toAllergens(page, [14], language);
      await expect(check.getByTestId("bill-not-filled")).toHaveText(NOT_GIVEN[language]);
      await expect(check).not.toContainText(BILL_NONE[language]);
      await expect(page.getByTestId("allergen-confirm")).toBeVisible();

      await toAllergens(page, [12, 103], language);
      await expect(check).toContainText(BILL_NONE[language]);
      await expect(page.getByTestId("bill-not-filled")).toHaveCount(0);
      await check.scrollIntoViewIfNeeded();
      await look(page, `bill-all-checked-${language}`);
    });

    test(`at a table, and at a shop with no number, the sentences say whom to ask (${language})`, async ({ page, request }) => {
      await open(page, language, cards[language === "en" ? 0 : 1]);
      await sheet(page, 12);
      await expect(page.getByTestId("chooser-none")).toHaveText(NONE.table[language]);
      await look(page, `table-none-${language}`);
      await sheet(page, 14);
      await expect(page.getByTestId("chooser-not-filled")).toHaveText(BLANK.table[language]);
      try {
        await staff(request, SHOP_PATCH, { p: { phone: "" } });
        // Away from the table.
        await page.evaluate(() => (localStorage.clear(), sessionStorage.clear()));
        await open(page, "en");
        if (language === "zh") await page.getByRole("button", { name: "中文", exact: true }).first().click();
        await sheet(page, 12);
        await expect(page.getByTestId("chooser-none")).toHaveText(NONE.noPhone[language]);
        await sheet(page, 14);
        await expect(page.getByTestId("chooser-not-filled")).toHaveText(BLANK.noPhone[language]);
      } finally {
        await staff(request, SHOP_PATCH, { p: { phone: PHONE } });
      }
    });
  }

  test("a shop that asks only where something is ticked names a blank dish with no tick, and one with the check off says nothing", async ({ page, request }) => {
    try {
      await allergens(request, { on: true, ask: "when_tagged" });
      await open(page, "en");
      await toAllergens(page, [14]);
      await expect(page.getByTestId("allergens-not-given")).toContainText(NOT_GIVEN.en);
      await expect(page.getByTestId("allergen-confirm")).toHaveCount(0);
      await look(page, "bill-blank-no-tick-en");
      await toAllergens(page, [12]);
      await expect(page.getByTestId("allergens-not-given")).toHaveCount(0);
      await expect(page.getByTestId("allergen-check")).toHaveCount(0);

      await allergens(request, { on: false });
      await toAllergens(page, [14, 11]);
      await expect(page.getByTestId("allergens-not-given")).toHaveCount(0);
      await expect(page.getByTestId("allergen-check")).toHaveCount(0);
    } finally {
      await allergens(request, { on: true, ask: "every_order" });
    }
  });
});

test.describe("a cloud from before the field", () => {
  test.beforeEach(() => test.skip(knows, "This cloud knows the field: run with CLOUD_BIN set to a build from before it."));

  test("every dish reads as it did", async ({ page }) => {
    await open(page, "en");
    const blank = await sheet(page, 14);
    await expect(blank).toContainText("No listed allergens");
    await expect(page.getByTestId("chooser-none")).toHaveCount(0);
    await expect(page.getByTestId("chooser-not-filled")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await toAllergens(page, [12, 14]);
    await expect(page.getByTestId("allergen-check")).toContainText("None of these items list an allergen. If you have an allergy, call the shop before ordering.");
    await expect(page.getByTestId("bill-not-filled")).toHaveCount(0);
  });
});
