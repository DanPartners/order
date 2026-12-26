import { expect, test, type Page } from "@playwright/test";
import { toPay } from "./checkout";
import { cardAsked, cardPaid, cloud, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";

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
  // A delivery is never paid at the door (DAN-118): by card.
  payments: { ...serving("collection").payments, delivery: { inPerson: false, card: true, bankTransfer: false } },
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
    await expect(delivery).toContainText(language === "en" ? "Brought to your door. Free delivery" : "送到府上。免運費");
    await expect(delivery).not.toContainText("£0.00");
    await picture(page, `free-${language}`, delivery);
    await owner(request, shop.token, SAVE, { s: settings(250, 0) });
    // The page anew: after a reload the bill is still up, with no bar to tap.
    await menu(page, language);
    await openBill(page);
    await expect(delivery).toContainText(language === "en" ? "Delivery £2.50" : "運費 £2.50");
    await expect(delivery).not.toContainText("£0.00");
    await owner(request, shop.token, SAVE, { s: settings(250, 1500) });
  });
}

for (const language of ["en", "zh"] as const) {
  test(`an address over 120 letters is kept whole, is said to be too long, and nothing is sent with it (${language}) (DAN-211, text 29)`, async ({ page, request }) => {
    const sent = await network(page);
    await menu(page, language);
    await add(page, 1);
    await add(page, 1);
    await openBill(page);
    await page.getByTestId("way-delivery").check();
    await toPay(page);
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
    // The shop has the order once Stripe says it is paid.
    await cardAsked(page);
    await cardPaid(request, shop);
    await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 20_000 });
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

for (const language of ["en", "zh"] as const) {
  test(`at 20 of one dish the dish, its sheet and the bill say that it is the most online (${language}) (DAN-211, text 29)`, async ({ page }) => {
    await network(page);
    await menu(page, language);
    const most = language === "en" ? "20 is the most online. For more, call the shop." : "網上每款最多 20 份。如需更多，請致電店舖。";
    await add(page, 81);
    for (let at = 1; at < 18; at += 1) await page.getByTestId("more-81").click();
    await expect(page.getByTestId("qty-81")).toHaveText("18");
    await expect(page.getByTestId("limit-81")).toHaveCount(0);
    // The dish's own sheet counts what is on the order already.
    const open = () => page.getByTestId("dish-81").locator("button[aria-haspopup='dialog']").click();
    await open();
    const sheet = page.getByTestId("dish-chooser");
    const plus = sheet.getByRole("button", { name: language === "en" ? "Add" : "加入", exact: true });
    await expect(sheet.getByTestId("chooser-limit")).toHaveCount(0);
    await plus.click();
    await expect(sheet.getByTestId("chooser-qty")).toHaveText("2");
    await expect(plus).toBeDisabled();
    await expect(sheet.getByTestId("chooser-limit")).toHaveText(most);
    await picture(page, `most-sheet-${language}`, sheet.getByTestId("chooser-limit"));
    await sheet.getByTestId("chooser-add").click();
    await expect(page.getByTestId("qty-81")).toHaveText("20");
    await expect(page.getByTestId("more-81")).toBeDisabled();
    await expect(page.getByTestId("limit-81")).toHaveText(most);
    await picture(page, `most-card-${language}`, page.getByTestId("limit-81"));
    await open();
    await expect(sheet.getByTestId("chooser-limit")).toHaveText(most);
    await expect(sheet.getByTestId("chooser-add")).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await openBill(page);
    const row = page.getByTestId("checkout-line").first();
    await expect(row.getByTestId("line-limit")).toHaveText(most);
    await expect(row.getByRole("button", { name: /[:：] ?81$/ }).nth(1)).toBeDisabled();
    await picture(page, `most-bill-${language}`, row.getByTestId("line-limit"));
  });
}

for (const language of ["en", "zh"] as const) {
  test(`at 30 lines a dish that needs a line of its own says why it cannot be added, and so does the bill (${language}) (DAN-211, text 29)`, async ({ page }) => {
    await network(page);
    await menu(page, language);
    const full = language === "en" ? "Your order has 30 lines, the most it takes. Send it, then add more." : "你的訂單已有 30 行，已達上限。請先送出，再加入其他項目。";
    for (let number = 200; number < 230; number += 1) await add(page, number);
    await add(page, 230);
    const sheet = page.getByTestId("dish-chooser");
    await expect(sheet.getByTestId("chooser-limit")).toHaveText(full);
    await expect(sheet.getByTestId("chooser-add")).toBeDisabled();
    await picture(page, `lines-sheet-${language}`, sheet.getByTestId("chooser-limit"));
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    // A dish already on the bill takes one more.
    await page.getByTestId("more-200").click();
    await expect(page.getByTestId("qty-200")).toHaveText("2");
    await openBill(page);
    await expect(page.getByTestId("checkout-line")).toHaveCount(30);
    await expect(page.getByTestId("basket-full")).toHaveText(full);
    await picture(page, `lines-bill-${language}`, page.getByTestId("basket-full"));
  });
}

test("a shop with no phone number is not to be called about a full note or 20 of a dish (DAN-211, text 29)", async ({ page, request }) => {
  await network(page);
  await owner(request, shop.token, SHOP, { p: { phone: "" } });
  await menu(page);
  await add(page, 81);
  for (let at = 1; at < 20; at += 1) await page.getByTestId("more-81").click();
  await expect(page.getByTestId("limit-81")).toHaveText("20 is the most online.");
  await openBill(page);
  await expect(page.getByTestId("line-limit")).toHaveText("20 is the most online.");
  await page.getByTestId("way-collection").check();
  await page.getByTestId("checkout-next").click();
  await page.getByTestId("add-note").click();
  await page.locator("#notes").fill("a".repeat(200));
  await expect(page.getByTestId("note")).toContainText("The note is full (200 letters).");
  await expect(page.getByTestId("note")).not.toContainText("call the shop");
  await owner(request, shop.token, SHOP, { p: { phone: PHONE_NUMBER } });
});

/** The tables of the tests below. One with guests at it stays on the plan (DAN-211, text 32). */
const laid: { id: string; name: string; areaId: null }[] = [];
for (const language of ["en", "zh"] as const) {
  test(`at a table the bill's peeking bar says all of a long refusal, on as many lines as it takes (${language}) (DAN-211, text 29)`, async ({ page, request, browser }) => {
    await owner(request, shop.token, SAVE, { s: { ...settings(250, 1500), table: true } });
    const table = `tlimit${Date.now()}${language}`;
    laid.push({ id: table, name: String(laid.length + 1), areaId: null });
    await owner(request, shop.token, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id } } }", { p: { areas: [], tables: laid } });
    const { tableCodes } = await owner<{ tableCodes: { tableId: string; code: string }[] }>(request, shop.token, "{ tableCodes { tableId code } }");
    const card = `/${shop.address}/t/${tableCodes.find((entry) => entry.tableId === table)!.code}`;
    // This phone stops hearing from the table, so its bill is behind when its guest presses.
    let deaf = false;
    await page.routeWebSocket(/\/graphql/, (socket) => {
      const server = socket.connectToServer();
      server.onMessage((message) => {
        if (!deaf) socket.send(message);
      });
    });
    await network(page);
    await page.goto(card);
    await expect(page.getByTestId("dish-81")).toBeAttached();
    if (language === "zh") await page.getByRole("button", { name: "中文", exact: true }).first().click();
    await add(page, 81);
    await expect(page.getByTestId("qty-81")).toHaveText("1");
    deaf = true;
    const friend = await (await browser.newContext()).newPage();
    await network(friend);
    await friend.goto(card);
    await expect(friend.getByTestId("in-order-81")).toBeAttached();
    for (let number = 200; number < 229; number += 1) {
      await add(friend, number);
      await expect(friend.getByTestId(`qty-${number}`)).toHaveText("1");
    }
    await add(page, 229);
    const said = page.getByTestId("cart-problem");
    await expect(said).toContainText(language === "en" ? "the most it takes. Send it, then add more." : "已達上限。請先送出，再加入其他項目。");
    // None of it is cut off, sideways or under the screen's edge.
    await expect(said).toBeInViewport({ ratio: 1 });
    expect(await said.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await picture(page, `told-${language}`, said);
    await friend.context().close();
  });
}
