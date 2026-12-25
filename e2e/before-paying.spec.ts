import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { payingWith, toCheck, toPay } from "./checkout";
import { cardAsked, cardPaid, cloud, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";

/**
 * What a customer is told before they pay, and beside every field that asks
 * for something of theirs (DAN-286), against a real Dan cloud with Stripe
 * stood in for: how the shop is paid and what a delivery adds, at the top of
 * the menu; the order, its total and who sells it, above a button that says it
 * places the order and what that costs; who uses the details typed; and, at
 * the foot of every page, whose service this is. DAN_PICTURES=<folder> also
 * saves pictures there.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.describe.configure({ timeout: Number(process.env.T ?? 90_000) });

const SMALL = { width: 320, height: 568 };
const PHONE = { width: 390, height: 844 };
const SHOP_PHONE = "020 7946 0018";
const NOTICE = "https://www.dan.partners/privacy/";
type Language = "en" | "zh";

const pictures = process.env.DAN_PICTURES ?? "";
async function picture(page: Page, name: string) {
  if (!pictures) return;
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${pictures}/${name}.png` });
}

const SETTINGS = "mutation($s: OrderingSettingsInput!, $b: BankDetailsInput) { updateOrderingSettings(settings: $s, bank: $b) { __typename } }";
const AT_END = "mutation($e: Boolean!) { setTablePaysAtEnd(atEnd: $e) { tablePaysAtEnd } }";
const every = { inPerson: true, card: true, bankTransfer: true };
const both = {
  ...serving("collection"), table: true, delivery: true, deliveryFeePence: 250, deliveryMinimumPence: 300,
  bankTransfer: true, payments: { table: every, collection: every, delivery: { ...every, inPerson: false } },
};
// Made-up details: a test shop's, never a real account.
const BANK = { accountName: "Mei Chan Kitchen", sortCode: "123456", accountNumber: "12345678", referencePrefix: "MC" };

let shop: CloudShop;
/** The card of a table where guests pay before they leave. */
let card: string;
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "agree");
  await owner(request, shop.token, SETTINGS, { s: both, b: BANK });
  await owner(request, shop.token, "mutation($p: ShopPatch!) { updateShop(patch: $p) { __typename } }", { p: { phone: SHOP_PHONE } });
  await owner(request, shop.token, AT_END, { e: true });
  const table = { id: `tagree${Date.now()}`, name: "4", areaId: null };
  await owner(request, shop.token, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id } } }", { p: { areas: [], tables: [table] } });
  const { tableCodes } = await owner<{ tableCodes: { tableId: string; code: string }[] }>(request, shop.token, "{ tableCodes { tableId code } }");
  card = tableCodes.find((entry) => entry.tableId === table.id)!.code;
  await request.dispose();
});

/** A phone of its own, on an address of its own. Counts how often it asks Stripe for anything. */
async function phone(page: Page, size = PHONE) {
  const caller = `10.121.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  await page.route(`${cloud}/graphql**`, (route) => route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } }));
  await standInStripe(page);
  const asked = { stripe: 0 };
  page.on("request", (request) => {
    if (/(^|\.)stripe\.(com|network)$/.test(new URL(request.url()).hostname)) asked.stripe += 1;
  });
  await page.setViewportSize(size);
  return asked;
}

const add = (page: Page, number: number) => page.getByRole("button", { name: new RegExp(`^(Add: |加入.*)${number} `) }).first().click();
/** The menu in this language, and two egg fried rice (£7.80) on the bill, with the bill up. */
async function rice(page: Page, language: Language = "en", path = `/${shop.address}`) {
  await page.goto(path);
  if (language === "zh") await page.getByRole("button", { name: "中文", exact: true }).first().click();
  await add(page, 81);
  await add(page, 81);
  await page.getByTestId("basket-bar").click();
  await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "order");
}
/** The table's bill is as it was found: a table's guests share it, and so do these tests. */
async function takeOffAll(page: Page) {
  const less = page.getByTestId("checkout-line").getByRole("button", { name: /^(Remove one: |減一份：)81$/ });
  await expect(async () => {
    if (await less.count()) await less.click({ timeout: 1_000 });
    await expect(less).toHaveCount(0, { timeout: 300 });
  }).toPass({ timeout: 15_000 });
}
const back = async (page: Page) => page.getByTestId("checkout-back").click();
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** What a link beside a field, or in the foot, leads to: Dan's notice, at the customer's part, in a tab of its own. */
async function leadsToTheNotice(page: Page, place: string, part = "order") {
  const link = page.locator(place).getByTestId("notice-link");
  await expect(link).toHaveAttribute("href", `${NOTICE}#${part}`);
  await expect(link).toHaveAttribute("target", "_blank");
  // As tall as a finger needs, however small its words are.
  const tall = await link.evaluate((element) => {
    const { height } = element.getBoundingClientRect();
    const more = getComputedStyle(element, "::after");
    return height - Number.parseFloat(more.top) - Number.parseFloat(more.bottom);
  });
  expect(tall).toBeGreaterThanOrEqual(43.5);
}

