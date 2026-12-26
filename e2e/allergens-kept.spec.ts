import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { toCheck, toPay } from "./checkout";
import { cloud, cloudShopOn, cloudShopSkip, makeCloudShop, makeGoodsShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";
import { spills } from "./spills";

/**
 * The allergens of an order, from the menu to the bill it leaves: what an extra brings is said before it is taken
 * (DAN-310), the check before ordering goes item by item and wants the tick again for something added with nothing filled
 * in (DAN-309), and the order's page gives them again as the shop kept them, whatever the menu says since (DAN-308). A
 * shop that sells only goods says nothing about them. On shops of its own in a local Dan cloud (e2e/cloud-shop.ts).
 * DAN_PICTURES=<folder> also saves pictures there.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.use({ viewport: { width: 390, height: 844 } });

const PHONE = "020 7946 0000";
const SHOWN_PHONE = PHONE.replaceAll(" ", "\u00a0");
const LANGUAGES = ["en", "zh"] as const;
type Language = (typeof LANGUAGES)[number];

const ADD_ITEM = "mutation($i: NewItem!) { createItem(input: $i) { id } }";
const PATCH_ITEM = "mutation($id: ID!, $p: ItemPatch!) { updateItem(id: $id, patch: $p) { id } }";
const SET_ADDONS = "mutation($a: [AddonInput!]!) { updateAddons(addons: $a) { id } }";
const SET_ORDERING = "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }";

let shop: CloudShop;
let goods: CloudShop;
let extras: Record<string, unknown>[];
let cards: string[];
const staff = <T,>(request: APIRequestContext, of: CloudShop, query: string, variables: Record<string, unknown> = {}) => owner<T>(request, of.token, query, variables);

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(120_000);
  const request = await playwright.request.newContext();
  const category = async (of: CloudShop, nameEn: string, nameZh: string) =>
    (await staff<{ createCategory: { id: string } }>(request, of, "mutation($c: CategoryInput!) { createCategory(input: $c) { id } }", { c: { nameEn, nameZh } })).createCategory.id;
  const item = async (of: CloudShop, input: Record<string, unknown>) => (await staff<{ createItem: { id: string } }>(request, of, ADD_ITEM, { i: input })).createItem.id;
  const stock = async (of: CloudShop) => (await staff<{ catalog: { items: { id: string; number: number }[] } }>(request, of, "{ catalog { items { id number } } }")).catalog.items;

  shop = await makeCloudShop(request, "kept");
  await staff(request, shop, "mutation($p: ShopPatch!) { updateShop(patch: $p) { phone } }", { p: { phone: PHONE } });
  await staff(request, shop, SET_ORDERING, { s: { ...serving("collection"), table: true } });
  const plain = await category(shop, "Plain", "淨食");
  const rice = await item(shop, { number: 90, nameEn: "Plain rice", nameZh: "白飯", pricePence: 290, allergens: [], categoryId: plain });
  await staff(request, shop, PATCH_ITEM, { id: rice, p: { noAllergens: true } });
  await item(shop, { number: 91, nameEn: "Chicken curry", nameZh: "咖喱雞", pricePence: 820, allergens: [], categoryId: plain });
  const fried = (await stock(shop)).find((each) => each.number === 81)!.id;
  extras = [
    { id: "cheese", nameEn: "Extra cheese", nameZh: "加芝士", level: "item", targets: [rice], kind: "fixed", value: 80, allergens: ["milk"] },
    { id: "sauce", nameEn: "Extra sauce", nameZh: "加醬", level: "item", targets: [rice], kind: "fixed", value: 50 },
    { id: "noegg", nameEn: "No egg", nameZh: "走蛋", level: "item", targets: [fried], kind: "fixed", value: -30 },
  ];
  await staff(request, shop, SET_ADDONS, { a: extras });
  const tables = LANGUAGES.map((language, at) => ({ id: `tkept${language}${Date.now()}`, name: String(at + 1), areaId: null }));
  await staff(request, shop, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id } } }", { p: { areas: [], tables } });
  const { tableCodes } = await staff<{ tableCodes: { tableId: string; code: string }[] }>(request, shop, "{ tableCodes { tableId code } }");
  cards = tables.map((table) => tableCodes.find((each) => each.tableId === table.id)!.code);

  goods = await makeGoodsShop(request, "goods");
  await request.dispose();
});

/** A phone on an address of its own, at the menu in this language, with nothing kept from before. */
async function open(page: Page, of: CloudShop, language: Language, dish: number, at = "") {
  const caller = `10.125.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  await page.route(`${cloud}/graphql**`, (route) => route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } }));
  await standInStripe(page);
  await page.goto(`/${of.address}${at}`);
  await expect(page.getByTestId(`dish-${dish}`)).toBeVisible();
  if (language === "zh") await page.getByRole("button", { name: "中文", exact: true }).first().click();
}
const chooser = (page: Page) => page.getByTestId("dish-chooser");
async function sheet(page: Page, number: number) {
  await page.getByTestId(`dish-${number}`).locator('button[aria-haspopup="dialog"]').first().click();
  await expect(chooser(page)).toBeVisible();
}
/** One more, from its card: at once, or from its sheet where the card asks first. */
async function add(page: Page, number: number) {
  const once = page.getByTestId(`dish-${number}`).getByRole("button", { name: new RegExp(`^(Add: |加入：)${number} `) });
  if (await once.count()) return once.click();
  await page.getByTestId(`choose-${number}`).click();
  await chooser(page).getByTestId("chooser-add").click();
  await expect(chooser(page)).toHaveCount(0);
}
const phone = () => `07700 9${String(Math.floor(Math.random() * 100_000)).padStart(5, "0")}`;
/** From the check to the order's own page, paid at the shop. */
async function send(page: Page) {
  await toPay(page, { payWith: "at_shop" });
  const asked = page.getByTestId("checkout-details");
  if (await asked.count()) {
    await asked.locator('input[autocomplete="name"]').fill("Sam");
    await asked.locator('input[autocomplete="tel"]').fill(phone());
  }
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 10_000 });
}
/** Pictures at both phones' sizes of what `about` shows, with nothing cut off or run sideways. */
async function look(page: Page, name: string, about: ReturnType<Page["getByTestId"]>) {
  const folder = process.env.DAN_PICTURES ?? test.info().outputDir;
  for (const [width, height] of [[390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    await about.scrollIntoViewIfNeeded();
    await page.waitForTimeout(700);
    expect((await spills(page)).filter((entry) => !/^"(Appetisers|Rice|Plain|小食|飯|淨食)" off the page/.test(entry)), `${name} at ${width}`).toEqual([]);
    await page.screenshot({ path: `${folder}/${name}-${width}.png` });
  }
  await page.setViewportSize({ width: 390, height: 844 });
}

const WORDS = {
  en: {
    below: "What you choose below can add allergens.",
    cheese: "Allergens: Milk",
    sauce: "No allergens are given for: Extra sauce.",
    taken: "Extra cheese · Extra sauce",
    milk: "Milk",
    ask: `Some allergens are not given. Ask before you order: ${PHONE}.`,
    onBill: ["Allergens: Milk. Not given by the shop for Extra sauce", "Allergens: Cereals containing gluten, Eggs, Soya", "Allergens: Checked by the shop, none of the 14 to declare"],
    advice: `Some allergens are not given. Ask the shop before eating: ${SHOWN_PHONE}. If you have an allergy, ask about traces too.`,
    again: "Your order has changed. Read this and tick it again.",
    staff: "Some allergens are not given. Ask a member of staff before you order.",
    confirm: "I have checked the allergens. If I have an allergy, I will ask a member of staff before ordering.",
    blankOnBill: "Allergens: Not given by the shop",
    staffAdvice: "Some allergens are not given. Ask a member of staff before eating.",
  },
  zh: {
    below: "以下選擇可能會帶來致敏原。",
    cheese: "致敏原：奶 Milk",
    sauce: "以下項目未有致敏原資料：加醬。",
    taken: "加芝士 · 加醬",
    milk: "奶 Milk",
    ask: `部分致敏原資料未有提供。點餐前請先查詢：${PHONE}。`,
    onBill: ["致敏原：奶 Milk。店舖未有提供「加醬」的致敏原資料", "致敏原：含麩質穀物 Cereals containing gluten、蛋 Eggs、大豆 Soya", "致敏原：店舖已核對，並無 14 種法定致敏原中任何須申報的成分"],
    advice: `部分致敏原資料未有提供，食用前請先向店舖查詢：${SHOWN_PHONE}。如有過敏，亦請查詢微量致敏原。`,
    again: "你的訂單已更改，請查看後再次剔選。",
    staff: "部分致敏原資料未有提供。點餐前請先向員工查詢。",
    confirm: "我已查看致敏原。如有過敏，我會在點餐前向員工查詢。",
    blankOnBill: "致敏原：店舖未有提供",
    staffAdvice: "部分致敏原資料未有提供，食用前請先向員工查詢。",
  },
} as const;

for (const language of LANGUAGES) {
  const words = WORDS[language];

  test(`what an extra brings is said before it is taken, in the check, and on the bill as it was ordered (${language})`, async ({ page, request }) => {
    await open(page, shop, language, 90);
    // The rice has none of the 14, and an extra for it can bring one.
    await expect(page.getByTestId("allergens-90")).toBeVisible();
    await sheet(page, 90);
    await expect(page.getByTestId("chooser-can-add")).toHaveText(words.below);
    await expect(page.getByTestId("addon-allergens-cheese")).toHaveText(words.cheese);
    await expect(page.getByTestId("addon-not-filled-cheese")).toHaveCount(0);
    await expect(page.getByTestId("addon-not-filled-sauce")).toHaveText(words.sauce);
    await look(page, `extras-${language}`, page.getByTestId("addon-not-filled-sauce"));
    await page.getByTestId("addon-cheese").check();
    await page.getByTestId("addon-sauce").check();
    await page.getByTestId("chooser-add").click();
    await expect(chooser(page)).toHaveCount(0);
    // Money off an item is no food: there is nothing to say of it.
    await sheet(page, 81);
    await expect(page.getByTestId("addon-noegg")).toBeAttached();
    await expect(page.getByTestId("chooser-can-add")).toHaveCount(0);
    await expect(page.locator("[data-testid^='addon-not-filled-'], [data-testid^='addon-allergens-']")).toHaveCount(0);
    await page.getByTestId("addon-noegg").check();
    await page.getByTestId("chooser-add").click();
    await expect(chooser(page)).toHaveCount(0);
    await add(page, 90);

    // Each way an item is taken is a row of its own: the rice with its extras, and the rice alone.
    await page.getByTestId("basket-bar").click();
    await toCheck(page);
    const rows = page.getByTestId("allergen-item");
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText(words.taken);
    await expect(rows.nth(0).getByRole("listitem")).toHaveText([words.milk]);
    await expect(rows.nth(0).getByTestId("allergens-not-given")).toHaveText(words.sauce);
    await expect(rows.nth(1).getByRole("listitem")).toHaveCount(3);
    await expect(rows.nth(2).getByRole("listitem")).toHaveCount(0);
    await expect(page.getByTestId("allergens-ask")).toHaveText(words.ask);
    await expect(page.getByTestId("allergens-ask").getByRole("link")).toHaveAttribute("href", "tel:02079460000");
    await look(page, `check-${language}`, page.getByTestId("allergen-check"));

    // The shop takes the order: what the extras bring was among what was read. Its page gives the allergens again.
    await send(page);
    const said = page.getByTestId("bill-allergens");
    await expect(said).toHaveText([...words.onBill]);
    await expect(page.getByTestId("bill-advice")).toHaveText(words.advice);
    await look(page, `bill-${language}`, page.getByTestId("bill-advice"));
    // The bill saved as a picture has them too: drawn from the same words, so it is there to look at.
    const [saved] = await Promise.all([page.waitForEvent("download"), page.getByTestId("bill-save").click()]);
    await saved.saveAs(`${process.env.DAN_PICTURES ?? test.info().outputDir}/bill-saved-${language}.png`);

    // The owner changes the extra: a new order says so, and this one what was ordered.
    try {
      await staff(request, shop, SET_ADDONS, { a: extras.map((extra) => (extra.id === "cheese" ? { ...extra, allergens: ["fish"] } : { ...extra, noAllergens: true })) });
      await page.reload();
      await expect(said).toHaveText([...words.onBill]);
    } finally {
      await staff(request, shop, SET_ADDONS, { a: extras.map((extra) => ({ allergens: [], noAllergens: false, ...extra })) });
    }
  });

  test(`something added with nothing filled in asks for the tick again (${language})`, async ({ page }) => {
    // Beside the menu, where the order can change with the bill on the screen.
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page, shop, language, 90);
    await add(page, 81);
    await toCheck(page);
    const tick = page.getByTestId("allergen-confirm");
    await expect(tick).toBeChecked();
    await expect(page.getByTestId("allergens-not-given")).toHaveCount(0);
    // With extras on the menu the price is the shop's to work out, so the bill is at its first step after a change.
    const more = async () => {
      await add(page, 91);
      await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "order");
      await page.getByTestId("checkout-next").click();
      await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "check");
    };
    await more();
    await expect(page.getByTestId("allergens-not-given")).toHaveCount(1);
    await expect(tick).not.toBeChecked();
    await expect(page.getByTestId("confirm-problem")).toHaveText(words.again);
    await tick.check();
    // More of the same is nothing new to read.
    await more();
    await expect(tick).toBeChecked();
  });

  test(`at a table, it is a member of staff to ask, before ordering and after (${language})`, async ({ page }) => {
    await open(page, shop, language, 90, `/t/${cards[LANGUAGES.indexOf(language)]}`);
    await expect(page.getByTestId("ordering-for")).toBeVisible();
    await add(page, 91);
    await page.getByTestId("basket-bar").click();
    await toCheck(page);
    await expect(page.getByTestId("allergens-ask")).toHaveText(words.staff);
    await expect(page.getByTestId("allergen-check").locator("label")).toHaveText(words.confirm);
    await look(page, `check-table-${language}`, page.getByTestId("allergen-check"));
    await send(page);
    await expect(page.getByTestId("bill-allergens")).toHaveText(words.blankOnBill);
    await expect(page.getByTestId("bill-advice")).toHaveText(words.staffAdvice);
  });
}

test("a shop that sells only goods says nothing about allergens, from the menu to the bill", async ({ page }) => {
  await open(page, goods, "en", 201);
  await expect(page.getByTestId("allergens-201")).toHaveCount(0);
  await sheet(page, 201);
  await expect(page.getByTestId("chooser-allergens")).toHaveCount(0);
  await expect(chooser(page)).not.toContainText(/allergen/i);
  await page.getByTestId("chooser-add").click();
  await expect(chooser(page)).toHaveCount(0);
  await page.getByTestId("basket-bar").click();
  await toCheck(page);
  await expect(page.getByTestId("allergen-check")).toHaveCount(0);
  await send(page);
  await expect(page.getByTestId("bill-row")).toHaveCount(1);
  await expect(page.getByTestId("bill-allergens")).toHaveCount(0);
  await expect(page.getByTestId("bill-advice")).toHaveCount(0);
});
