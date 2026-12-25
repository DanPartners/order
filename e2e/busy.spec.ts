import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { payingWith, toCheck } from "./checkout";
import { cardPaid, cloud, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";
import { spills } from "./spills";

/*
 * A shop with no room for one more order (DAN-265). Each limit is filled for real in the test cloud, one order at a
 * time as the ordering site places it, so that the refusal is the cloud's own and says what is busy and whether
 * another way to pay is open. Nothing the cloud answers is stood in for.
 */
test.skip(!cloudShopOn, cloudShopSkip);

/** A shop with 30 card orders that wait to be paid for, and the cards of two tables with nothing on them. */
let unpaid: CloudShop;
let unpaidTables: string[];
/** A shop with 60 orders to pay at the counter and 25 orders from tables in New, and the card of a table with nothing on it. */
let waiting: CloudShop;
let freeTable: string;

const PHONE = "020 7946 0018";

const WORDS = {
  en: {
    payOther: "Online payment is very busy just now. Go back and choose another way to pay, or try again in a few minutes.",
    payNone: "Online payment is very busy just now. Try again in a few minutes, or call the shop.",
    payNoneNoPhone: "Online payment is very busy just now. Try again in a few minutes, or ask at the shop.",
    wayOther: "The shop has a lot of orders waiting. Go back and choose another way to pay, or try again in a few minutes.",
    way: "The shop has a lot of orders waiting. Try again in a few minutes, or call the shop.",
  },
  zh: {
    payOther: "網上付款暫時繁忙。請返回選擇其他付款方式，或過幾分鐘再試。",
    payNone: "網上付款暫時繁忙。請過幾分鐘再試，或致電店舖。",
    payNoneNoPhone: "網上付款暫時繁忙。請過幾分鐘再試，或到店舖查詢。",
    wayOther: "店舖現在很多訂單。請返回選擇其他付款方式，或過幾分鐘再試。",
    way: "店舖現在很多訂單。請幾分鐘後再試，或致電店舖。",
  },
};
type Language = keyof typeof WORDS;
const LANGUAGES = Object.keys(WORDS) as Language[];

const call = <T>(request: APIRequestContext, shop: CloudShop, query: string, variables: Record<string, unknown> = {}) => owner<T>(request, shop.token, query, variables);
const settings = (request: APIRequestContext, shop: CloudShop, s: Record<string, unknown>) =>
  call(request, shop, "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", { s });
const phoneIs = (request: APIRequestContext, shop: CloudShop, phone: string) =>
  call(request, shop, "mutation($p: ShopPatch!) { updateShop(patch: $p) { __typename } }", { p: { phone } });

/** Collection paid at the counter or by card, as a new shop has it; `table`: with table service beside it. */
const both = (table = false) => ({ ...serving("collection"), table });
/** Collection paid by card alone. */
const cardsOnly = () => ({ ...serving("collection"), payInPerson: false, payments: { ...serving("collection").payments, collection: { inPerson: false, card: true, bankTransfer: false } } });

let callers = 0;
/** A caller's address of its own: the cloud takes only 5 orders from one, and 3 from one phone number, in ten minutes. */
const address = () => {
  const n = ++callers;
  return `100.${64 + Math.floor(Math.random() * 60)}.${Math.floor(n / 250)}.${(n % 250) + 1}`;
};

/** One call to the cloud from the ordering site's address, as a customer's phone makes it. */
async function customer<T>(request: APIRequestContext, shop: CloudShop, query: string, variables: Record<string, unknown>): Promise<T> {
  const answer = await request.post(`${cloud}/graphql?shop=${shop.address}`, { headers: { origin: "http://localhost:3001", "do-connecting-ip": address() }, data: { query, variables } });
  const body = (await answer.json()) as { data?: T; errors?: unknown };
  expect(body.errors, JSON.stringify(body.errors)).toBeUndefined();
  return body.data!;
}

let placed = 0;
/** An order placed as the ordering site places it: one egg fried rice, from an address and a phone number of its own. */
const place = (request: APIRequestContext, shop: CloudShop, input: Record<string, unknown>) =>
  customer(request, shop, "mutation($i: PlaceOrderInput!) { placeOrder(input: $i) { token } }", {
    i: { customerName: "Sam Lee", phone: `07700 ${900000 + ++placed}`, notes: "", lines: [{ number: 81, qty: 1 }], allergensConfirmed: true, table: null, ...input },
  });

/** Tables on the floor plan, and the code on each one's card. */
async function layTables(request: APIRequestContext, shop: CloudShop, count: number): Promise<string[]> {
  const tables = Array.from({ length: count }, (_, at) => ({ id: `t${at + 1}${Date.now()}`, name: `Table ${at + 1}`, areaId: null }));
  await call(request, shop, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { __typename } }", { p: { areas: [], tables } });
  const { tableCodes } = await call<{ tableCodes: { tableId: string; code: string }[] }>(request, shop, "{ tableCodes { tableId code } }");
  return tables.map((table) => tableCodes.find((entry) => entry.tableId === table.id)!.code);
}

test.beforeAll(async ({ playwright }) => {
  if (!cloudShopOn) return;
  test.setTimeout(300_000);
  const request = await playwright.request.newContext();
  unpaid = await makeCloudShop(request, "busycard");
  await phoneIs(request, unpaid, PHONE);
  for (let n = 0; n < 30; n++) await place(request, unpaid, { payWith: "card" });

  waiting = await makeCloudShop(request, "busyshop");
  await phoneIs(request, waiting, PHONE);
  await settings(request, waiting, both(true));
  for (let n = 0; n < 60; n++) await place(request, waiting, { payWith: "at_shop" });
  // Five orders from each of five tables: a table may send 6 in ten minutes. A sixth table is the guest's.
  const codes = await layTables(request, waiting, 6);
  freeTable = codes[5];
  for (const code of codes.slice(0, 5)) {
    const { joinTable } = await customer<{ joinTable: { token: string } }>(request, waiting, "mutation($c: String) { joinTable(code: $c) { token } }", { c: code });
    for (let n = 0; n < 5; n++) await place(request, waiting, { payWith: "at_shop", customerName: "", phone: "", tableToken: joinTable.token });
  }
  unpaidTables = await layTables(request, unpaid, LANGUAGES.length);
  await request.dispose();
});

/** A phone of its own: its caller's address, and Stripe stood in for. */
async function onAPhone(page: Page) {
  const caller = address();
  await page.route(`${cloud}/graphql**`, (route) => route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } }));
  await standInStripe(page);
  await page.setViewportSize({ width: 390, height: 844 });
}