/** The words of the button that places the order: these ones, every line of them inside the button, on a page that does not go sideways. */
async function buttonSays(page: Page, words: string) {
  const button = page.getByTestId("send-order");
  await expect(button).toBeEnabled();
  await expect
    .poll(() => button.evaluate((element) => [...element.querySelectorAll<HTMLElement>(".ss-states__item")].filter((state) => state.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })).map((state) => state.innerText.replace(/\s+/g, " ").trim()).join("|")))
    .toBe(words);
  const spill = await button.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(element.querySelector(".ss-states__item")!);
    const lines = [...range.getClientRects()].filter(({ width, height }) => width > 0 && height > 0);
    return Math.max(...lines.map((line) => Math.max(box.left - line.left, line.right - box.right, box.top - line.top, line.bottom - box.bottom)));
  });
  expect(spill, `"${words}" stays inside its button`).toBeLessThanOrEqual(0);
  expect(await sideways(page)).toBe(0);
}

const WORDS = {
  en: {
    card: "Pay £7.80 now", at_shop: "Place order and pay £7.80 at the counter", bank_transfer: "Place order and pay £7.80 by bank transfer",
    delivered: "Pay £10.30 now", leaving: "Place order and pay £7.80 at the counter before you leave",
  },
  zh: {
    card: "立即支付 £7.80", at_shop: "落單，並到櫃檯支付 £7.80", bank_transfer: "落單，並以銀行轉賬支付 £7.80",
    delivered: "立即支付 £10.30", leaving: "落單，並於離開前到櫃檯支付 £7.80",
  },
};

for (const language of ["en", "zh"] as const) {
  test(`the button that places the order says so, what it comes to and how it is paid, whole on the smallest phone (${language})`, async ({ page }) => {
    await phone(page, SMALL);
    await rice(page, language);
    await page.getByRole("radio", { name: language === "en" ? /^Collection/ : /^自取/ }).check();
    for (const way of ["card", "at_shop", "bank_transfer"] as const) {
      await toPay(page, { payWith: way });
      await buttonSays(page, WORDS[language][way]);
      await picture(page, `button-${language}-${way}`);
      await back(page);
    }
    await back(page);
    await page.getByRole("radio", { name: language === "en" ? /^Delivery/ : /^外送/ }).check();
    await toPay(page);
    await buttonSays(page, WORDS[language].delivered);
    await picture(page, `button-${language}-delivery`);
  });

  test(`at a table that pays at the end, the button says when (${language})`, async ({ page }) => {
    await phone(page, SMALL);
    await rice(page, language, `/${shop.address}/t/${card}`);
    await toPay(page, { payWith: "at_shop" });
    await buttonSays(page, WORDS[language].leaving);
    await picture(page, `button-${language}-table`);
    await back(page);
    await back(page);
    await takeOffAll(page);
  });
}

