import { expect, test, type Browser, type Page } from "@playwright/test";
import { toCheck, toPay } from "./checkout";
import { cardAsked, cloud, cloudCommand, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";

/**
 * The last step of the checkout (DAN-211, text 44), against a real Dan cloud
 * with Stripe stood in for: a wallet never charges a total that was not on the
 * screen when its sheet opened, Pay with no card typed says what is missing
 * and shows the form, a table's bill changed by somebody else says so by the
 * button, and a typed card is still there after a step back.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.describe.configure({ timeout: 180_000 });

const SMALL = { width: 320, height: 568 };
const PHONE = { width: 390, height: 844 };
const SAVE = "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }";
const SERVICE = { id: "service", nameEn: "Service charge", nameZh: "服務費", level: "bill", kind: "percent", value: 1000, auto: true, required: true };
type Language = "en" | "zh";

const both = { ...serving("table"), collection: true, delivery: true, deliveryFeePence: 250, deliveryMinimumPence: 0 };
const CHARGES = "mutation($a: [AddonInput!]!) { updateAddons(addons: $a) { id } }";

let shop: CloudShop;
/** The card of each table, the first for table 1. */
let cards: string[];
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "laststep");
  await owner(request, shop.token, SAVE, { s: both });
  // With Call staff, which is part of Dan Pro. A running cloud takes up to a minute to know the plan.
  cloudCommand(["shop", "plan", shop.address, "pro"]);
  await expect
    .poll(async () => {
      const calls = { query: "mutation($k: [TableCallKind!]!) { setTableCalls(on: true, kinds: $k) { on } }", variables: { k: ["water"] } };
      const answer = await request.post(`${cloud}/graphql`, { headers: { authorization: `Bearer ${shop.token}` }, data: calls });
      return ((await answer.json()) as { errors?: unknown }).errors;
    }, { timeout: 90_000, intervals: [2000] })
    .toBeUndefined();
  const tables = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ id: `tlast${Date.now()}${n}`, name: String(n), areaId: null }));
  await owner(request, shop.token, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id } } }", { p: { areas: [], tables } });
  const { tableCodes } = await owner<{ tableCodes: { tableId: string; code: string }[] }>(request, shop.token, "{ tableCodes { tableId code } }");
  cards = tables.map((table) => tableCodes.find((entry) => entry.tableId === table.id)!.code);
  await request.dispose();
});

type Stub = { wallet: string[]; confirms: unknown[]; sheet: string | null; checks: boolean; agree: () => void };
const seen = (page: Page) => page.evaluate(() => (window as unknown as { stubStripe: Stub }).stubStripe);
const agree = (page: Page) => page.evaluate(() => (window as unknown as { stubStripe: Stub }).stubStripe.agree());
const set = (page: Page, what: Partial<Stub>) => page.evaluate((change) => void Object.assign((window as unknown as { stubStripe: Stub }).stubStripe, change), what);

