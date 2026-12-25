import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { toPay } from "./checkout";
import { cloud, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, type CloudShop } from "./cloud-shop";
import { spills } from "./spills";

/**
 * A shop with no phone number (DAN-273): no sentence tells the customer to
 * call it, and each says to ask at the shop instead. The same pages at a shop
 * with a number, so that nothing changes there. On a shop of the spec's own in
 * a local Dan cloud (e2e/cloud-shop.ts). No real account and no real payment.
 *
 * What a test cannot bring about at the cloud (a busy shop, a transfer that
 * ran out of time) is the cloud's answer changed on its way to the page.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.setTimeout(150_000);

const PHONE = "020 7946 0018";
const BANK = { accountName: "Mei Chan Kitchen", sortCode: "123456", accountNumber: "12345678", referencePrefix: "MC" };
const SAVE = "mutation($s: OrderingSettingsInput!, $b: BankDetailsInput) { updateOrderingSettings(settings: $s, bank: $b) { __typename } }";
const SHOP = "mutation($p: ShopPatch!) { updateShop(patch: $p) { __typename } }";

const settings = () => {
  const base = serving("collection");
  return { ...base, bankTransfer: true, payments: { ...base.payments, collection: { inPerson: true, card: false, bankTransfer: true } } };
};

const UNANSWERED = [
  "We could not hear back from the shop. Your order may have arrived. Press the button again to check: the same order is never sent twice.",
  "未能收到店舖回覆，訂單可能已送達。請再按一次按鈕查看，同一張單不會重複送出。",
];

let shop: CloudShop;
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "nophone");
  await owner(request, shop.token, SAVE, { s: settings(), b: BANK });
  // A dish that lists no allergen, and one so dear that two of them are more than the site takes in one order.
  const { createCategory } = await owner<{ createCategory: { id: string } }>(request, shop.token, "mutation($c: CategoryInput!) { createCategory(input: $c) { id } }", { c: { nameEn: "Plain", nameZh: "淨食" } });
  const add = "mutation($i: NewItem!) { createItem(input: $i) { id } }";
  await owner(request, shop.token, add, { i: { number: 90, nameEn: "Plain rice", nameZh: "白飯", pricePence: 200, allergens: [], categoryId: createCategory.id } });
  await owner(request, shop.token, add, { i: { number: 91, nameEn: "Banquet for the whole street", nameZh: "全街盛宴", pricePence: 30000, allergens: [], categoryId: createCategory.id } });
  await request.dispose();
});

const call = <T>(request: APIRequestContext, query: string, variables: Record<string, unknown> = {}) => owner<T>(request, shop.token, query, variables);
const speak = (page: Page, language: "en" | "zh") => page.getByRole("button", { name: language === "en" ? "EN" : "中文", exact: true }).click();

let callers = 0;
async function ownCaller(page: Page) {
  const caller = `10.114.0.${++callers}`;
  await page.route(`${cloud}/graphql**`, (route) => route.fallback({ headers: { ...route.request().headers(), "do-connecting-ip": caller } }));
}

/** A new bill with this on it: beside the menu on a wide screen, where the language switch stays in reach. */
async function add(page: Page, number: number, times = 1) {
  await page.goto(`/${shop.address}`);
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  for (let at = 0; at < times; at += 1) await page.getByRole("button", { name: new RegExp(`^Add: ${number} `) }).first().click();
}

/** The cloud's answer to one kind of question, refused with a code. */
const refuse = (page: Page, asked: string, code: string) =>
  page.route(`${cloud}/graphql**`, async (route) => {
    if (!(route.request().postData() ?? "").includes(asked)) return route.fallback();
    await route.fulfill({ json: { data: null, errors: [{ message: "Refused.", extensions: { code } }] }, headers: { "access-control-allow-origin": "*" } });
  });

