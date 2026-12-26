import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { toPay } from "./checkout";
import { cloud, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";
import { spills } from "./spills";

/**
 * A table closed while guests still use it (DAN-274): the phone's bill is put
 * away and the guest is taken to the words at the top of the menu, with the +
 * buttons off until they ask for collection or scan again; an order's own page
 * stays; only a scan sits a phone down again; "Back to the bill" leaves a
 * closed table; and "Not at a table?" has a way back. Each test has a shop of
 * its own in a local Dan cloud, so that the cloud does not close it for being
 * unwatched before the test is done. DAN_PICTURES names a folder for pictures.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.setTimeout(150_000);

const WORDS = {
  en: {
    button: "EN",
    closed: "This table is closed. Scan the code on your table to order again.",
    collect: "Order for collection",
    notAtTable: "Not at a table? Order for collection",
    collectingNow: "You are ordering for collection now.",
    backToTable: "Back to table 1",
  },
  zh: {
    button: "中文",
    closed: "這張枱已關。請再掃描枱上的二維碼點餐。",
    collect: "自取點餐",
    notAtTable: "不在枱前？改為自取",
    collectingNow: "你現在改為自取。",
    backToTable: "返回枱號 1",
  },
};
type Language = keyof typeof WORDS;

/** A shop that takes orders from its table 1 and for collection, with the path on the table's card. */
async function shopWithTable(request: APIRequestContext) {
  const shop = await makeCloudShop(request, "closed");
  await owner(request, shop.token, "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", { s: { ...serving("table"), collection: true } });
  const tableId = `tc${Date.now()}`;
  await owner(request, shop.token, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { __typename } }", { p: { areas: [], tables: [{ id: tableId, name: "1", areaId: null }] } });
  const { tableCodes } = await owner<{ tableCodes: { tableId: string; code: string }[] }>(request, shop.token, "{ tableCodes { tableId code } }");
  const card = `/${shop.address}/t/${tableCodes.find((entry) => entry.tableId === tableId)!.code}`;
  return { shop, tableId, card };
}

const closeTable = (request: APIRequestContext, shop: CloudShop, tableId: string) => owner(request, shop.token, "mutation($t: String!) { closeTable(tableId: $t) }", { t: tableId });

/** A phone with a caller address of its own, on a phone's screen. */
async function aPhone(page: Page) {
  const caller = `10.113.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  await page.route(`${cloud}/graphql**`, (route) => route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } }));
  await standInStripe(page);
  await page.setViewportSize({ width: 390, height: 844 });
}

/** Scans the table's card. */
async function sitDown(page: Page, card: string, language: Language = "en") {
  await page.goto(card);
  await expect(page.getByTestId("ordering-for")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: WORDS[language].button, exact: true }).click();
}

const bill = (page: Page) => page.getByTestId("bill");
const notice = (page: Page) => page.getByTestId("table-notice");
const plus = (page: Page) => page.getByTestId("add-81");
const scrolled = (page: Page) => page.evaluate(() => Math.round(window.scrollY));
const openBill = async (page: Page) => {
  await page.getByTestId("basket-bar").click();
  await expect(page.getByTestId("checkout-step")).toBeVisible();
};
/** Whether the address still has the table's number or key. */
const inAddress = (page: Page) => {
  const found = new URL(page.url()).searchParams;
  return found.has("t") || found.has("k");
};

async function look(page: Page, name: string, shown: string) {
  for (const [width, height] of [[320, 568], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator(".ss-collapse[data-moving]")).toHaveCount(0);
    await page.getByTestId(shown).scrollIntoViewIfNeeded();
    for (const id of ["table-notice-collection", "back-to-table", "not-at-table"]) {
      for (const button of await page.getByTestId(id).all()) expect((await button.boundingBox())!.height, `${id} at ${width}`).toBeGreaterThanOrEqual(44);
    }
    await expect.poll(() => spills(page), { message: `${name}, ${width}px wide`, timeout: 6_000 }).toEqual([]);
    if (process.env.DAN_PICTURES) {
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${process.env.DAN_PICTURES}/${name}-${width}.png` });
    }
  }
}

/** The page as a closed table leaves it: at the top, at the words, with nothing to add to. */
async function toldAtTheTop(page: Page, language: Language) {
  await expect(notice(page)).toHaveAttribute("data-notice", "closed", { timeout: 15_000 });
  await expect(notice(page)).toContainText(WORDS[language].closed);
  await expect.poll(() => scrolled(page)).toBe(0);
  await expect(notice(page)).toBeInViewport();
  await expect(plus(page)).toBeDisabled();
  await expect(page.getByTestId("basket-bar")).toHaveCount(0);
}

