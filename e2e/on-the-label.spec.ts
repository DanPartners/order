import { expect, test, type Page } from "@playwright/test";
import { cloud, cloudShopOn, cloudShopSkip, itemId, makeCloudShop, owner, standInStripe, type CloudShop } from "./cloud-shop";

/**
 * What is sold ready packed has the words on its label on its sheet, before it
 * is added to the bill (DAN-311), against a real Dan cloud: as the shop typed
 * them, those of a set's items under their own names, and nothing where the
 * shop has typed none. DAN_PICTURES=<folder> also saves pictures there.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.use({ viewport: { width: 320, height: 568 } });

const COLA = "Carbonated soft drink with vegetable extracts\nIngredients: carbonated water, sugar, colour (E150d), caffeine\n330 ml\nStore in a cool, dry place\nMade by Harbour Drinks Ltd, Reading, RG2 7PW";
const CRISPS = "Ready salted crisps\nIngredients: potatoes, sunflower oil, salt\n32.5 g";
const MENU = `number,name_en,name_zh,price,category_en,category_zh,allergens,description_en,includes,sold_out
42,Cola,可樂,1.50,Drinks,飲品,,,,
43,Crisps,薯片,1.20,Snacks,零食,,,,
44,Oat bar,燕麥棒,1.80,Snacks,零食,gluten,,,
301,Lunch for one,一人午餐,6.00,Sets,套餐,,,81x1;42x2;43x1,`;

let shop: CloudShop;
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "label");
  const staff = <T,>(query: string, variables: Record<string, unknown> = {}) => owner<T>(request, shop.token, query, variables);
  const { importMenuCsv } = await staff<{ importMenuCsv: { id: string } }>("mutation($c: String!) { importMenuCsv(csv: $c) { id } }", { c: MENU });
  await staff("mutation($id: ID!) { publishMenuImport(id: $id) { id } }", { id: importMenuCsv.id });
  const change = async (number: number, patch: Record<string, unknown>) =>
    staff("mutation($id: ID!, $p: ItemPatch!) { updateItem(id: $id, patch: $p) { id } }", { id: await itemId(request, shop, number), p: patch });
  await change(42, { readyPacked: true, labelText: COLA });
  await change(43, { readyPacked: true, labelText: CRISPS });
  // Marked, and its words not typed yet: the owner is told, and a customer reads nothing that is not there.
  await change(44, { readyPacked: true });
  await request.dispose();
});

const sheet = (page: Page) => page.getByTestId("dish-chooser");
const label = (page: Page) => sheet(page).getByTestId("chooser-label");
async function open(page: Page, number: number) {
  await page.getByTestId(`dish-${number}`).locator('button[aria-haspopup="dialog"]').first().click();
  await expect(sheet(page)).toBeVisible();
}
async function shut(page: Page) {
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);
}

test("the sheet of a ready-packed item has the words on its label, line by line, and a set those of its items", async ({ page }) => {
  await standInStripe(page);
  await page.route(`${cloud}/graphql**`, (route) => route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": `10.133.7.${Math.floor(Math.random() * 250) + 1}` } }));
  await page.goto(`/${shop.address}`);
  for (const [language, title, colon] of [["en", "On the label", ": "], ["zh", "標籤資料", "："]] as const) {
    await page.getByRole("button", { name: language === "en" ? "EN" : "中文", exact: true }).first().click();
    await open(page, 42);
    await expect(label(page).getByText(title, { exact: true })).toBeVisible();
    const words = label(page).locator("p").nth(1);
    expect(await words.innerText()).toBe(COLA);
    await label(page).scrollIntoViewIfNeeded();
    // Every line stays in the sheet, however long.
    const out = await label(page).evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return Math.max(...[...range.getClientRects()].map((line) => line.right)) - element.closest("dialog")!.getBoundingClientRect().right;
    });
    expect(out).toBeLessThan(-16);
    if (process.env.DAN_PICTURES) {
      await page.waitForTimeout(700);
      await page.screenshot({ path: `${process.env.DAN_PICTURES}/label-${language}.png` });
    }
    await shut(page);

    // The set names whose label each is. The rice in it is made in the shop.
    await open(page, 301);
    await expect(label(page)).toHaveCount(2);
    await expect(label(page).first().locator("p").first()).toHaveText(`${title}${colon}${language === "en" ? "Cola" : "可樂"}`);
    await expect(label(page).last().locator("p").first()).toHaveText(`${title}${colon}${language === "en" ? "Crisps" : "薯片"}`);
    expect(await label(page).last().locator("p").nth(1).innerText()).toBe(CRISPS);
    await label(page).last().scrollIntoViewIfNeeded();
    if (process.env.DAN_PICTURES) {
      await page.waitForTimeout(700);
      await page.screenshot({ path: `${process.env.DAN_PICTURES}/label-set-${language}.png` });
    }
    await shut(page);
  }

  // Nothing for food made in the shop, nor for a label nobody has typed.
  for (const number of [81, 44]) {
    await open(page, number);
    await expect(label(page)).toHaveCount(0);
    await shut(page);
  }
});
