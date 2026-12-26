import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { toCheck } from "./checkout";
import { cloud, cloudCommand, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";

/**
 * A promo code that was typed is not dropped without a word (DAN-211, text 27), against a real Dan cloud: "Continue"
 * applies a code left in the box; one that came off is tried again when the way or the dishes change; and from the press
 * on Pay the price is not asked for again.
 *
 * DAN_PICTURES=<folder> also saves pictures there.
 */
test.skip(!cloudShopOn, cloudShopSkip);
// A running cloud takes up to a minute to put a shop on Dan Pro.
test.describe.configure({ timeout: 240_000 });

const SAVE = "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }";
const CODE = "mutation($i: PromoCodeInput!) { savePromoCode(input: $i) { id } }";
const both = { ...serving("collection"), delivery: true, deliveryFeePence: 250, deliveryMinimumPence: 0, payments: { ...serving("collection").payments, delivery: { inPerson: false, card: true, bankTransfer: false } } };
const codes = [
  { code: "TEN10", kind: "percent", value: 1000, ways: ["collection", "delivery"] },
  { code: "PICKUP", kind: "percent", value: 2000, ways: ["collection"] },
  { code: "LEAF10", kind: "percent", value: 1000, minPence: 1500, ways: ["collection", "delivery"] },
  { code: "ONCE", kind: "percent", value: 1000, maxUsesPerCustomer: 1, ways: ["collection"] },
];

const WORDS = {
  en: {
    unknown: "We don’t recognise that code.",
    minimum: "Spend £15.00 or more to use this code.",
    notDelivery: "This code can’t be used for delivery.",
    unchecked: "The price could not be worked out. Check your connection and try again.",
  },
  zh: {
    unknown: "找不到這個優惠碼。",
    minimum: "消費滿 £15.00 才可使用這個優惠碼。",
    notDelivery: "這個優惠碼不適用於外送。",
    unchecked: "未能計算價錢。請檢查網絡後再試。",
  },
};
type Language = keyof typeof WORDS;

let shop: CloudShop;
let madeAt = 0;
// The cloud closes a shop that has had no dashboard open for five minutes: a case that starts when the shop is three
// minutes old gets a new one.
test.beforeEach(async ({ playwright }) => {
  if (Date.now() - madeAt < 3 * 60_000) return;
  const request = await playwright.request.newContext();
  const started = Date.now();
  shop = await makeCloudShop(request, "kept");
  await owner(request, shop.token, SAVE, { s: both });
  cloudCommand(["shop", "plan", shop.address, "pro"]);
  const [first, ...rest] = codes;
  await expect(async () => {
    await owner(request, shop.token, CODE, { i: first });
  }).toPass({ timeout: 90_000, intervals: [3_000] });
  for (const code of rest) await owner(request, shop.token, CODE, { i: code });
  madeAt = started;
  await request.dispose();
});

const PHONE = { width: 390, height: 844 };

/** The customer's network, from an address of its own. What it asks the price with, and for which code, is noted. */
async function network(page: Page) {
  // On a phone, where the bill is a sheet: it stays up as the pictures change the screen's size.
  await page.setViewportSize(PHONE);
  const caller = `10.119.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  const here = { caller, asked: [] as string[], down: "", slowOrder: 0 };
  await standInStripe(page);
  await page.route(`${cloud}/graphql**`, async (route) => {
    const data = route.request().postData() ?? "";
    const headers = { ...route.request().headers(), "do-connecting-ip": caller };
    if (data.includes("quote(input")) {
      const code = (JSON.parse(data) as { variables: { input: { promoCode?: string } } }).variables.input.promoCode;
      if (code) here.asked.push(code);
      // The line is down for the price with this code.
      if (code && code === here.down) return route.abort("connectionreset");
    }
    if (here.slowOrder && data.includes("placeOrder")) {
      // The shop has the order at once; its answer is slow to come.
      const answer = await route.fetch({ headers: { ...headers, origin: new URL(page.url()).origin } });
      await new Promise((done) => setTimeout(done, here.slowOrder));
      return route.fulfill({ response: answer });
    }
    await route.continue({ headers });
  });
  return here;
}

/** The bill up, with these dishes on it, to be collected, in this language. */
async function billWith(page: Page, dishes: number[], language: Language = "en") {
  await page.goto(`/${shop.address}`);
  for (const number of dishes) await page.getByRole("button", { name: new RegExp(`^Add: ${number} `) }).first().click();
  if (language === "zh") await page.getByRole("button", { name: "中文", exact: true }).first().click();
  await page.getByTestId("basket-bar").click();
  await expect(page.getByTestId("checkout-line").first()).toBeInViewport();
  await page.getByTestId("way-collection").check();
}

const step = (page: Page) => page.getByTestId("checkout-step");
const box = (page: Page) => page.getByTestId("promo-input");
const said = (page: Page) => page.getByTestId("promo-error");
const applied = (page: Page) => page.getByTestId("promo-applied");
const goOn = (page: Page) => page.getByTestId("checkout-next").click();
const back = (page: Page) => page.getByTestId("checkout-back").click();
const line = (page: Page, number: number, what: "Add" | "Remove one" | "加" | "移除一份") => page.getByTestId("checkout-line").getByRole("button", { name: new RegExp(`[:：] ?${number}$`) }).nth(what === "Add" || what === "加" ? 1 : 0);

async function type(page: Page, code: string) {
  await box(page).fill(code);
  await box(page).press("Enter");
}

async function picture(page: Page, name: string) {
  if (!process.env.DAN_PICTURES) return;
  for (const [width, height] of [
    [320, 568],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(700);
    await said(page).or(applied(page)).first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${process.env.DAN_PICTURES}/${name}-${width}.png` });
  }
  await page.setViewportSize(PHONE);
}