for (const language of ["en", "zh"] as const) {
  const words = WORDS[language];
  test(`a guest down the menu is taken to the words when the table closes, and adds nothing until they ask for collection (${language}) (DAN-274)`, async ({ page, request }) => {
    const { shop, tableId, card } = await shopWithTable(request);
    await aPhone(page);
    await sitDown(page, card, language);
    await plus(page).click();
    await expect(page.getByTestId("basket-bar")).toBeVisible();
    await page.setViewportSize({ width: 390, height: 500 });
    await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }));
    expect(await scrolled(page)).toBeGreaterThan(100);

    await closeTable(request, shop, tableId);
    await toldAtTheTop(page, language);
    await expect(bill(page)).toHaveAttribute("data-bill-state", "away");
    expect(inAddress(page)).toBe(false);
    await expect(notice(page).getByTestId("table-notice-collection")).toHaveText(words.collect);
    await look(page, `closed-menu-${language}`, "table-notice");

    // Loaded again, it is as it was: only a scan sits the phone down.
    await page.reload();
    await expect(notice(page)).toContainText(words.closed, { timeout: 15_000 });
    await expect(plus(page)).toBeDisabled();
    await expect(page.getByTestId("ordering-for")).not.toContainText("1");

    await page.getByTestId("table-notice-collection").click();
    await expect(notice(page)).toHaveCount(0);
    await expect(plus(page)).toBeEnabled();
    await plus(page).click();
    await expect(page.getByTestId("basket-bar")).toBeVisible();

    // The card scanned again sits them at the table once more.
    await sitDown(page, card, language);
    await expect(plus(page)).toBeEnabled();
    await expect.poll(() => inAddress(page)).toBe(true);
  });
}

test("the bill that is up is put away, the phone's own dishes wait to be asked for, and Back does not sit the phone down (DAN-274)", async ({ page, request }) => {
  const { shop, tableId, card } = await shopWithTable(request);
  await aPhone(page);
  // A dish of the phone's own, for collection, from before it sat down.
  await page.goto(`/${shop.address}`);
  await page.getByTestId("add-81").click({ timeout: 15_000 });
  await expect(page.getByTestId("basket-bar")).toBeVisible();
  await sitDown(page, card);
  await plus(page).click();
  await openBill(page);
  await toPay(page);

  await closeTable(request, shop, tableId);
  await expect(bill(page)).toHaveAttribute("data-bill-state", "away", { timeout: 15_000 });
  await toldAtTheTop(page, "en");
  await expect.poll(() => new URL(page.url()).hash).toBe("");
  await expect.poll(() => inAddress(page)).toBe(false);
  await look(page, "closed-from-the-bill-en", "table-notice");

  // Forward over what was open: the bill has nothing to show, and loading the page again does not sit the phone down.
  await page.goForward();
  await expect(bill(page)).toHaveAttribute("data-bill-state", "away");
  await expect.poll(() => new URL(page.url()).hash).toBe("");
  await page.reload();
  await expect(notice(page)).toContainText(WORDS.en.closed, { timeout: 15_000 });
  await expect(page.getByTestId("ordering-for")).not.toContainText("1");
  expect(inAddress(page)).toBe(false);

  await page.getByTestId("table-notice-collection").click();
  await expect(bill(page)).toHaveAttribute("data-bill-state", "peek");
  await openBill(page);
  await expect(page.getByTestId("checkout-step")).toContainText("Egg fried rice");
});

for (const how of ["the table", "the shop"] as const) {
  test(`an order's own page stays open when ${how} closes (DAN-274)`, async ({ page, request }) => {
    const { shop, tableId, card } = await shopWithTable(request);
    await aPhone(page);
    await sitDown(page, card);
    await plus(page).click();
    await openBill(page);
    await toPay(page, { payWith: "at_shop" });
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 15_000 });
    const at = page.url();

    if (how === "the table") await closeTable(request, shop, tableId);
    else await owner(request, shop.token, "mutation { setOpen(open: false) { __typename } }");
    await expect(notice(page)).toHaveAttribute("data-notice", "closed", { timeout: 15_000 });
    // Long enough for the page to have been replaced, were it to be.
    await page.waitForTimeout(1500);
    expect(page.url()).toBe(at);
    await expect(page.getByTestId("order-status")).toBeVisible();
    await expect(page.getByTestId("pay-at-counter")).toBeVisible();
  });
}

