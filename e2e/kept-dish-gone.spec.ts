import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { cloudShopOn, cloudShopSkip, itemId, makeCloudShop, owner, standInStripe, type CloudShop } from "./cloud-shop";

/*
 * A dish that sold out, left the menu or changed while an order waited on the phone is taken off it for good and named
 * (DAN-279), against the real cloud.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.use({ viewport: { width: 390, height: 844 } });

const LANGUAGES = ["en", "zh"] as const;
const SAYS = {
  en: "Just sold out, so taken off your order: 2 Mini vegetable spring rolls. No longer available, so taken off your order: 1 Crispy aromatic duck (quarter). Egg fried rice has changed, so it was taken off your order. Choose it again.",
  zh: "剛剛沽清，已從你的訂單移除：2 迷你菜春卷。已沽清或已下架，已從你的訂單移除：1 香酥鴨（四分一）。蛋炒飯的選項已更改，已從你的訂單移除。請重新選擇。",
};
const OLD = { en: "Something in your order is no longer available, so it was taken off.", zh: "你訂單裡有項目已沽清或已下架，已經移除。" };

const SIZE = (...choices: string[]) => ({ options: [{ id: "size", nameEn: "Size", kind: "one", choices: choices.map((id) => ({ id, nameEn: id })) }] });
const patch = (request: APIRequestContext, shop: CloudShop, id: string, p: Record<string, unknown>) =>
  owner(request, shop.token, "mutation($id: ID!, $p: ItemPatch!) { updateItem(id: $id, patch: $p) { id } }", { id, p });

async function open(page: Page, shop: CloudShop, language: (typeof LANGUAGES)[number]) {
  await standInStripe(page);
  await page.goto(`/${shop.address}`);
  await expect(page.getByTestId("dish-81")).toBeVisible();
  if (language === "zh") await page.getByRole("button", { name: "中文", exact: true }).first().click();
}
const kept = (page: Page) => page.evaluate(() => Object.keys(localStorage).flatMap((key) => (JSON.parse(localStorage.getItem(key) ?? "null") as { basket?: unknown[] } | null)?.basket ?? []));

for (const language of LANGUAGES) {
  test(`dishes that went while the page was closed are named, stay off, and are not put back (${language})`, async ({ page, request }) => {
    const shop = await makeCloudShop(request, "gone");
    const [duck, rolls, rice] = [await itemId(request, shop, 1), await itemId(request, shop, 2), await itemId(request, shop, 81)];
    await patch(request, shop, rice, SIZE("large", "regular"));
    await open(page, shop, language);
    await page.getByTestId("add-1").click();
    await page.getByTestId("add-2").click();
    await page.getByTestId("choose-81").click();
    await page.getByTestId("chooser-add").click();
    expect(await kept(page)).toHaveLength(3);
    await page.goto("about:blank");

    await patch(request, shop, rolls, { soldOut: true });
    await owner(request, shop.token, "mutation($id: ID!) { deleteItem(id: $id) }", { id: duck });
    await patch(request, shop, rice, SIZE("regular"));
    await page.goto(`/${shop.address}`);
    const note = page.getByTestId("taken-off");
    await expect(note).toHaveText(SAYS[language]);
    await expect(page.getByTestId("basket-bar")).toHaveCount(0);
    expect(await kept(page)).toEqual([]);

    // Back on sale: it is not put on the order by itself.
    await patch(request, shop, rolls, { soldOut: false });
    await page.reload();
    await expect(page.getByTestId("dish-2")).toBeVisible();
    await expect(page.getByTestId("basket-bar")).toHaveCount(0);

    // An order kept from before the names were kept with it.
    await page.evaluate(() => {
      const key = Object.keys(localStorage).find((name) => name.startsWith("dan.customer.v1:"))!;
      localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), basket: [{ number: 30, itemId: "long-gone", qty: 1, options: [], addons: [] }] }));
    });
    await page.reload();
    await expect(note).toHaveText(OLD[language]);
  });
}