for (const language of ["en", "zh"] as const) {
  test(`a code typed and not applied is applied by "Continue", which stays to show it; the next press goes on (${language}) (DAN-211, text 27)`, async ({ page }) => {
    const here = await network(page);
    await billWith(page, [1], language);
    await box(page).fill("ten10");
    await goOn(page);
    await expect(applied(page)).toHaveText("TEN10");
    await expect(page.getByTestId("checkout-promo-amount")).toHaveText("−£1.18");
    await expect(step(page)).toHaveAttribute("data-step", "order");
    await expect(applied(page)).toBeInViewport();
    expect(here.asked).toEqual(["TEN10"]);
    await goOn(page);
    await expect(step(page)).toHaveAttribute("data-step", "check");
  });

  test(`a wrong code is said once, and the next press goes on without it; an empty box goes on (${language}) (DAN-211, text 27)`, async ({ page }) => {
    const here = await network(page);
    await billWith(page, [1], language);
    await box(page).fill("nope42");
    await goOn(page);
    await expect(said(page)).toHaveText(WORDS[language].unknown);
    await expect(said(page)).toBeInViewport();
    await expect(step(page)).toHaveAttribute("data-step", "order");
    await picture(page, `promo-wrong-${language}`);
    await goOn(page);
    await expect(step(page)).toHaveAttribute("data-step", "check");
    // Come back to the first step: it has been said.
    await back(page);
    await goOn(page);
    await expect(step(page)).toHaveAttribute("data-step", "check");
    expect(here.asked).toEqual(["NOPE42"]);
    await back(page);
    await box(page).fill("");
    await goOn(page);
    await expect(step(page)).toHaveAttribute("data-step", "check");
  });

  test(`with no line at that press the price is said to be unknown, the code stays in the box, and the next press tries it (${language}) (DAN-211, text 27)`, async ({ page }) => {
    const here = await network(page);
    await billWith(page, [1], language);
    here.down = "TEN10";
    await box(page).fill("ten10");
    await goOn(page);
    await expect(said(page)).toHaveText(WORDS[language].unchecked);
    await expect(box(page)).toHaveValue("ten10");
    await expect(step(page)).toHaveAttribute("data-step", "order");
    await picture(page, `promo-unchecked-${language}`);
    here.down = "";
    await goOn(page);
    await expect(applied(page)).toHaveText("TEN10");
    await expect(said(page)).toHaveCount(0);
    await goOn(page);
    await expect(step(page)).toHaveAttribute("data-step", "check");
  });
}