test("above the button and the phone's wallet stand the items, the delivery, the total and who sells it", async ({ page }) => {
  await phone(page);
  await page.addInitScript(() => void ((window as unknown as { stubWallet: boolean }).stubWallet = true));
  await rice(page);
  await page.getByRole("radio", { name: /^Delivery/ }).check();
  await toPay(page);
  const summary = page.getByTestId("order-summary");
  // (A figure that rolls has a copy of itself in it, for its width.)
  await expect(summary.getByTestId("summary-row")).toHaveText([/^2\s×\sEgg fried rice£7\.80/, /^Delivery£2\.50/]);
  await expect(summary.getByTestId("summary-total")).toHaveText(/^Total£10\.30/);
  await expect(summary.getByTestId("summary-seller")).toHaveText(`You are buying from ${shop.name}. Placing this order means you agree to pay £10.30.`);
  await expect(summary.getByTestId("summary-fresh")).toHaveText("Freshly made food and drink, and other food that spoils quickly, cannot be cancelled once the shop has accepted the order.");
  // The wallet's button places the order as well, so it is under all of this too.
  const wallet = page.getByTestId("wallet-buttons").getByRole("button");
  await expect(wallet).toBeVisible();
  const [end, walletAt, send] = await Promise.all([summary, wallet, page.getByTestId("send-order")].map(async (part) => (await part.boundingBox())!));
  expect(end.y + end.height).toBeLessThanOrEqual(walletAt.y);
  expect(await summary.evaluate((element, button) => Boolean(element.compareDocumentPosition(button!) & Node.DOCUMENT_POSITION_FOLLOWING), await page.getByTestId("send-order").elementHandle())).toBe(true);
  expect(send.width).toBeGreaterThan(0);
  await expect(page.getByTestId("payment-use")).toContainText("Stripe takes your payment and uses your payment details under its own privacy notice");
  await expect(page.getByTestId("payment-use").getByRole("link")).toHaveAttribute("href", "https://stripe.com/gb/privacy");
  await summary.scrollIntoViewIfNeeded();
  await picture(page, "summary-delivery");
  // The order's page has its number for the shop to be rung on, so the summary does not say it twice.
  await back(page);
  await toPay(page, { payWith: "bank_transfer" });
  await expect(summary.getByTestId("summary-total")).toHaveText(/£10\.30$/);
});

test("a charge the shop adds to the whole bill is in the list, and in the button's sum", async ({ page, request }) => {
  const SERVICE = { id: "service", nameEn: "Service charge", nameZh: "服務費", level: "bill", kind: "percent", value: 1000, auto: true, required: true };
  const CHARGES = "mutation($a: [AddonInput!]!) { updateAddons(addons: $a) { id } }";
  await owner(request, shop.token, CHARGES, { a: [SERVICE] });
  try {
    await phone(page);
    await rice(page);
    await page.getByRole("radio", { name: /^Collection/ }).check();
    await toPay(page, { payWith: "at_shop" });
    const summary = page.getByTestId("order-summary");
    await expect(summary.getByTestId("summary-row")).toHaveText([/^2\s×\sEgg fried rice£7\.80/, /^Service charge£0\.78/]);
    await expect(summary.getByTestId("summary-total")).toHaveText(/£8\.58$/);
    await buttonSays(page, "Place order and pay £8.58 at the counter");
  } finally {
    await owner(request, shop.token, CHARGES, { a: [] });
  }
});

test("Stripe hears of a customer once they come to pay online, and not before", async ({ page }) => {
  const asked = await phone(page);
  await rice(page);
  await page.getByRole("radio", { name: /^Collection/ }).check();
  await toCheck(page);
  await toPay(page, { payWith: "at_shop" });
  await buttonSays(page, WORDS.en.at_shop);
  // Time enough for a script that was asked for to have been counted.
  await page.waitForTimeout(700);
  expect(asked.stripe).toBe(0);
  await back(page);
  await toPay(page);
  await expect(page.getByTestId("stub-card-form")).toBeVisible();
  expect(asked.stripe).toBeGreaterThan(0);
});