/** A phone of its own, on an address of its own. Gives how many orders it has sent. */
async function phone(page: Page, { size = PHONE, wallet }: { size?: typeof PHONE; wallet?: "applePay" | "googlePay" } = {}) {
  const caller = `10.116.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  const sent = { orders: 0 };
  await page.route(`${cloud}/graphql**`, (route) => {
    if ((route.request().postData() ?? "").includes("placeOrder")) sent.orders += 1;
    return route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } });
  });
  await standInStripe(page);
  if (wallet) await page.addInitScript((which) => void ((window as unknown as { stubWallet: string }).stubWallet = which), wallet);
  await page.setViewportSize(size);
  return sent;
}

const step = (page: Page) => page.getByTestId("checkout-step");
const add = (page: Page, number: number) => page.getByRole("button", { name: new RegExp(`^(Add: |加入.*)${number} `) }).first().click();
const chinese = (page: Page) => page.getByRole("button", { name: "中文", exact: true }).first().click();
/** The cloud takes 3 orders from one number in 10 minutes. */
const anyPhone = () => `07700 900${200 + Math.floor(Math.random() * 700)}`;
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth);

/** This phone at a table, by its card. */
async function sit(page: Page, table: number, language: Language = "en") {
  await page.goto(`/${shop.address}/t/${cards[table - 1]}`);
  await expect(page.getByTestId("ordering-for")).toBeVisible();
  if (language === "zh") await chinese(page);
}

/** Somebody else at the same table, on a phone of their own. */
async function friend(browser: Browser, table: number) {
  const page = await (await browser.newContext()).newPage();
  await phone(page);
  await sit(page, table);
  return page;
}
async function takeOff(page: Page, number: number) {
  if ((await page.getByTestId("bill").getAttribute("data-bill-state")) === "peek") await page.getByTestId("basket-bar").click();
  await page.getByTestId("checkout-line").getByRole("button", { name: `Remove one: ${number}`, exact: true }).click();
}

const TOTAL_NOW = {
  en: (sum: string) => `The total is now ${sum}. Nothing has been charged. If that is right, press Pay.`,
  zh: (sum: string) => `總額現在是 ${sum}，尚未扣款。如無問題，請按「付款」。`,
};
const CHANGED = {
  en: (sum: string) => `Someone at your table changed the order. It is now ${sum}.`,
  zh: (sum: string) => `同枱有人更改了訂單，現在是 ${sum}。`,
};
const SEE = { en: "See the order", zh: "查看訂單" };
const EMPTIED = { en: "Someone at your table took the last item off the bill.", zh: "同枱有人移除了帳單上最後一項。" };

for (const [language, table] of [["en", 1], ["zh", 2]] as const) {
  test(`a friend adds a dish while the wallet's sheet is open: no order is placed, and the page says the new total (${language})`, async ({ page, browser }) => {
    const sent = await phone(page, { size: SMALL, wallet: "applePay" });
    await sit(page, table, language);
    await add(page, 81);
    await page.getByTestId("basket-bar").click();
    await toPay(page);
    await set(page, { sheet: "held" });
    const wallet = page.getByTestId("wallet-buttons").getByRole("button");
    await wallet.click();
    await expect.poll(async () => (await seen(page)).wallet).toEqual(["opened"]);
    const ben = await friend(browser, table);
    await add(ben, 81);
    await expect(page.getByTestId("checkout-total")).toHaveText("£7.80");
    await agree(page);
    await expect(page.getByTestId("pay-failed")).toHaveText(TOTAL_NOW[language]("£7.80"));
    await expect(page.getByTestId("pay-failed")).toBeInViewport({ ratio: 1 });
    expect((await seen(page)).wallet).toEqual(["opened", "failed"]);
    expect((await seen(page)).confirms).toHaveLength(0);
    expect(sent.orders).toBe(0);
    await page.waitForTimeout(500);
    expect(await wide(page)).toBeLessThanOrEqual(320);
    await page.screenshot({ path: test.info().outputPath("total-now.png") });

    // Opened again, at the total that is shown: changed and changed back meanwhile, it goes through.
    await wallet.click();
    await expect.poll(async () => (await seen(page)).wallet).toEqual(["opened", "failed", "opened"]);
    await add(ben, 2);
    await expect(page.getByTestId("checkout-total")).toHaveText("£12.00");
    await takeOff(ben, 2);
    await expect(page.getByTestId("checkout-total")).toHaveText("£7.80");
    await agree(page);
    await cardAsked(page);
    expect(sent.orders).toBe(1);
    await ben.context().close();
  });
}

for (const [language, wallet, size] of [["en", undefined, PHONE], ["en", "applePay", SMALL], ["zh", "googlePay", SMALL], ["zh", undefined, PHONE]] as const) {
  const name = wallet === "applePay" ? "Apple Pay" : "Google Pay";
  const words = (language === "en" ? "Fill in your payment details." : "請填寫付款資料。") + (!wallet ? "" : language === "en" ? ` Or use ${name}.` : `或使用 ${name}。`);
  test(`Pay with no card typed on a delivery shows the form and says "${words}" (${size.width} wide)`, async ({ page }) => {
    const sent = await phone(page, { size, wallet });
    await page.goto(`/${shop.address}`);
    if (language === "zh") await chinese(page);
    await add(page, 81);
    await page.getByTestId("basket-bar").click();
    await page.getByTestId("way-delivery").check();
    await toPay(page);
    await set(page, { checks: true });
    await page.locator("#address").fill("27 Long Road");
    await page.locator("#postcode").fill("RG1 8EA");
    await page.locator("#name").fill("Raj Patel");
    await page.locator("#phone").fill(anyPhone());
    const send = page.getByTestId("send-order");
    await expect(send).toBeEnabled();
    const at = (await send.boundingBox())!;
    const says = page.getByTestId("pay-fill-in");
    const formInSight = () =>
      expect
        .poll(async () => {
          const form = (await page.getByTestId("stripe-methods").boundingBox())!;
          const said = (await says.boundingBox())!;
          const top = (await page.getByTestId("bill").boundingBox())!.y;
          return form.y >= top && form.y + form.height <= said.y + 1;
        })
        .toBe(true);
    await send.click();
    await expect(says).toHaveText(words);
    await expect(says).toBeInViewport({ ratio: 1 });
    await formInSight();
    // The button is where it was: a second press lands on it.
    expect((await send.boundingBox())!.y).toBeCloseTo(at.y, 0);
    await page.waitForTimeout(600);
    expect(await wide(page)).toBeLessThanOrEqual(size.width);
    await page.screenshot({ path: test.info().outputPath("fill-in.png") });
    expect(sent.orders).toBe(0);

    // Once the card is whole there is nothing left to say, and it is paid.
    await page.getByLabel("Stand-in card number").fill("4242424242424242");
    await expect(says).toHaveCount(0);
    await send.click();
    await cardAsked(page);
    expect(sent.orders).toBe(1);
  });
}