for (const language of ["en", "zh"] as const) {
  test(`a code that came off for delivery is on again on collection, with no press (${language}) (DAN-211, text 27)`, async ({ page }) => {
    await network(page);
    await billWith(page, [1], language);
    await type(page, "pickup");
    await expect(page.getByTestId("checkout-promo-amount")).toHaveText("−£2.36");
    await page.getByTestId("way-delivery").check();
    await expect(said(page)).toHaveText(WORDS[language].notDelivery);
    await page.getByTestId("way-collection").check();
    await expect(applied(page)).toHaveText("PICKUP");
    await expect(page.getByTestId("checkout-promo-amount")).toHaveText("−£2.36");
    await expect(said(page)).toHaveCount(0);
  });

  test(`a code that came off for too little food is on again once there is enough, also after going on and back (${language}) (DAN-211, text 27)`, async ({ page }) => {
    await network(page);
    await billWith(page, [1, 81], language);
    await type(page, "leaf10");
    await expect(page.getByTestId("checkout-promo-amount")).toHaveText("−£1.57");
    await line(page, 81, "Remove one").click();
    await expect(said(page)).toHaveText(WORDS[language].minimum);
    await goOn(page);
    await expect(step(page)).toHaveAttribute("data-step", "check");
    await back(page);
    await line(page, 1, "Add").click();
    await expect(applied(page)).toHaveText("LEAF10");
    await expect(page.getByTestId("checkout-promo-amount")).toHaveText("−£2.36");
    await expect(said(page)).toHaveCount(0);
  });
}

test("a code the shop does not know is not tried again by itself; \"Continue\" tries it again for a changed bill (DAN-211, text 27)", async ({ page }) => {
  const here = await network(page);
  await billWith(page, [1]);
  await type(page, "nope42");
  await expect(said(page)).toHaveText(WORDS.en.unknown);
  await line(page, 1, "Add").click();
  await expect(page.getByTestId("checkout-total")).toHaveText("£23.60");
  await page.waitForTimeout(1500);
  expect(here.asked).toEqual(["NOPE42"]);
  await expect(said(page)).toHaveText(WORDS.en.unknown);
  await goOn(page);
  await expect.poll(() => here.asked.length).toBe(2);
  await expect(said(page)).toHaveText(WORDS.en.unknown);
  await expect(step(page)).toHaveAttribute("data-step", "order");
  await goOn(page);
  await expect(step(page)).toHaveAttribute("data-step", "check");
});

for (const language of ["en", "zh"] as const) {
  test(`with the phone number typed last and Pay pressed at once, the price is not asked again and nothing is said of the code (${language}) (DAN-211, text 27)`, async ({ page }) => {
    const here = await network(page);
    await billWith(page, [1], language);
    await type(page, "once");
    await expect(page.getByTestId("checkout-promo-amount")).toHaveText("−£1.18");
    await toCheck(page);
    await page.getByTestId("pay-at_shop").click();
    await expect(step(page)).toHaveAttribute("data-step", "pay");
    // The last step takes no press in its first half second (DAN-263).
    await page.waitForTimeout(700);
    await page.locator("#name").fill("Dev Patel");
    await page.locator("#phone").fill(`07700 900${200 + Math.floor(Math.random() * 700)}`);
    here.slowOrder = 3_000;
    const before = here.asked.length;
    await page.getByTestId("send-order").click();
    await page.waitForTimeout(1_800);
    expect(here.asked.length).toBe(before);
    await expect(page.getByTestId("promo-dropped")).toHaveCount(0);
    await expect(said(page)).toHaveCount(0);
    await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
  });
}