const WORDS = {
  number: {
    none: ["None of these items list an allergen. If you have an allergy, call the shop before ordering.", "這些項目沒有列出致敏原。如有過敏，請在點餐前致電店舖。"],
    confirm: ["I have checked the allergens. If I have an allergy, I will call the shop before ordering.", "我已查看致敏原。如有過敏，我會在點餐前致電店舖。"],
    tooLarge: ["For an order this size, please call the shop.", "這麼大的訂單，請致電店舖。"],
    busy: ["The shop has a lot of orders waiting. Try again in a few minutes, or call the shop.", "店舖現在很多訂單。請幾分鐘後再試，或致電店舖。"],
    generic: ["That did not work. Try again, or call the shop.", "未能完成。請再試，或致電店舖。"],
    unreachable: ["The shop could not be reached. Check your connection, or call the shop.", "未能連接店舖。請檢查網絡，或致電店舖。"],
    closed: ["This shop is not taking online orders right now. Call the shop to order.", "這間店舖現在不接受網上訂單。請致電店舖落單。"],
    fixed: ["The details on this order are needed for it. Call the shop to change them.", "這張訂單需要這些資料。如要更改，請致電店舖。"],
    noAnswer: ["We cannot show your order just now. Your order is not lost. Try another connection, or call the shop.", "暫時未能顯示你的訂單。訂單並沒有遺失。請轉用其他網絡，或致電店舖。"],
    rejected: ["The shop has not received this bank transfer, so the order was not made. If you did pay, call the shop.", "店舖沒有收到這筆銀行轉賬，所以訂單沒有成立。如你已付款，請致電店舖。"],
    ranOut: ["The shop did not confirm this bank transfer in time, so the order was not made. If you did pay, call the shop.", "店舖未能在時限內確認這筆銀行轉賬，所以訂單沒有成立。如你已付款，請致電店舖。"],
  },
  noNumber: {
    none: ["None of these items list an allergen. If you have an allergy, ask at the shop before ordering.", "這些項目沒有列出致敏原。如有過敏，請在點餐前到店舖查詢。"],
    confirm: ["I have checked the allergens. If I have an allergy, I will ask at the shop before ordering.", "我已查看致敏原。如有過敏，我會在點餐前到店舖查詢。"],
    tooLarge: ["For an order this size, please ask at the shop.", "這麼大的訂單，請到店舖查詢。"],
    busy: ["The shop has a lot of orders waiting. Try again in a few minutes, or ask at the shop.", "店舖現在很多訂單。請幾分鐘後再試，或到店舖查詢。"],
    generic: ["That did not work. Try again, or ask at the shop.", "未能完成。請再試，或到店舖查詢。"],
    unreachable: ["The shop could not be reached. Check your connection, or ask at the shop.", "未能連接店舖。請檢查網絡，或到店舖查詢。"],
    closed: ["This shop is not taking online orders right now. Ask at the shop to order.", "這間店舖現在不接受網上訂單。請到店舖落單。"],
    fixed: ["The details on this order are needed for it. Ask at the shop to change them.", "這張訂單需要這些資料。如要更改，請到店舖查詢。"],
    noAnswer: ["We cannot show your order just now. Your order is not lost. Try another connection, or ask at the shop.", "暫時未能顯示你的訂單。訂單並沒有遺失。請轉用其他網絡，或到店舖查詢。"],
    rejected: ["The shop has not received this bank transfer, so the order was not made. If you did pay, ask at the shop.", "店舖沒有收到這筆銀行轉賬，所以訂單沒有成立。如你已付款，請到店舖查詢。"],
    ranOut: ["The shop did not confirm this bank transfer in time, so the order was not made. If you did pay, ask at the shop.", "店舖未能在時限內確認這筆銀行轉賬，所以訂單沒有成立。如你已付款，請到店舖查詢。"],
  },
};

/** The sentence in English, then after the switch in Chinese, and back. */
async function both(page: Page, testId: string | null, [en, zh]: string[]) {
  const where = testId ? page.getByTestId(testId) : page.locator("main");
  await expect(where).toContainText(en, { timeout: 15_000 });
  await speak(page, "zh");
  await expect(where).toContainText(zh);
  await speak(page, "en");
}