test("Pay by the keyboard's own key on a small phone: the keyboard goes, and the message is in sight even while there is room for little else", async ({ page }) => {
  await phone(page, { size: SMALL, wallet: "applePay" });
  await page.goto(`/${shop.address}`);
  await add(page, 81);
  await page.getByTestId("basket-bar").click();
  await page.getByTestId("way-delivery").check();
  await toPay(page);
  await set(page, { checks: true });
  await page.locator("#address").fill("27 Long Road");
  await page.locator("#postcode").fill("RG1 8EA");
  await page.locator("#name").fill("Raj Patel");
  await page.locator("#phone").fill(anyPhone());
  await expect(page.getByTestId("send-order")).toBeEnabled();
  // A browser that makes the page smaller for its keyboard.
  await page.setViewportSize({ width: 320, height: 320 });
  await page.locator("#phone").press("Enter");
  await expect(page.getByTestId("pay-fill-in")).toHaveText("Fill in your payment details. Or use Apple Pay.");
  await expect(page.getByTestId("pay-fill-in")).toBeInViewport({ ratio: 1 });
  await page.waitForTimeout(500);
  await expect(page.getByTestId("pay-fill-in")).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: test.info().outputPath("with-keyboard.png") });
  // No field has the focus any more, so a phone puts its keyboard away.
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("INPUT");
});

for (const [language, table, which] of [["en", 3, "plain"], ["zh", 4, "plain"], ["en", 7, "charged"]] as const) {
  const [one, two] = which === "plain" ? ["£3.90", "£8.10"] : ["£4.29", "£8.91"];
  test(`somebody else at the table changes the bill on the last step: a line by the button says so, with the way to the dishes (${language}${which === "charged" ? ", a shop with a service charge" : ""})`, async ({ page, browser, request }) => {
    // With a charge of its own, the shop works out each bill.
    if (which === "charged") await owner(request, shop.token, CHARGES, { a: [SERVICE] });
    await phone(page, { size: SMALL });
    await sit(page, table, language);
    const ben = await friend(browser, table);
    await add(page, 81);
    await add(page, 81);
    await page.getByTestId("basket-bar").click();
    // Their own change, on the first step, brings no such line.
    await page.getByTestId("checkout-line").getByRole("button", { name: /^(Remove one|減一份): 81$/ }).click();
    await expect(page.getByTestId("checkout-total")).toHaveText(one);
    await toPay(page);
    const line = page.getByTestId("table-changed");
    await page.waitForTimeout(400);
    await expect(line).toHaveCount(0);
    const send = page.getByTestId("send-order");
    await expect(send).toBeEnabled();
    const at = (await send.boundingBox())!;

    // The same allergens as the rice, so the tick still stands.
    await add(ben, 2);
    await expect(line).toContainText(CHANGED[language](two));
    await expect(step(page)).toHaveAttribute("data-step", "pay");
    await expect(page.getByTestId("checkout-total")).toHaveText(two);
    await expect(line).toBeInViewport({ ratio: 1 });
    expect((await send.boundingBox())!.y).toBeCloseTo(at.y, 0);
    await page.waitForTimeout(500);
    expect(await wide(page)).toBeLessThanOrEqual(320);
    await page.screenshot({ path: test.info().outputPath("changed.png") });
    const see = line.getByRole("button", { name: SEE[language] });
    expect((await see.boundingBox())!.height).toBeGreaterThanOrEqual(43.9);
    await see.click();
    await expect(step(page)).toHaveAttribute("data-step", "order");
    await expect(page.getByTestId("checkout-line")).toHaveCount(2);
    // Seen: not said again.
    await toPay(page);
    await expect(line).toHaveCount(0);

    // As it was again, there is nothing to say.
    await add(ben, 2);
    await expect(line).toBeVisible();
    await takeOff(ben, 2);
    await expect(line).toHaveCount(0);

    // The last dishes go: the bill closes, and the menu says why.
    await takeOff(ben, 2);
    await expect(page.getByTestId("checkout-line").or(line)).toHaveCount(1);
    await takeOff(ben, 81);
    const emptied = page.getByTestId("cart-emptied-note");
    await expect(emptied).toContainText(EMPTIED[language]);
    await expect(emptied).toBeInViewport({ ratio: 1 });
    await page.waitForTimeout(500);
    // Call staff, at the foot of the menu too, makes room for it.
    const [note, bell] = [(await emptied.boundingBox())!, (await page.getByTestId("call-staff-open").boundingBox())!];
    expect(bell.y + bell.height).toBeLessThanOrEqual(note.y - 4);
    expect(await wide(page)).toBeLessThanOrEqual(320);
    await page.screenshot({ path: test.info().outputPath("emptied.png") });
    // Whoever took it off is not told so.
    await expect(ben.getByTestId("cart-emptied-note")).toHaveCount(0);
    // Something on the bill again, and it goes.
    await add(page, 81);
    await expect(emptied).toHaveCount(0);
    await ben.context().close();
    if (which === "charged") await owner(request, shop.token, CHARGES, { a: [] });
  });
}

