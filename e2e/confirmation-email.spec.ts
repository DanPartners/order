import { expect, test, type Page } from "@playwright/test";
import { toPay } from "./checkout";
import { cardAsked, cardPaid, cloud, cloudShopOn, cloudShopSkip, emailsTo, fakeResend, makeCloudShop, owner, resendSkip, serving, standInStripe, type CloudShop } from "./cloud-shop";
import { spills } from "./spills";

/**
 * A confirmation of the order by email, for a customer who wants one (DAN-313),
 * against a real Dan cloud with Stripe and Resend stood in for: where it is
 * asked for and where it is not, what is typed wrong, and the email itself,
 * whose link opens the order's page in the language the order was placed in.
 * DAN_PICTURES=<folder> also saves pictures there.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.skip(!fakeResend, resendSkip);
test.describe.configure({ timeout: Number(process.env.T ?? 90_000) });

const SMALL = { width: 320, height: 568 };
const PHONE = { width: 390, height: 844 };
type Language = "en" | "zh";
const WORDS = {
  en: { label: "Email, if you want your order confirmed there", wrong: "Enter an email address, such as name@example.com, or leave this empty.", sent: "Your order confirmation is sent to the email address you gave." },
  zh: { label: "電郵（如希望以電郵收取訂單確認）", wrong: "請輸入電郵地址，例如 name@example.com，或留空。", sent: "訂單確認會發送到你填寫的電郵地址。" },
};

let shop: CloudShop;
let card: string;
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "confirm");
  await owner(request, shop.token, "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", {
    s: { ...serving("table"), collection: true, delivery: true, deliveryFeePence: 250, deliveryMinimumPence: 0 },
  });
  const table = { id: `tconfirm${Date.now()}`, name: "4", areaId: null };
  await owner(request, shop.token, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id } } }", { p: { areas: [], tables: [table] } });
  const { tableCodes } = await owner<{ tableCodes: { tableId: string; code: string }[] }>(request, shop.token, "{ tableCodes { tableId code } }");
  card = tableCodes.find((entry) => entry.tableId === table.id)!.code;
  await request.dispose();
});

/** A phone of its own, on an address of its own. Gives what each order it sends says. */
async function phone(page: Page, { size = PHONE, wallet = false } = {}) {
  const caller = `10.131.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  const orders: { email?: string; locale?: string }[] = [];
  await page.route(`${cloud}/graphql**`, (route) => {
    const asked = route.request().postData() ?? "";
    if (asked.includes("placeOrder(")) orders.push((JSON.parse(asked) as { variables: { input: (typeof orders)[number] } }).variables.input);
    return route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } });
  });
  await standInStripe(page);
  if (wallet) await page.addInitScript(() => void ((window as unknown as { stubWallet: boolean }).stubWallet = true));
  await page.setViewportSize(size);
  return orders;
}
const speak = (page: Page, language: Language) => page.getByRole("button", { name: language === "en" ? "EN" : "中文", exact: true }).first().click();

/** Egg fried rice (£3.90) on the bill, taken this way, up to the last step. */
async function rice(page: Page, { language = "en" as Language, by = "collection", payWith = "card" as "card" | "at_shop", path = `/${shop.address}` } = {}) {
  await page.goto(path);
  if (language === "zh") await speak(page, "zh");
  await page.getByRole("button", { name: /^(Add: |加入.*)81 / }).first().click();
  await page.getByTestId("basket-bar").click();
  if (by === "collection") await page.getByRole("radio", { name: /^(Collection|自取)/ }).check();
  if (by === "delivery") await page.getByRole("radio", { name: /^(Delivery|外送)/ }).check();
  await toPay(page, { payWith });
}
const asks = (page: Page) => page.getByTestId("checkout-email");
const field = (page: Page) => asks(page).getByRole("textbox");
const send = (page: Page) => page.getByTestId("send-order");
/** An inbox of its own for each order: the cloud sends one address only so many in an hour. */
const inbox = () => `ann-${Date.now().toString(36)}${Math.floor(Math.random() * 1e6)}@e2e.example`;

test("a card order to collect asks for nothing but an email, and goes without one", async ({ page, request }) => {
  const orders = await phone(page);
  await rice(page);
  await expect(page.getByTestId("checkout-details")).toHaveCount(0);
  await expect(field(page)).toHaveAccessibleName(WORDS.en.label);
  await expect(field(page)).toHaveAccessibleDescription(/^Dan uses it for this email only and deletes it once it is sent\. The company that sends Dan’s emails keeps a copy for 30\sdays\.$/);
  await expect(field(page)).toHaveAttribute("autocomplete", "email");
  await send(page).click();
  await cardAsked(page);
  expect(orders).toHaveLength(1);
  expect(orders[0]).not.toHaveProperty("email");
  await cardPaid(request, shop);
  await expect(page.getByTestId("bill-actions")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("confirmation-emailed")).toHaveCount(0);
});

for (const language of ["en", "zh"] as const) {
  test(`what is no email address is said beside the field, and neither the button nor a wallet sends the order (${language})`, async ({ page }) => {
    const orders = await phone(page, { size: SMALL, wallet: true });
    await rice(page, { language });
    await expect(field(page)).toHaveAccessibleName(WORDS[language].label);
    await field(page).fill("ann@example");
    await page.getByTestId("wallet-buttons").getByRole("button").click();
    await expect(asks(page)).toContainText(WORDS[language].wrong);
    await expect(field(page)).toBeFocused();
    // The page did not let the wallet open its sheet.
    expect(await page.evaluate(() => (window as unknown as { stubStripe: { wallet: string[] } }).stubStripe.wallet)).toEqual(["rejected"]);
    await expect.poll(() => spills(page), { message: "the field at 320px", timeout: 6_000 }).toEqual([]);
    if (process.env.DAN_PICTURES) {
      await page.waitForTimeout(700);
      await page.screenshot({ path: `${process.env.DAN_PICTURES}/confirm-email-wrong-320-${language}.png` });
    }
    // Emptied, there is nothing wrong with it. Wrong again, the button says so too.
    await field(page).fill("");
    await expect(asks(page)).not.toContainText(WORDS[language].wrong);
    await field(page).fill("ann@");
    await send(page).click();
    await expect(asks(page)).toContainText(WORDS[language].wrong);
    expect(orders).toEqual([]);
  });
}

for (const [language, by] of [["en", "delivery"], ["zh", "collection"]] as const) {
  test(`the confirmation comes in the language of the order, and its link opens the order's page in it (${language})`, async ({ page, request, browser }) => {
    const orders = await phone(page);
    const address = inbox();
    // For a delivery, and to pay at the counter, the name and phone are asked for first.
    await rice(page, { language, by, payWith: by === "delivery" ? "card" : "at_shop" });
    await expect(page.getByTestId("checkout-details")).toBeVisible();
    const [details, email] = [await page.getByTestId("checkout-details").boundingBox(), await asks(page).boundingBox()];
    expect(details!.y + details!.height).toBeLessThanOrEqual(email!.y);
    await page.getByRole("textbox", { name: /^(Name|姓名)/ }).fill("Ann Lee");
    await page.getByRole("textbox", { name: /^(Phone number|電話號碼)/ }).fill(`07700 900${200 + Math.floor(Math.random() * 700)}`);
    if (by === "delivery") {
      await page.getByRole("textbox", { name: /^Delivery address/ }).fill("4 Station Road, Reading");
      await page.getByRole("textbox", { name: /^Postcode/ }).fill("RG1 1LX");
    }
    await field(page).fill(` ${address} `);
    if (process.env.DAN_PICTURES) {
      await asks(page).scrollIntoViewIfNeeded();
      await page.waitForTimeout(700);
      await page.screenshot({ path: `${process.env.DAN_PICTURES}/confirm-email-${language}.png` });
    }
    await send(page).click();
    if (by === "delivery") {
      await cardAsked(page);
      await cardPaid(request, shop);
    }
    await expect(page.getByTestId("confirmation-emailed")).toHaveText(WORDS[language].sent, { timeout: 20_000 });
    expect(orders).toMatchObject([{ email: address, locale: language === "en" ? "en" : "zh-Hant" }]);
    const number = (await page.getByTestId("order-number").innerText()).match(/\d+/)![0];

    const [email1] = await emailsTo(request, address);
    expect(email1.from).toContain(shop.name);
    expect(email1.subject).toContain(shop.name);
    expect(email1.subject).toContain(number);
    expect(email1.text).toContain("Mei Chan");
    const link = email1.text.match(/http:\/\/localhost:3001\/\S+\/order\/[0-9a-f]+\?lang=\w+/)![0];
    expect(link).toMatch(language === "en" ? /\?lang=en$/ : /\?lang=zh$/);

    // Opened on a phone that has not been here, whose own language is the other one.
    const other = await (await browser.newContext({ locale: language === "en" ? "zh-HK" : "en-GB" })).newPage();
    await phone(other);
    await other.goto(link);
    await expect(other.getByTestId("order-number")).toContainText(number);
    await expect(other.locator("html")).toHaveAttribute("lang", language === "en" ? "en" : "zh-Hant");
    await expect(other.getByTestId("confirmation-emailed")).toHaveText(WORDS[language].sent);
    await other.context().close();
  });
}

test("a guest at a table is not asked", async ({ page }) => {
  await phone(page);
  await rice(page, { path: `/${shop.address}/t/${card}`, by: "table", payWith: "at_shop" });
  await expect(send(page)).toBeVisible();
  await expect(asks(page)).toHaveCount(0);
});

test("nobody is asked at a demo, which sends nothing", async ({ page }) => {
  await phone(page);
  await page.goto("/pearl-party");
  await page.getByTestId("demo-ribbon").waitFor();
  await page.locator('[data-testid^="add-"], [data-testid^="choose-"]').first().click();
  const chooser = page.getByTestId("dish-chooser");
  if (await chooser.count()) await chooser.getByTestId("chooser-add").click();
  await page.getByTestId("basket-bar").click();
  const collect = page.getByRole("radio", { name: /^Collection/ });
  if (await collect.count()) await collect.check();
  await toPay(page);
  await expect(send(page)).toBeVisible();
  await expect(asks(page)).toHaveCount(0);
});
