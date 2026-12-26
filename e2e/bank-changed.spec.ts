import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { cloud, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, type CloudShop } from "./cloud-shop";
import { spills } from "./spills";

/**
 * A shop puts its account number right while a customer waits to pay by
 * transfer (DAN-211, text 46), on a shop of the spec's own in a local Dan
 * cloud (e2e/cloud-shop.ts): the open page shows the new account at once and
 * says that it is another one. No real account and no real payment.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.setTimeout(90_000);

const PHONE = "020 7946 0018";
const CHANGED = ["The shop has changed its bank details. Use the ones below. If you have already paid, do not pay again: call the shop.", "店舖已更改銀行資料，請使用以下資料。如你已付款，請勿再次付款，並請致電店舖。"];
const BANK = { accountName: "Mei Chan Kitchen", sortCode: "123456", accountNumber: "12345678", referencePrefix: "MC" };
const SAVE = "mutation($s: OrderingSettingsInput!, $b: BankDetailsInput) { updateOrderingSettings(settings: $s, bank: $b) { __typename } }";

const settings = () => {
  const base = serving("collection");
  return { ...base, bankTransfer: true, payments: { ...base.payments, collection: { inPerson: true, card: false, bankTransfer: true } } };
};

let shop: CloudShop;
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "bankchange");
  await owner(request, shop.token, "mutation($p: ShopPatch!) { updateShop(patch: $p) { __typename } }", { p: { phone: PHONE } });
  await owner(request, shop.token, SAVE, { s: settings(), b: BANK });
  await request.dispose();
});

let callers = 0;
/** An order to pay by transfer, from an address of its own. */
async function order(request: APIRequestContext) {
  const answer = await request.post(`${cloud}/graphql?shop=${shop.address}`, {
    headers: { origin: "http://localhost:3001", "do-connecting-ip": `198.51.101.${++callers}` },
    data: {
      query: "mutation($i: PlaceOrderInput!) { placeOrder(input: $i) { token } }",
      variables: { i: { customerName: "Amy", phone: `07700 90012${callers}`, notes: "", lines: [{ number: 81, qty: 1 }], payWith: "bank_transfer", allergensConfirmed: true, table: null } },
    },
  });
  const body = (await answer.json()) as { data?: { placeOrder: { token: string } }; errors?: unknown };
  expect(body.errors, JSON.stringify(body.errors)).toBeUndefined();
  return body.data!.placeOrder.token;
}

const speak = (page: Page, language: "en" | "zh") => page.getByRole("button", { name: language === "en" ? "EN" : "中文", exact: true }).click();

test("an open page shows the shop's new account at once and says that it has changed", async ({ page, request }) => {
  const token = await order(request);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto(`/${shop.address}/order/${token}`);
  const card = page.getByTestId("bank-transfer");
  await expect(card.getByTestId("bank-account")).toHaveText("12345678", { timeout: 15_000 });
  await expect(card.getByTestId("bank-changed")).toHaveCount(0);

  await owner(request, shop.token, SAVE, { s: settings(), b: { ...BANK, accountNumber: "87654321" } });
  await expect(card.getByTestId("bank-account")).toHaveText("87654321", { timeout: 20_000 });
  await expect(card.getByTestId("bank-changed")).toHaveText(CHANGED[0]);

  // Come to again, it is still said.
  await page.reload();
  await expect(card.getByTestId("bank-changed")).toHaveText(CHANGED[0], { timeout: 15_000 });
  for (const [at, language] of (["en", "zh"] as const).entries()) {
    await speak(page, language);
    await expect(card.getByTestId("bank-changed")).toHaveText(CHANGED[at]);
    await card.scrollIntoViewIfNeeded();
    await expect.poll(() => spills(page), { message: language, timeout: 6_000 }).toEqual([]);
    if (process.env.DAN_LOOK) await page.screenshot({ path: `${process.env.DAN_LOOK}/bank-changed-${language}.png` });
  }

  // An order sent after the change has nothing to be told.
  await page.goto(`/${shop.address}/order/${await order(request)}`);
  await expect(card.getByTestId("bank-account")).toHaveText("87654321", { timeout: 15_000 });
  await expect(card.getByTestId("bank-changed")).toHaveCount(0);
});