/** A picture of each language at both phones, where DAN_PICTURES names a folder, and nothing spills. */
async function look(page: Page, state: string) {
  for (const [width, height] of [[320, 568], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const language of ["zh", "en"] as const) {
      await speak(page, language);
      await page.evaluate(() => document.fonts.ready);
      await expect.poll(() => spills(page), { message: `${state}, ${width}px wide, in ${language}`, timeout: 6_000 }).toEqual([]);
      if (process.env.DAN_PICTURES) {
        await expect(page.locator(".ss-collapse[data-moving]")).toHaveCount(0);
        await page.waitForTimeout(400);
        await page.screenshot({ path: `${process.env.DAN_PICTURES}/${state}-${width}-${language}.png`, fullPage: true });
      }
    }
  }
}

/** The tick at both phones, in each language: the language is chosen first, as the bill covers the switch. */
async function pictureTheTick(page: Page) {
  for (const [width, height] of [[320, 568], [390, 844]]) {
    for (const language of ["zh", "en"] as const) {
      await page.setViewportSize({ width, height });
      await page.goto(`/${shop.address}`);
      await page.evaluate(() => window.localStorage.clear());
      await page.reload();
      await speak(page, language);
      await page.getByRole("button", { name: /^(Add|加入).*90 / }).first().click();
      await page.getByTestId("basket-bar").click();
      await page.getByTestId("checkout-next").click();
      const tick = page.getByTestId("allergen-check");
      await expect(tick).toContainText(WORDS.noNumber.confirm[language === "en" ? 0 : 1]);
      await tick.scrollIntoViewIfNeeded();
      // The tick itself: the menu's own tabs, under the bill, scroll sideways by design.
      expect(await tick.evaluate((box) => box.scrollWidth - box.clientWidth), `the allergen tick, ${width}px wide, in ${language}`).toBeLessThanOrEqual(0);
      if (process.env.DAN_PICTURES) {
        await page.waitForTimeout(500);
        await page.screenshot({ path: `${process.env.DAN_PICTURES}/no-phone-allergens-${width}-${language}.png` });
      }
    }
  }
}