const step = (page: Page) => page.getByTestId("checkout-step");
const refused = (page: Page) => page.getByTestId("checkout-refused");

/** One egg fried rice on the bill, open at its first step, in this language. */
async function bill(page: Page, path: string, language: Language) {
  await page.goto(path);
  await expect(page.getByTestId("dish-81")).toBeVisible({ timeout: 15_000 });
  if (language === "zh") await page.getByRole("button", { name: "中文", exact: true }).first().click();
  await page.getByTestId("dish-81").getByRole("button", { name: language === "en" ? /^Add/ : /^加入/ }).click();
  await page.getByTestId("basket-bar").click();
  await expect(page.getByTestId("checkout-line")).toHaveCount(1);
}

/** On to the last step with this way to pay, the name and phone given, and the card typed where it is by card. */
async function ready(page: Page, way: "card" | "at_shop") {
  await toCheck(page);
  await page.getByTestId(`pay-${way}`).click();
  await expect(payingWith(page, way)).toHaveCount(1);
  if (await page.locator("#name").count()) {
    await page.locator("#name").fill("Ann Wong");
    await page.locator("#phone").fill(`07700 8${String(Math.floor(Math.random() * 100000)).padStart(5, "0")}`);
  }
  if (way === "card") await page.getByLabel("Stand-in card number").fill("4242424242424242");
}