test("the top of the menu says how to pay, what a delivery adds and the least it can come to", async ({ page, request }) => {
  await phone(page);
  await page.goto(`/${shop.address}`);
  const head = page.getByTestId("menu-head");
  await expect(head).toHaveText("Collection: pay online, at the counter or by bank transfer. Delivery: pay online or by bank transfer. Prices include any VAT. Delivery is £2.50 extra. Minimum delivery order £3.00.");
  // Before anything can be added, and the food still starts on the first screen (DAN-219).
  const [said, food] = await Promise.all([head, page.getByTestId("dish-1")].map(async (part) => (await part.boundingBox())!));
  expect(said.y + said.height).toBeLessThan(food.y);
  expect(food.y).toBeLessThan(PHONE.height);
  await picture(page, "menu-head-en");
  await page.getByRole("button", { name: "中文", exact: true }).first().click();
  await expect(head).toHaveText("自取：可網上付款、到櫃檯付款或以銀行轉賬付款。外送：可網上付款或以銀行轉賬付款。價錢已包括增值稅（如適用）。運費另加 £2.50。外送最低消費 £3.00。");
  await picture(page, "menu-head-zh");

  // A shop that only delivers: nobody can leave the fee out, so it is in the figure from the first item.
  await owner(request, shop.token, SETTINGS, { s: { ...both, collection: false, table: false }, b: BANK });
  try {
    await page.reload();
    await page.getByRole("button", { name: "EN", exact: true }).first().click();
    await expect(head).toHaveText("Pay online or by bank transfer. Prices include any VAT. Delivery is £2.50 extra. Minimum delivery order £3.00.");
    await add(page, 81);
    await expect(page.getByTestId("basket-total")).toHaveText("£6.40");
    await expect(page.getByTestId("basket-bar")).toHaveAccessibleName(/£6\.40/);
    await expect(page.getByTestId("bill")).toContainText("Includes £2.50 delivery");
    await picture(page, "delivery-only");
  } finally {
    await owner(request, shop.token, SETTINGS, { s: both, b: BANK });
  }
});

const DETAILS = {
  en: () => `${shop.name} uses your details for this order.`,
  zh: () => `${shop.name}會使用你的資料處理此訂單。`,
};

for (const language of ["en", "zh"] as const) {
  test(`beside every field for a name, a number or a note: who uses it, and where to read how (${language})`, async ({ page, request }) => {
    await phone(page);
    // The note, and the name and number of an order to collect.
    await rice(page, language);
    await page.getByRole("radio", { name: language === "en" ? /^Collection/ : /^自取/ }).check();
    await toCheck(page);
    const step = page.getByTestId("checkout-step");
    await expect(step.getByTestId("details-use")).toHaveCount(0);
    await page.getByTestId("add-note").click();
    await expect(step.getByTestId("details-use")).toContainText(DETAILS[language]());
    await leadsToTheNotice(page, '[data-testid="checkout-step"]');
    await toPay(page, { payWith: "at_shop" });
    await expect(page.getByTestId("checkout-details").getByTestId("details-use")).toContainText(DETAILS[language]());
    await leadsToTheNotice(page, '[data-testid="checkout-details"]');
    await expect(step.getByTestId("details-use")).toHaveCount(1);
    await picture(page, `details-checkout-${language}`);

    // Paid online with no details asked for: said with the order, and by the fields on the order's own page.
    await back(page);
    await toPay(page);
    await expect(page.getByTestId("order-summary").getByTestId("details-use")).toContainText(DETAILS[language]());
    await page.getByTestId("send-order").click();
    await cardAsked(page);
    await cardPaid(request, shop);
    await expect(page.getByTestId("order-status")).toHaveAttribute("data-status", "new", { timeout: 15_000 });
    await expect(page.getByTestId("my-details").getByTestId("details-use")).toContainText(DETAILS[language]());
    await leadsToTheNotice(page, '[data-testid="my-details"]');

    // Paid for, and the shop has not said yes: what to do if it goes on, with the number to call.
    const waiting = page.getByTestId("not-accepted");
    await expect(waiting).toHaveText(
      language === "en"
        ? `Not accepted after 15 minutes? Call the shop: ${SHOP_PHONE}. Until it accepts, you can ask it to cancel and refund you.`
        : `15 分鐘後仍未獲接受？請致電店舖：${SHOP_PHONE}。店舖接受訂單前，你可要求取消訂單並退款。`,
    );
    await expect(waiting.getByRole("link")).toHaveAttribute("href", `tel:${SHOP_PHONE.replace(/ /g, "")}`);
    await expect(page.getByTestId("bill-stamp")).toHaveCount(0);
    await picture(page, `order-page-${language}`);
    await accept(request);
    await expect(page.getByTestId("order-status")).toHaveAttribute("data-status", "preparing", { timeout: 15_000 });
    await expect(waiting).toHaveCount(0);
  });
}

