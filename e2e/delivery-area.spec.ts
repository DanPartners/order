import { expect, test, type Page } from "@playwright/test";
import { toPay } from "./checkout";
import { cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, type CloudShop } from "./cloud-shop";
import { spills } from "./spills";

/**
 * How far a shop delivers (DAN-211, text 33), in the shop's own words, on a
 * shop of the spec's own in a local Dan cloud (e2e/cloud-shop.ts): read at the
 * top of the menu, by the choice of delivery or under the items where there is
 * no choice, and above the address, all before anything is paid. No payment.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.setTimeout(120_000);

const AREA = ["Delivery area: within 3 miles", "外送範圍：3 英里內，或 RG1 至 RG6。"];
const SAVE = "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }";

const delivers = (collection: boolean) => {
  const base = serving("collection");
  return { ...base, collection, delivery: true, deliveryFeePence: 250, deliveryMinimumPence: 1500, deliveryAreaEn: "within 3 miles", deliveryAreaZh: "3 英里內，或 RG1 至 RG6。", payments: { ...base.payments, delivery: { inPerson: false, card: true, bankTransfer: false } } };
};

let shop: CloudShop;
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "area");
  await owner(request, shop.token, SAVE, { s: delivers(true) });
  await request.dispose();
});

const speak = (page: Page, language: "en" | "zh") => page.getByRole("button", { name: language === "en" ? "EN" : "中文", exact: true }).click();

/** At the smallest phone: the words are there, nothing spills, and a picture where asked for (DAN_LOOK=<a folder>). */
async function look(page: Page, state: string, language: "en" | "zh", area: ReturnType<Page["getByTestId"]>) {
  await page.evaluate(() => document.fonts.ready);
  await area.scrollIntoViewIfNeeded();
  await expect(area).toContainText(AREA[language === "en" ? 0 : 1]);
  await expect.poll(() => spills(page), { message: `${state} in ${language}`, timeout: 6_000 }).toEqual([]);
  if (!process.env.DAN_LOOK) return;
  // A step of the bill slides in: the picture is taken once it stands.
  await page.waitForTimeout(700);
  await area.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${process.env.DAN_LOOK}/${state}-${language}.png` });
}

/** A bill big enough to be delivered, open on a small phone, in this language: chosen on the menu, as the bill covers its bar. */
async function bill(page: Page, language: "en" | "zh", menu = false) {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto(`/${shop.address}`);
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  await expect(page.getByTestId("menu-head")).toContainText(AREA[0], { timeout: 15_000 });
  await speak(page, language);
  if (menu) await look(page, "area-menu", language, page.getByTestId("menu-head"));
  for (let at = 0; at < 4; at += 1) await page.getByRole("button", { name: language === "en" ? /^Add: 2 / : /^加入\D*2 / }).first().click();
  await page.goto(`/${shop.address}/checkout`);
  await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "order");
}

test("a customer reads how far the shop delivers on the menu, by the choice and above the address", async ({ page }) => {
  for (const language of ["en", "zh"] as const) {
    await bill(page, language, true);
    await expect(page.getByTestId("delivery-area")).toHaveCount(0);
    await look(page, "area-choice", language, page.getByTestId("checkout-way"));
    await page.getByTestId("way-delivery").check();
    await toPay(page, { payWith: "card" });
    await look(page, "area-address", language, page.getByTestId("delivery-address").getByTestId("delivery-area"));
  }
});

test("where a shop only delivers, the words stand under the items", async ({ page, request }) => {
  await owner(request, shop.token, SAVE, { s: delivers(false) });
  for (const language of ["en", "zh"] as const) {
    await bill(page, language);
    await expect(page.getByTestId("checkout-way")).toHaveCount(0);
    await look(page, "area-only", language, page.getByTestId("delivery-area"));
  }
});