/** Ten wrong codes typed from one address, as somebody else on the same Wi-Fi would. */
async function tenWrongCodes(request: APIRequestContext, caller: string) {
  const { catalog } = await owner<{ catalog: { items: { number: number }[] } }>(request, shop.token, "{ catalog { items { number } } }");
  const data = { query: "query($i: QuoteInput!) { quote(input: $i) { totalPence } }", variables: { i: { lines: [{ number: catalog.items[0].number, qty: 1 }], promoCode: "GUESS", fulfilment: "collection" } } };
  const headers = { "do-connecting-ip": caller, origin: "http://localhost:3001" };
  for (let at = 0; at < 10; at += 1) {
    const answer = await request.post(`${cloud}/graphql?shop=${shop.address}`, { headers, data });
    expect(await answer.json()).toMatchObject({ errors: [{ extensions: { code: "promo_unknown" } }] });
  }
}

test("an order with a good code goes through after others on the same Wi-Fi typed ten wrong ones (DAN-211, text 27)", async ({ page, request }) => {
  const here = await network(page);
  await billWith(page, [1]);
  await type(page, "ten10");
  await expect(page.getByTestId("checkout-promo-amount")).toHaveText("−£1.18");
  await tenWrongCodes(request, here.caller);
  await toCheck(page);
  await page.getByTestId("pay-at_shop").click();
  await page.waitForTimeout(700);
  await page.locator("#name").fill("Dev Patel");
  await page.locator("#phone").fill(`07700 900${200 + Math.floor(Math.random() * 700)}`);
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
});

test("at a table, a wrong code is said once, and one refused for too little food goes on the table's bill once there is enough (DAN-211, texts 27 and 83)", async ({ page, request, browser }) => {
  await owner(request, shop.token, SAVE, { s: { ...both, table: true } });
  await owner(request, shop.token, CODE, { i: { code: "SEAT10", kind: "percent", value: 1000, minPence: 1500, ways: ["eat_in"] } });
  const table = `tkept${Date.now()}`;
  await owner(request, shop.token, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id } } }", { p: { areas: [], tables: [{ id: table, name: "1", areaId: null }] } });
  const { tableCodes } = await owner<{ tableCodes: { tableId: string; code: string }[] }>(request, shop.token, "{ tableCodes { tableId code } }");
  const card = `/${shop.address}/t/${tableCodes.find((entry) => entry.tableId === table)!.code}`;
  await network(page);
  await page.goto(card);
  await page.getByRole("button", { name: /^Add: 1 / }).first().click();
  const friend = await (await browser.newContext()).newPage();
  await network(friend);
  await friend.goto(card);
  await page.getByTestId("basket-bar").click();
  await friend.getByTestId("basket-bar").click();
  await expect(friend.getByTestId("checkout-total")).toHaveText("£11.80");

  // "Continue" tries a code left in the box once, says why, and the next press goes on without it.
  await box(page).fill("nosuch");
  await goOn(page);
  await expect(said(page)).toHaveText(WORDS.en.unknown);
  await expect(step(page)).toHaveAttribute("data-step", "order");
  await goOn(page);
  await expect(step(page)).toHaveAttribute("data-step", "check");
  await back(page);

  await type(page, "seat10");
  await expect(said(page)).toHaveText(WORDS.en.minimum);
  await expect(applied(friend)).toHaveCount(0);
  await line(page, 1, "Add").click();
  for (const phone of [page, friend]) {
    await expect(applied(phone)).toHaveText("SEAT10", { timeout: 15_000 });
    await expect(phone.getByTestId("checkout-total")).toHaveText("£21.24");
  }
  await expect(page.getByTestId("checkout-promo-by")).toHaveText("Added by you");
  await expect(said(page)).toHaveCount(0);

  // Taken off by the friend, it stays off: this phone does not put it back by itself.
  await friend.getByTestId("promo-remove").click();
  await expect(page.getByTestId("checkout-total")).toHaveText("£23.60");
  await line(page, 1, "Add").click();
  await expect(friend.getByTestId("checkout-total")).toHaveText("£35.40");
  await page.waitForTimeout(1500);
  await expect(applied(page)).toHaveCount(0);
  await friend.context().close();
});