test("at a table, by the first name that guests know each other by", async ({ page }) => {
  await phone(page);
  await rice(page, "en", `/${shop.address}/t/${card}`);
  const guest = page.getByTestId("table-guest");
  await expect(guest.getByTestId("details-use")).toHaveCount(0);
  await page.getByTestId("table-guest-edit").click();
  await expect(guest.getByTestId("details-use")).toContainText(DETAILS.en());
  await leadsToTheNotice(page, '[data-testid="table-guest"]');
  await picture(page, "details-guest");
  await takeOffAll(page);
});

/** The shop says yes to everything that waits for it. */
async function accept(request: APIRequestContext) {
  const { orders } = await owner<{ orders: { id: string; status: string }[] }>(request, shop.token, "{ orders { id status } }");
  for (const { id } of orders.filter((order) => order.status === "new")) await owner(request, shop.token, "mutation($id: ID!) { updateOrder(id: $id, status: preparing) { id } }", { id });
}

test("an order to pay at the counter is not told to wait for a refund", async ({ page }) => {
  await phone(page);
  await rice(page);
  await page.getByRole("radio", { name: /^Collection/ }).check();
  await toPay(page, { payWith: "at_shop", name: "Mei", phone: `07700 900${200 + Math.floor(Math.random() * 700)}` });
  await expect(payingWith(page, "at_shop")).toHaveCount(1);
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("order-status")).toHaveAttribute("data-status", "new", { timeout: 15_000 });
  await expect(page.getByTestId("not-accepted")).toHaveCount(0);
});

test("the foot of every page names the company, who helps, where to report, and the notice", async ({ page }) => {
  await phone(page);
  const foot = page.locator(".site-footer");
  const whole = async () => {
    await expect(foot.getByTestId("foot-company")).toHaveText("From Slashie Ltd (trading as Dan Partners), registered in England and Wales, company no. 17276315. Registered office: 66 Paul Street, London, EC2A 4NA.");
    await expect(foot.getByTestId("foot-help")).toHaveText(`Trouble using this page? Call the shop: ${SHOP_PHONE}. Or tell Dan: hello@dan.partners.`);
    await expect(foot.getByTestId("foot-help").getByRole("link")).toHaveCount(2);
    await expect(foot.getByTestId("foot-report").getByRole("link")).toHaveAttribute("href", "mailto:hello@dan.partners");
    await leadsToTheNotice(page, ".site-footer");
    expect(await sideways(page)).toBe(0);
  };
  await page.goto(`/${shop.address}`);
  await whole();
  await page.setViewportSize(SMALL);
  await whole();
  // An order's page that is not there still says whose it is.
  await page.goto(`/${shop.address}/order/${"0".repeat(64)}`);
  await expect(page.getByTestId("order-problem")).toBeVisible();
  await whole();
});

test("a demo says that nothing is sold, and asks for nothing real", async ({ page }) => {
  await phone(page);
  await page.goto("/demo");
  await expect(page.locator(".site-footer").getByTestId("foot-help")).toHaveText("Trouble using this page? Tell Dan: hello@dan.partners.");
  await leadsToTheNotice(page, ".site-footer", "demo");
  await page.getByTestId("choose-1").click();
  const chooser = page.getByTestId("dish-chooser");
  await chooser.getByRole("radio").first().check();
  await chooser.getByTestId("chooser-add").click();
  await expect(chooser).toBeHidden();
  await page.getByTestId("basket-bar").click();
  await toPay(page);
  const summary = page.getByTestId("order-summary");
  await expect(summary.getByTestId("summary-seller")).toHaveText("In a demo, nothing is sold and no money is taken.");
  await expect(summary).not.toContainText("You are buying from");
  await expect(page.getByTestId("checkout-step").getByTestId("details-use").first()).toContainText("This is a demo. Please do not type a real name, number, address or note.");
  await leadsToTheNotice(page, '[data-testid="checkout-step"]', "demo");
  await picture(page, "demo-pay");
});