test("beside the menu, the guest's own dish added while paying brings no line, and a friend's does", async ({ page, browser }) => {
  await phone(page, { size: { width: 1280, height: 900 } });
  await sit(page, 5);
  await add(page, 81);
  await toPay(page);
  await add(page, 2);
  await expect(page.getByTestId("checkout-total")).toHaveText("£8.10");
  await page.waitForTimeout(600);
  await expect(page.getByTestId("table-changed")).toHaveCount(0);
  const ben = await friend(browser, 5);
  await add(ben, 81);
  await expect(page.getByTestId("table-changed")).toContainText(CHANGED.en("£12.00"));
  await ben.context().close();
});

test("a typed card is still there after a step back and on again, after a friend's new allergen, and at a new total", async ({ page, browser }) => {
  await phone(page);
  await sit(page, 6);
  await add(page, 2);
  await page.getByTestId("basket-bar").click();
  await toPay(page);
  const card = page.getByLabel("Stand-in card number");
  await card.fill("4242");
  await page.getByTestId("checkout-back").click();
  await expect(step(page)).toHaveAttribute("data-step", "check");
  await expect(card).toBeHidden();
  // All the way back, one more of the dish, and another way to pay looked at.
  await page.getByTestId("checkout-back").click();
  await page.getByTestId("checkout-line").getByRole("button", { name: "Add: 2" }).click();
  await expect(page.getByTestId("checkout-total")).toHaveText("£8.40");
  await toPay(page, { payWith: "at_shop" });
  await expect(card).toBeHidden();
  await expect(page.getByTestId("send-order")).toBeEnabled();
  await page.getByTestId("checkout-back").click();
  await toPay(page);
  await expect(card).toHaveValue("4242");
  await expect(card).toBeVisible();
  await expect(page.getByTestId("card-again")).toHaveCount(0);
  await expect(page.getByTestId("send-order")).toContainText("£8.40");

  // Eggs are new: ticked again on the second step, and the card is there still.
  const jo = await friend(browser, 6);
  await add(jo, 81);
  await expect(step(page)).toHaveAttribute("data-step", "check");
  await expect(page.getByTestId("confirm-problem")).toBeVisible();
  await toPay(page);
  await expect(card).toHaveValue("4242");
  await expect(page.getByTestId("card-again")).toHaveCount(0);
  await expect(page.getByTestId("table-changed")).toContainText(CHANGED.en("£12.30"));

  // The bill put down and opened again.
  await page.getByTestId("bill-close").click();
  await page.getByTestId("basket-bar").click();
  await toPay(page);
  await expect(card).toHaveValue("4242");
  await jo.context().close();
});

test("a card form made anew while it was hidden says that the card has to be typed again", async ({ page }) => {
  await phone(page, { size: { width: 834, height: 1194 } });
  await page.goto(`/${shop.address}`);
  await add(page, 81);
  await page.getByTestId("basket-bar").click();
  await page.getByTestId("way-collection").check();
  await toPay(page);
  await page.getByLabel("Stand-in card number").fill("4242");
  await page.getByTestId("checkout-back").click();
  await page.setViewportSize({ width: 1194, height: 834 });
  await toCheck(page);
  await toPay(page);
  await expect(page.getByLabel("Stand-in card number")).toHaveValue("");
  await expect(page.getByTestId("card-again")).toHaveText("The card form has loaded again. Please type your card again.");
});