for (const [name, phone, words] of [
  ["a shop with a number", PHONE, WORDS.number],
  ["a shop with no number", "", WORDS.noNumber],
] as const) {
  test(`${name}: the allergen tick, and what the checkout says when an order cannot go (a refusal is the cloud's answer changed on its way)`, async ({ page, request }) => {
    await call(request, SHOP, { p: { phone } });
    await ownCaller(page);
    await page.setViewportSize({ width: 1280, height: 800 });

    await add(page, 91, 2);
    await both(page, null, words.tooLarge);

    await add(page, 90);
    await page.getByTestId("checkout-next").click();
    await both(page, "allergen-check", words.none);
    await both(page, "allergen-check", words.confirm);

    // What goes to the shop about the tick: that it was ticked, and no words.
    const sent: string[] = [];
    page.on("request", (asked) => {
      if ((asked.postData() ?? "").includes("placeOrder")) sent.push(asked.postData()!);
    });
    await refuse(page, "placeOrder", "busy");
    await toPay(page, { payWith: "at_shop", name: "Sam Lee", phone: "07700 900123" });
    await page.getByTestId("send-order").click();
    await both(page, null, words.busy);
    const input = (JSON.parse(sent[0]) as { variables: { input: Record<string, unknown> } }).variables.input;
    expect(input).toMatchObject({ allergensConfirmed: true, confirmed: ["allergens"] });
    expect(sent[0]).not.toContain("allergy");

    for (const [code, expected] of [
      ["something_else", words.generic],
      // No answer to an order says it may have arrived, with a number or without (DAN-211, text 76).
      ["unreachable", UNANSWERED],
    ] as const) {
      await add(page, 90);
      await refuse(page, "placeOrder", code);
      await toPay(page, { payWith: "at_shop", name: "Sam Lee", phone: "07700 900123" });
      await page.getByTestId("send-order").click();
      await both(page, null, expected);
    }

    if (!phone) await pictureTheTick(page);
  });

  test(`${name}: the menu while no order is taken, and the order's page (answers changed on their way where the cloud cannot be brought there)`, async ({ page, request }) => {
    await call(request, SHOP, { p: { phone } });
    await ownCaller(page);
    await page.setViewportSize({ width: 390, height: 844 });
    const answer = await request.post(`${cloud}/graphql?shop=${shop.address}`, {
      headers: { origin: "http://localhost:3001", "do-connecting-ip": `10.114.1.${++callers}` },
      data: {
        query: "mutation($i: PlaceOrderInput!) { placeOrder(input: $i) { token } }",
        variables: { i: { customerName: "Sam Lee", phone: "07700 900123", notes: "", lines: [{ number: 81, qty: 1 }], payWith: "bank_transfer", allergensConfirmed: true, table: null } },
      },
    });
    const { token } = ((await answer.json()) as { data: { placeOrder: { token: string } } }).data.placeOrder;

    let as: "waiting" | "fixed" | "ranOut" | "noAnswer" = "waiting";
    await page.route(`${cloud}/graphql**`, async (route) => {
      const asked = route.request().postData() ?? "";
      if (!asked.includes("query Order(")) return route.fallback();
      if (as === "noAnswer") return route.abort();
      const response = await route.fetch();
      const body = (await response.json()) as { data?: { order?: Record<string, unknown> } };
      const order = body.data?.order;
      if (order && as === "ranOut") body.data!.order = { ...order, status: "expired", payBy: null, bankTransfer: null };
      if (order && as === "fixed") body.data!.order = { ...order, status: "new", number: 7, detailsOpen: true, customerName: "", phone: "" };
      await route.fulfill({ response, json: body });
    });
    await page.routeWebSocket(/\/graphql\/ws/, (socket) => void socket.close({ code: 1006 }));
    const open = async () => {
      await page.goto(`/${shop.address}/order/${token}`);
    };

    // The cloud's own answer to the change is a refusal that says the shop must make it.
    as = "fixed";
    await refuse(page, "setMyDetails", "details_fixed");
    await open();
    const mine = page.getByTestId("my-details");
    await mine.getByLabel("Name").fill("Sam Lee");
    await mine.getByLabel("Phone number").fill("07700 900123");
    await mine.getByTestId("my-details-save").click();
    await both(page, "my-details", words.fixed);

    as = "ranOut";
    await open();
    await both(page, "order-message", words.ranOut);

    as = "noAnswer";
    await open();
    await expect(page.getByTestId("order-no-answer")).toContainText(words.noAnswer[0], { timeout: 25_000 });
    await both(page, "order-no-answer", words.noAnswer);

    as = "waiting";
    const { awaitingPayments } = await call<{ awaitingPayments: { id: string }[] }>(request, "{ awaitingPayments { id } }");
    await call(request, "mutation($id: ID!) { rejectBankTransfer(id: $id) }", { id: awaitingPayments.at(-1)!.id });
    await open();
    await both(page, "order-message", words.rejected);
    await expect(page.getByTestId("call-shop")).toHaveCount(phone ? 1 : 0);
    if (!phone) await look(page, "no-phone-not-received");

    await page.route(`${cloud}/graphql**`, async (route) => {
      if (!(route.request().postData() ?? "").includes("query Shop")) return route.fallback();
      const response = await route.fetch();
      const body = (await response.json()) as { data?: { shop: { ordering: Record<string, unknown> } } };
      if (body.data) body.data.shop.ordering.acceptingOrders = false;
      await route.fulfill({ response, json: body });
    });
    await page.goto(`/${shop.address}`);
    await both(page, "not-ordering", words.closed);
    if (!phone) await look(page, "no-phone-menu-closed");
  });
}
