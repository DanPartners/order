import { expect, test, type Page } from "@playwright/test";
import { toPay } from "./checkout";
import { cloud, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";

/**
 * The bill says what is missing for a delivery, and never cuts what was typed without a word (DAN-211, text 29),
 * against a real Dan cloud: the minimum, an address and a note that are too long, 20 of one dish and 30 lines.
 *
 * DAN_PICTURES=<folder> also saves pictures there.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.describe.configure({ timeout: 240_000 });

const SAVE = "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }";
const SHOP = "mutation($p: ShopPatch!) { updateShop(patch: $p) { phone } }";
const PHONE_NUMBER = "0118 496 0123";
const settings = (fee: number, minimum: number) => ({
  ...serving("collection"),
  delivery: true,
  deliveryFeePence: fee,
  deliveryMinimumPence: minimum,
  cashOnDelivery: true,
  payments: { ...serving("collection").payments, delivery: { inPerson: true, card: true, bankTransfer: false } },
});

let shop: CloudShop;
let madeAt = 0;
// The cloud closes a shop that has had no dashboard open for five minutes: a case that starts when the shop is three
// minutes old gets a new one.
test.beforeEach(async ({ playwright }) => {
  if (Date.now() - madeAt < 3 * 60_000) return;
  const request = await playwright.request.newContext();
  const started = Date.now();
  shop = await makeCloudShop(request, "limits");
  await owner(request, shop.token, SAVE, { s: settings(250, 1500) });
  await owner(request, shop.token, SHOP, { p: { phone: PHONE_NUMBER } });
  // Thirty-one dishes more, for a bill of thirty lines and one that does not fit.
  const { createCategory } = await owner<{ createCategory: { id: string } }>(request, shop.token, "mutation($c: CategoryInput!) { createCategory(input: $c) { id } }", { c: { nameEn: "More", nameZh: "更多" } });
  for (let number = 200; number <= 230; number += 1) {
    await owner(request, shop.token, "mutation($i: NewItem!) { createItem(input: $i) { id } }", { i: { number, nameEn: `Plain dish ${number}`, nameZh: "小菜", pricePence: 100, allergens: [], categoryId: createCategory.id } });
  }
  madeAt = started;
  await request.dispose();
});

const SMALL = { width: 320, height: 568 };

async function network(page: Page) {
  const caller = `10.120.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  const sent = { orders: 0 };
  await standInStripe(page);
  await page.route(`${cloud}/graphql**`, (route) => {
    if ((route.request().postData() ?? "").includes("placeOrder")) sent.orders += 1;
    return route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } });
  });
  await page.setViewportSize(SMALL);
  return sent;
}

type Language = "en" | "zh";
async function menu(page: Page, language: Language = "en") {
  await page.goto(`/${shop.address}`);
  await expect(page.getByTestId("dish-81")).toBeAttached();
  if (language === "zh") await page.getByRole("button", { name: "中文", exact: true }).first().click();
}
const add = (page: Page, number: number) => page.getByRole("button", { name: new RegExp(`^(Add: |加入.*)${number} `) }).first().click();
async function openBill(page: Page) {
  await page.getByTestId("basket-bar").click();
  await expect(page.getByTestId("checkout-line").first()).toBeInViewport();
}
const step = (page: Page) => page.getByTestId("checkout-step");

async function picture(page: Page, name: string, at: ReturnType<Page["getByTestId"]>) {
  if (!process.env.DAN_PICTURES) return;
  for (const [width, height] of [
    [320, 568],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(700);
    await at.first().evaluate((element) => element.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${process.env.DAN_PICTURES}/${name}-${width}.png` });
  }
  await page.setViewportSize(SMALL);
}

for (const language of ["en", "zh"] as const) {
  test(`under the minimum the bill says how much more food is missing, and "Continue" brings that into view (${language}) (DAN-211, text 29)`, async ({ page }) => {
    await network(page);
    await menu(page, language);
    await add(page, 1);
    await openBill(page);
    await page.getByTestId("way-delivery").check();
    const short = page.getByTestId("below-minimum");
    await expect(short).toHaveText(language === "en" ? "Add £3.20 more food for delivery. The £15.00 minimum is without the delivery charge." : "外送最低消費為 £15.00（不包括運費），還差 £3.20。");
    await page.getByTestId("checkout-next").click();
    await expect(short).toBeInViewport({ ratio: 1 });
    await expect(step(page)).toHaveAttribute("data-step", "order");
    await picture(page, `short-${language}`, short);
  });
}

for (const language of ["en", "zh"] as const) {
  test(`no minimum is not said as £0.00, and no charge is said as free delivery (${language}) (DAN-211, text 29)`, async ({ page, request }) => {
    await network(page);
    await owner(request, shop.token, SAVE, { s: settings(0, 0) });
    await menu(page, language);
    await add(page, 1);
    await openBill(page);
    const delivery = page.locator("label", { has: page.getByTestId("way-delivery") });
    await expect(delivery).toContainText(language === "en" ? "Brought to your door. Free delivery" : "送到府上。 免運費");
    await expect(delivery).not.toContainText("£0.00");
    await picture(page, `free-${language}`, delivery);
    await owner(request, shop.token, SAVE, { s: settings(250, 0) });
    await page.reload();
    await openBill(page);
    await expect(delivery).toContainText(language === "en" ? "Delivery £2.50" : "運費 £2.50");
    await expect(delivery).not.toContainText("£0.00");
    await owner(request, shop.token, SAVE, { s: settings(250, 1500) });
  });
}

for (const language of ["en", "zh"] as const) {
  test(`an address over 120 letters is kept whole, is said to be too long, and nothing is sent with it (${language}) (DAN-211, text 29)`, async ({ page }) => {
    const sent = await network(page);
    await menu(page, language);
    await add(page, 1);
    await add(page, 1);
    await openBill(page);
    await page.getByTestId("way-delivery").check();
    await toPay(page, { payWith: "at_shop" });
    await page.waitForTimeout(700);
    const long = `27 Long Road, ${"Lower Caversham, ".repeat(7)}use the back door, code 4417`;
    expect(long.length).toBeGreaterThan(120);
    await page.locator("#address").fill(long);
    await page.locator("#postcode").fill("RG1 8EA");
    await page.locator("#name").fill("Dev Patel");
    await page.locator("#phone").fill("07700 900111");
    const words = page.locator("#address-error");
    await expect(words).toHaveText(language === "en" ? "Up to 120 letters. Go back one step to put directions in the note for the shop." : "最多 120 個字。指示請返回上一步，寫在給店舖的備註。");
    await expect(page.locator("#address")).toHaveValue(long);
    await page.getByTestId("send-order").click();
    await expect(words).toBeInViewport({ ratio: 1 });
    await expect(step(page)).toHaveAttribute("data-step", "pay");
    await page.waitForTimeout(500);
    expect(sent.orders).toBe(0);
    await picture(page, `address-${language}`, words);
    await page.locator("#address").fill("27 Long Road");
    await expect(words).toHaveCount(0);
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
    expect(sent.orders).toBe(1);
  });
}

for (const language of ["en", "zh"] as const) {
  test(`the note is three lines high, says that it is full, keeps what is pasted, and holds the order until it fits (${language}) (DAN-211, text 29)`, async ({ page }) => {
    await network(page);
    await menu(page, language);
    await add(page, 1);
    await openBill(page);
    await page.getByTestId("way-collection").check();
    await page.getByTestId("checkout-next").click();
    await page.getByTestId("allergen-confirm").check();
    await page.getByTestId("add-note").click();
    const note = page.locator("textarea#notes");
    await expect(note).toHaveAttribute("rows", "3");
    const full = language === "en" ? "The note is full (200 letters). For anything more, call the shop." : "備註已滿（最多 200 字）。如需補充，請致電店舖。";
    await note.fill("a".repeat(199));
    await expect(page.getByTestId("note")).not.toContainText(full);
    await note.fill("a".repeat(200));
    await expect(page.getByTestId("note")).toContainText(full);
    const pasted = `${"b".repeat(220)} MY DAUGHTER IS ALLERGIC TO SESAME`;
    await note.fill(pasted);
    await expect(note).toHaveValue(pasted);
    await expect(page.getByTestId("note")).toContainText(full);
    await picture(page, `note-${language}`, note);
    await page.getByTestId("pay-at_shop").click();
    await expect(step(page)).toHaveAttribute("data-step", "check");
    await expect(page.locator("#notes-error")).toBeInViewport({ ratio: 1 });
    await note.fill("No sesame,\nplease");
    await expect(note).toHaveValue("No sesame, please");
    await note.press("Enter");
    await expect(note).not.toBeFocused();
    await expect(step(page)).toHaveAttribute("data-step", "check");
    await page.getByTestId("pay-at_shop").click();
    await expect(step(page)).toHaveAttribute("data-step", "pay");
  });
}