/** The refusal by the button, at both phones: nothing runs off the page, and a picture of each where DAN_PICTURES names a folder. */
async function pictures(page: Page, name: string) {
  const folder = process.env.DAN_PICTURES;
  for (const [width, height] of [[390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    await expect(refused(page)).toBeInViewport();
    // The bill and the words have arrived.
    await page.waitForTimeout(700);
    // The menu's row of category tabs scrolls sideways, so the last of them is off the page by design.
    expect((await spills(page)).filter((entry) => !/^"(Appetisers|Rice|小食|飯)" off the page/.test(entry)), `${name} at ${width}`).toEqual([]);
    if (folder) await page.screenshot({ path: `${folder}/${name}-${width}.png` });
  }
  await page.setViewportSize({ width: 390, height: 844 });
}

/** The words by the button on the last step, and nowhere else. */
async function reads(page: Page, way: "card" | "at_shop", words: string) {
  await expect(refused(page)).toHaveText(words);
  await expect(refused(page)).toHaveAttribute("data-at", "send");
  await expect(payingWith(page, way)).toHaveCount(1);
}

for (const language of LANGUAGES) {
  const words = WORDS[language];

  test(`too many cards wait, at a shop that takes the counter too: the customer reads so, goes back, and sends the order to pay there, in ${language} (DAN-265)`, async ({ page, request }) => {
    await settings(request, unpaid, both());
    await onAPhone(page);
    await bill(page, `/${unpaid.address}`, language);
    await ready(page, "card");
    await page.getByTestId("send-order").click();
    await reads(page, "card", words.payOther);
    await pictures(page, `busy-pay-other-${language}`);

    // Back is where the way to pay is chosen, beside the menu on a wide screen too. The bill is as it was, and the same press is refused again.
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByTestId("checkout-back").click();
    await expect(step(page)).toHaveAttribute("data-step", "check");
    await expect(page.getByTestId("pay-card")).toBeInViewport();
    await expect(page.getByTestId("pay-at_shop")).toBeVisible();
    await page.getByTestId("pay-card").click();
    await page.getByTestId("send-order").click();
    await reads(page, "card", words.payOther);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId("checkout-back").click();
    await expect(step(page)).toHaveAttribute("data-step", "check");
    await expect(page.getByTestId("pay-at_shop")).toBeVisible();
    await ready(page, "at_shop");
    await expect(refused(page)).toHaveCount(0);
    await expect(page.getByTestId("checkout-total")).toHaveText("£3.90");
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
  });

  test(`too many cards wait at a shop that takes cards alone: it says to try again or to call, or to ask where there is no number, in ${language} (DAN-265)`, async ({ page, request }) => {
    await settings(request, unpaid, cardsOnly());
    try {
      for (const [phone, name, said] of [[PHONE, "busy-pay-none", words.payNone], ["", "busy-pay-none-no-phone", words.payNoneNoPhone]]) {
        await phoneIs(request, unpaid, phone);
        await page.unrouteAll({ behavior: "wait" });
        await onAPhone(page);
        await page.goto(`/${unpaid.address}`);
        await page.evaluate(() => localStorage.clear());
        await bill(page, `/${unpaid.address}`, language);
        await ready(page, "card");
        await page.getByTestId("send-order").click();
        await reads(page, "card", said);
        await pictures(page, `${name}-${language}`);
        // The same press can be made again.
        await expect(page.getByTestId("send-order")).toBeEnabled();
      }
    } finally {
      await phoneIs(request, unpaid, PHONE);
      await settings(request, unpaid, both());
    }
  });

  test(`too many wait to pay at the counter: a customer who chooses it reads that another way is open, in ${language} (DAN-265)`, async ({ page, request }) => {
    await onAPhone(page);
    await bill(page, `/${waiting.address}`, language);
    await ready(page, "at_shop");
    await page.getByTestId("send-order").click();
    await reads(page, "at_shop", words.wayOther);
    await pictures(page, `busy-way-other-${language}`);
    await page.getByTestId("checkout-back").click();
    await expect(page.getByTestId("pay-card")).toBeInViewport();
    // And by card it goes: the card is taken, and once Stripe says it is paid, the order stands.
    await ready(page, "card");
    await page.getByTestId("send-order").click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { stubStripe: { confirms: unknown[] } }).stubStripe.confirms.length)).toBe(1);
    await cardPaid(request, waiting);
    await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 20_000 });
  });

  test(`too many cards wait and a guest at a table pays by card: it says another way is open, and the table's order goes to be paid at the counter, in ${language} (DAN-265)`, async ({ page, request }) => {
    await settings(request, unpaid, both(true));
    try {
      await onAPhone(page);
      await bill(page, `/${unpaid.address}/t/${unpaidTables[LANGUAGES.indexOf(language)]}`, language);
      await ready(page, "card");
      await page.getByTestId("send-order").click();
      await reads(page, "card", words.payOther);
      await pictures(page, `busy-table-pay-other-${language}`);
      await page.getByTestId("checkout-back").click();
      await expect(step(page)).toHaveAttribute("data-step", "check");
      await ready(page, "at_shop");
      await page.getByTestId("send-order").click();
      await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 15_000 });
    } finally {
      await settings(request, unpaid, both());
    }
  });

  test(`the counter is switched on after the page was read: the customer turned away from the card finds it on going back, in ${language} (DAN-265)`, async ({ page, request }) => {
    await settings(request, unpaid, cardsOnly());
    try {
      await onAPhone(page);
      await bill(page, `/${unpaid.address}`, language);
      await ready(page, "card");
      // The owner takes money at the counter again, to make room.
      await settings(request, unpaid, both());
      await page.getByTestId("send-order").click();
      await reads(page, "card", words.payOther);
      await page.getByTestId("checkout-back").click();
      await expect(step(page)).toHaveAttribute("data-step", "check");
      await expect(page.getByTestId("pay-at_shop")).toBeVisible();
      await ready(page, "at_shop");
      await page.getByTestId("send-order").click();
      await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
    } finally {
      await settings(request, unpaid, both());
    }
  });

  test(`too many orders wait from tables: a guest, who has no other way, reads today's words and the table's bill is as it was, in ${language} (DAN-265)`, async ({ page }) => {
    await onAPhone(page);
    await bill(page, `/${waiting.address}/t/${freeTable}`, language);
    await ready(page, "at_shop");
    await page.getByTestId("send-order").click();
    await reads(page, "at_shop", words.way);
    await pictures(page, `busy-table-${language}`);
    await expect(page.getByTestId("checkout-total")).toHaveText("£3.90");
    // The table's cart is taken off it again, so that the next guest's bill starts empty.
    await page.getByTestId("checkout-back").click();
    await page.getByTestId("checkout-back").click();
    await expect(page.getByTestId("checkout-line")).toHaveCount(1);
    await page.getByTestId("checkout-line").getByRole("button", { name: language === "en" ? "Remove one: 81" : "減一份: 81" }).click();
    await expect(page.getByTestId("checkout-line")).toHaveCount(0);
  });
}