for (const language of ["en", "zh"] as const) {
  test(`"Back to the bill" at a closed table takes the guest to the words on the menu (${language}) (DAN-274)`, async ({ page, request }) => {
    const { shop, tableId, card } = await shopWithTable(request);
    await aPhone(page);
    await sitDown(page, card, language);
    await plus(page).click();
    await openBill(page);
    await toPay(page);
    await expect(page.getByTestId("stub-card-form")).toBeVisible();
    await page.evaluate(() => void ((window as unknown as { stubStripe: { decline: string | null } }).stubStripe.decline = "Your card was declined."));
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("pay-failed")).toHaveText("Your card was declined.");

    await closeTable(request, shop, tableId);
    // The words are behind the bill: a payment that waits is not taken from under the guest.
    await expect(notice(page)).toHaveAttribute("data-notice", "closed", { timeout: 15_000 });
    await expect(bill(page)).toHaveAttribute("data-bill-state", "paying");
    await page.getByTestId("pay-back-to-bill").click();
    await expect(bill(page)).toHaveAttribute("data-bill-state", "away");
    await toldAtTheTop(page, language);
    await expect(page.getByTestId("pay-back-failed")).toHaveCount(0);
    await look(page, `closed-back-to-the-bill-${language}`, "table-notice");
  });
}

test("a payment whose time runs out at a closed table is left too, with nothing said of a bill at that table (DAN-274)", async ({ page, request }) => {
  const { shop, tableId, card } = await shopWithTable(request);
  await aPhone(page);
  // The shop says that the time to pay for the order ran out: five minutes are too long to wait for here.
  let ranOut = false;
  await page.route(`${cloud}/graphql**`, async (route) => {
    if (!ranOut || !(route.request().postData() ?? "").includes("query Order(")) return route.fallback();
    const answer = await route.fetch();
    await route.fulfill({ response: answer, body: (await answer.text()).replace('"awaiting_payment"', '"expired"') }).catch(() => undefined);
  });
  await sitDown(page, card);
  await plus(page).click();
  await openBill(page);
  await toPay(page);
  await expect(page.getByTestId("stub-card-form")).toBeVisible();
  await page.evaluate(() => void ((window as unknown as { stubStripe: { decline: string | null } }).stubStripe.decline = "Your card was declined."));
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("pay-failed")).toHaveText("Your card was declined.");

  await closeTable(request, shop, tableId);
  await expect(notice(page)).toHaveAttribute("data-notice", "closed", { timeout: 15_000 });
  ranOut = true;
  // Out of sight and back again: the page asks the shop about the order at once.
  for (const state of ["hidden", "visible"]) {
    await page.evaluate((to) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => to });
      document.dispatchEvent(new Event("visibilitychange"));
    }, state);
  }
  await expect(bill(page)).toHaveAttribute("data-bill-state", "away", { timeout: 40_000 });
  await toldAtTheTop(page, "en");
  await expect(page.getByTestId("pay-lapsed")).toHaveCount(0);
});

for (const language of ["en", "zh"] as const) {
  const words = WORDS[language];
  test(`"Not at a table?" says it is collection now, with the way back to the table and its bill (${language}) (DAN-274)`, async ({ page, request }) => {
    const { card } = await shopWithTable(request);
    await aPhone(page);
    await sitDown(page, card, language);
    await plus(page).click();
    await expect(page.getByTestId("basket-bar")).toContainText("£3.90");

    await page.getByTestId("not-at-table").click();
    const left = page.getByTestId("left-table");
    await expect(left).toContainText(words.collectingNow);
    await expect(page.getByTestId("back-to-table")).toHaveText(words.backToTable);
    await expect(page.getByTestId("basket-bar")).toHaveCount(0);
    await look(page, `left-the-table-${language}`, "left-table");

    await page.getByTestId("back-to-table").click();
    await expect(left).toHaveCount(0);
    await expect(page.getByTestId("ordering-for")).toContainText("1");
    await expect(page.getByTestId("not-at-table")).toHaveText(words.notAtTable);
    await expect(page.getByTestId("basket-bar")).toContainText("£3.90");
  });
}

test('after "Not at a table?", delivery that stops is said on the bill, without "ordering for collection now" beside it (DAN-277, DAN-274)', async ({ page, request }) => {
  const { shop, card } = await shopWithTable(request);
  const delivery = (on: boolean) =>
    owner(request, shop.token, "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", { s: { ...serving("table"), collection: true, delivery: on, deliveryFeePence: 250, deliveryMinimumPence: 0 } });
  await delivery(true);
  await aPhone(page);
  await sitDown(page, card);
  await page.getByTestId("not-at-table").click();
  await expect(page.getByTestId("left-table")).toContainText(WORDS.en.collectingNow);
  await plus(page).click();
  await openBill(page);
  await page.getByTestId("way-delivery").check();
  await delivery(false);
  await page.reload();
  await expect(page.getByTestId("way-stopped")).toContainText("Your order is now for collection.");
  await expect(page.getByTestId("left-table")).not.toContainText(WORDS.en.collectingNow);
  await expect(page.getByTestId("back-to-table")).toBeAttached();
});
