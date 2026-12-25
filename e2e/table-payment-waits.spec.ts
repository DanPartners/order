import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { toCheck, toPay } from "./checkout";
import { cloud, cloudShopOn, cloudShopSkip, fakeStripe, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";
import { spills } from "./spills";

/**
 * A table's bill while a card payment for it waits (DAN-211, texts 05 and 26):
 * why the payment could not be given up, the line every phone at the table
 * reads while the bank is still working on it, and the two ways on for the
 * guest whose payment waits. On a shop of the spec's own in a local Dan cloud,
 * with Stripe.js and Stripe stood in for. Each test has a table and caller
 * addresses of its own. DAN_PICTURES names a folder for pictures.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.setTimeout(150_000);

const WORDS = {
  en: {
    button: "EN",
    waiting: "Your payment for this order is still waiting.",
    carryOn: "Carry on paying",
    change: "Change the order",
    back: "Back to the bill",
    atBank: "Your bank is still working on this payment. It may still go through: wait a moment before you pay again.",
    notStopped: "We could not stop the payment just now. Try again in a moment.",
  },
  zh: {
    button: "中文",
    waiting: "這張單正等待你付款。",
    carryOn: "繼續付款",
    change: "修改訂單",
    back: "返回帳單",
    atBank: "銀行仍在處理這筆付款，可能仍會成功，請稍候，不要重複付款。",
    notStopped: "暫時未能停止這筆付款，請稍後再試。",
  },
};
type Language = keyof typeof WORDS;

let shop: CloudShop;
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "waits");
  await owner(request, shop.token, "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", { s: serving("table") });
  await request.dispose();
});

let tables = 0;
/** A table of the test's own, added to the floor plan: the path on its card. */
async function layTable(request: APIRequestContext): Promise<string> {
  const id = `tw${Date.now()}${++tables}`;
  const { floorPlan } = await owner<{ floorPlan: { tables: { id: string; name: string }[] } }>(request, shop.token, "{ floorPlan { tables { id name } } }");
  const all = [...floorPlan.tables, { id, name: `W${tables}-${Date.now() % 10000}` }].map((table) => ({ ...table, areaId: null }));
  await owner(request, shop.token, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { __typename } }", { p: { areas: [], tables: all } });
  const { tableCodes } = await owner<{ tableCodes: { tableId: string; code: string }[] }>(request, shop.token, "{ tableCodes { tableId code } }");
  return `/${shop.address}/t/${tableCodes.find((entry) => entry.tableId === id)!.code}`;
}

/** A phone at the table, with a caller address of its own. */
async function sitDown(page: Page, path: string, language: Language = "en") {
  const caller = `10.112.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  await page.route(`${cloud}/graphql**`, (route) => route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } }));
  await standInStripe(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(path);
  await expect(page.getByTestId("ordering-for")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: WORDS[language].button, exact: true }).click();
}

const failNext = (page: Page, words: string | null) => page.evaluate((said) => void ((window as unknown as { stubStripe: { decline: string | null } }).stubStripe.decline = said), words);
const openBill = async (page: Page) => {
  await page.getByTestId("basket-bar").click();
  await expect(page.getByTestId("checkout-step")).toBeVisible();
};
const note = (page: Page) => page.getByTestId("cart-you-paying");
const change = (page: Page) => page.getByTestId("cart-back-to-bill");

/** A dish on the table's bill, sent to be paid by card, and the card refused. */
async function refused(page: Page) {
  await page.getByTestId("add-81").click();
  await openBill(page);
  await payRefused(page);
}
async function payRefused(page: Page) {
  await toPay(page);
  await expect(page.getByTestId("stub-card-form")).toBeVisible();
  await failNext(page, "Your card was declined.");
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("pay-failed")).toHaveText("Your card was declined.");
}
/** The bill closed and opened again, while the payment waits. */
async function closedAndOpened(page: Page) {
  await page.getByTestId("bill-close").click();
  await openBill(page);
  await expect(note(page)).toBeVisible();
}

/** What Stripe says of the shop's latest payment from now on (e2e/fake-stripe.mjs). */
async function stripeSays(request: APIRequestContext, as: "processing" | "succeeded" | "down" | "") {
  const state = (await (await request.get(`${fakeStripe}/__state`)).json()) as { intents: { id: string; account: string | null }[] };
  const intent = state.intents.filter((entry) => entry.account === shop.account).at(-1)!;
  await request.post(`${fakeStripe}/__intent?id=${intent.id}&as=${as}`);
}

/** At both phones: nothing spills, each button is a thumb's size, and a picture where DAN_PICTURES names a folder. */
async function look(page: Page, name: string, shown: string) {
  for (const [width, height] of [[320, 568], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator(".ss-collapse[data-moving]")).toHaveCount(0);
    await page.getByTestId(shown).scrollIntoViewIfNeeded();
    for (const id of ["cart-carry-on", "cart-back-to-bill", "pay-back-to-bill"]) {
      for (const button of await page.getByTestId(id).all()) expect((await button.boundingBox())!.height, `${id} at ${width}`).toBeGreaterThanOrEqual(44);
    }
    await expect.poll(() => spills(page), { message: `${name}, ${width}px wide`, timeout: 6_000 }).toEqual([]);
    if (process.env.DAN_PICTURES) {
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${process.env.DAN_PICTURES}/${name}-${width}.png` });
    }
  }
}

for (const language of ["en", "zh"] as const) {
  const words = WORDS[language];

  test(`while the bank still works, both ways back say so (${language})`, async ({ page, request }) => {
    await sitDown(page, await layTable(request), language);
    await refused(page);
    try {
      await stripeSays(request, "processing");
      await page.getByTestId("pay-back-to-bill").click();
      await expect(page.getByTestId("pay-at-bank")).toHaveText(words.atBank);
      await expect(page.getByTestId("pay-back-to-bill")).toHaveText(words.back);
      await look(page, `bank-under-the-card-${language}`, "pay-table-back");
      await closedAndOpened(page);
      await change(page).click();
      await expect(note(page).locator("p")).toHaveText(words.atBank);
    } finally {
      await stripeSays(request, "");
    }
    await change(page).click();
    await expect(note(page)).toHaveCount(0);
  });

  test(`a payment that cannot be stopped just now says to try again, and nothing is given back (${language})`, async ({ page, request }) => {
    await sitDown(page, await layTable(request), language);
    await refused(page);
    try {
      await stripeSays(request, "down");
      await page.getByTestId("pay-back-to-bill").click();
      await expect(page.getByTestId("pay-back-failed")).toHaveText(words.notStopped, { timeout: 30_000 });
      await expect(page.getByTestId("stub-card-form")).toBeVisible();
      await look(page, `down-under-the-card-${language}`, "pay-table-back");
      await closedAndOpened(page);
      await change(page).click();
      await expect(note(page).locator("p")).toHaveText(words.notStopped, { timeout: 30_000 });
      await expect(change(page)).toBeEnabled({ timeout: 30_000 });
      await look(page, `down-on-the-bill-${language}`, "cart-you-paying");
    } finally {
      await stripeSays(request, "");
    }
    await change(page).click();
    await expect(note(page)).toHaveCount(0);
  });
}

