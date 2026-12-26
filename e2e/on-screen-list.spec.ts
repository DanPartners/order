import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { toCheck } from "./checkout";
import { cloud, cloudCommand, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";
import { spills } from "./spills";

/**
 * An order carries what was on the screen when its box was ticked (DAN-211,
 * text 81), on one shop of its own. The owner changes a dish while the bill is
 * open: something added to it stops the order before anything is placed or
 * charged, the tick comes off and the new list is there to read and tick.
 * Something taken away leaves the tick, and the order goes.
 * DAN_PICTURES=<folder> also saves pictures there, at both phones' sizes.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.use({ viewport: { width: 390, height: 844 } });

const both = serving("collection");
const SETTINGS = {
  ...both,
  table: true,
  bankTransfer: true,
  payments: { ...both.payments, collection: { inPerson: true, card: true, bankTransfer: true }, table: { inPerson: true, card: true, bankTransfer: false } },
};
// Made-up details: a test shop's, never a real account.
const BANK = { accountName: "Mei Chan Kitchen", sortCode: "123456", accountNumber: "12345678", referencePrefix: "MC" };
const AGAIN = { en: "Your order has changed. Read this and tick it again.", zh: "你的訂單已更改，請查看後再次剔選。" };
type Language = keyof typeof AGAIN;
const RICE = ["eggs", "soya", "gluten"];

let shop: CloudShop;
let rice = "";
/** The shop's own group and its two entries. */
let group = "";
let entries: string[] = [];
let card = "";

const staff = <T,>(request: APIRequestContext, query: string, variables: Record<string, unknown> = {}) => owner<T>(request, shop.token, query, variables);
const patch = (request: APIRequestContext, p: Record<string, unknown>) =>
  staff(request, "mutation($id: ID!, $p: ItemPatch!) { updateItem(id: $id, patch: $p) { id } }", { id: rice, p });
/** What the rice carries: allergens, and entries of the shop's own group. */
const carries = (request: APIRequestContext, allergens: string[], own: string[] = [entries[0]]) =>
  patch(request, { constraints: [...allergens.map((allergen) => `allergens/${allergen}`), ...own] });
const orders = async (request: APIRequestContext) => (await staff<{ orders: { id: string }[] }>(request, "{ orders { id } }")).orders.length;

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(180_000);
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "onscreen");
  await staff(request, "mutation($s: OrderingSettingsInput!, $b: BankDetailsInput) { updateOrderingSettings(settings: $s, bank: $b) { __typename } }", { s: SETTINGS, b: BANK });
  const { catalog } = await staff<{ catalog: { items: { id: string; number: number }[] } }>(request, "{ catalog { items { id number } } }");
  rice = catalog.items.find((item) => item.number === 81)!.id;
  const fields = "id nameEn nameZh entries { id nameEn nameZh } confirmEn confirmZh ask on";
  const { constraintGroups } = await staff<{ constraintGroups: unknown[] }>(request, `{ constraintGroups { ${fields} } }`);
  const age = { nameEn: "Age check", nameZh: "年齡確認", confirmEn: "I am old enough for these.", confirmZh: "本人年齡符合要求。", ask: "when_tagged", on: true, entries: [{ nameEn: "Over 18", nameZh: "十八歲以上" }, { nameEn: "Alcohol", nameZh: "含酒精" }] };
  const { saveConstraintGroups } = await staff<{ saveConstraintGroups: { id: string; nameEn: string; entries: { id: string }[] }[] }>(request, "mutation($g: [ConstraintGroupInput!]!) { saveConstraintGroups(groups: $g) { id nameEn entries { id } } }", { g: [...constraintGroups, age] });
  const saved = saveConstraintGroups.find((entry) => entry.nameEn === "Age check")!;
  group = saved.id;
  entries = saved.entries.map((entry) => `${saved.id}/${entry.id}`);
  const tables = [{ id: `tscreen${Date.now()}`, name: "1", areaId: null }];
  await staff(request, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id } } }", { p: { areas: [], tables } });
  card = (await staff<{ tableCodes: { code: string }[] }>(request, "{ tableCodes { tableId code } }")).tableCodes[0].code;
  // A code that takes the whole bill is part of Dan Pro. A running cloud takes up to a minute to know the plan.
  cloudCommand(["shop", "plan", shop.address, "pro"]);
  await expect
    .poll(
      async () => {
        const answer = await request.post(`${cloud}/graphql`, {
          headers: { authorization: `Bearer ${shop.token}` },
          data: { query: "mutation($i: PromoCodeInput!) { savePromoCode(input: $i) { id } }", variables: { i: { code: "FREEMEAL", kind: "fixed", value: 50000, ways: ["collection"] } } },
        });
        return ((await answer.json()) as { errors?: unknown }).errors;
      },
      { timeout: 90_000, intervals: [2000] },
    )
    .toBeUndefined();
  await request.dispose();
});

test.beforeEach(async ({ request }) => {
  await patch(request, { nameEn: "Egg fried rice", nameZh: "蛋炒飯" });
  await carries(request, RICE);
});

type Stub = { wallet: string[]; confirms: unknown[] };
const seen = (page: Page) => page.evaluate(() => (window as unknown as { stubStripe: Stub }).stubStripe);

/** A phone on an address of its own, at the menu with nothing kept from before. */
async function phone(page: Page, language: Language, { wallet, at }: { wallet?: "applePay"; at?: string } = {}) {
  const caller = `10.123.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  await page.route(`${cloud}/graphql**`, (route) => route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } }));
  await standInStripe(page);
  if (wallet) await page.addInitScript((which) => void ((window as unknown as { stubWallet: string }).stubWallet = which), wallet);
  await page.goto(at ?? `/${shop.address}`);
  await expect(page.getByTestId("dish-81")).toBeVisible();
  if (at) await expect(page.getByTestId("ordering-for")).toBeVisible();
  if (language === "zh") await page.getByRole("button", { name: "中文", exact: true }).first().click();
  await page.getByRole("button", { name: language === "zh" ? /^加入.*81 / : /^Add: 81 / }).first().click();
}

const step = (page: Page) => page.getByTestId("checkout-step");
const tick = (page: Page) => page.getByTestId("allergen-confirm");
const own = (page: Page) => page.getByTestId(`constraint-confirm-${group}`);
/** What is on a tag: under an item for its allergens, or of the shop's own group. */
const listed = (page: Page, check: "allergen" | "own") => page.getByTestId(check === "allergen" ? "allergen-item" : `constraint-check-${group}`).getByRole("listitem");
const openBill = async (page: Page) => {
  await page.getByTestId("basket-bar").click();
  await expect(step(page)).toHaveAttribute("data-step", "order");
};
/** The name and phone, where this order asks for them: by what the boxes are for, so in either language. */
async function details(page: Page) {
  const asked = page.getByTestId("checkout-details");
  if (!(await asked.count())) return;
  await asked.locator('input[autocomplete="name"]').fill("Sam");
  await asked.locator('input[autocomplete="tel"]').fill(`07700 9${String(Math.floor(Math.random() * 100_000)).padStart(5, "0")}`);
}

type Way = "at_shop" | "card" | "bank_transfer" | "free" | "wallet" | "table";

/** From the menu to the point of sending, both boxes ticked. */
async function ready(page: Page, way: Way) {
  await openBill(page);
  if (way === "free") {
    await page.getByTestId("promo-input").fill("FREEMEAL");
    await page.getByTestId("promo-input").press("Enter");
    await expect(page.getByTestId("checkout-total")).toHaveText("£0.00");
  }
  await toCheck(page);
  await own(page).check();
  await onToSend(page, way);
}
/** From "Before you pay", with its boxes ticked, to the button that sends. */
async function onToSend(page: Page, way: Way) {
  if (way === "free") await page.getByTestId("checkout-next").click();
  else await page.getByTestId(`pay-${way === "card" || way === "bank_transfer" ? way : way === "wallet" ? "card" : "at_shop"}`).click();
  await expect(step(page)).toHaveAttribute("data-step", "pay");
  await details(page);
  if (way === "card") await page.getByLabel("Stand-in card number").fill("4242424242424242");
}
const press = (page: Page, way: Way) => (way === "wallet" ? page.getByTestId("wallet-buttons").getByRole("button").click() : page.getByTestId("send-order").click());

/** The order went: the shop has it, or has been asked for the money for it. */
async function went(page: Page, way: Way, request: APIRequestContext, before: number) {
  if (way === "card" || way === "wallet") await expect.poll(async () => (await seen(page)).confirms.length).toBe(1);
  // Numbered once it is paid: the order's own page says so.
  else if (way === "bank_transfer") await expect(page.getByTestId("order-number")).toHaveText("Number given once paid", { timeout: 10_000 });
  else {
    await expect(page.getByTestId("order-number")).toHaveText(/#\d+/, { timeout: 10_000 });
    expect(await orders(request)).toBe(before + 1);
  }
}

/** Saves pictures at both phones' sizes of what `about` shows, with nothing cut off or run sideways. */
async function pictures(page: Page, name: string, about: ReturnType<Page["getByTestId"]>) {
  const folder = process.env.DAN_PICTURES;
  for (const [width, height] of [[390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    await about.scrollIntoViewIfNeeded();
    await page.waitForTimeout(700);
    expect((await spills(page)).filter((entry) => !/^"(Appetisers|Rice|小食|飯)" off the page/.test(entry)), `${name} at ${width}`).toEqual([]);
    if (folder) await page.screenshot({ path: `${folder}/${name}-${width}.png` });
  }
  await page.setViewportSize({ width: 390, height: 844 });
}

const CASES: [Way, Language][] = [
  ["at_shop", "en"],
  ["at_shop", "zh"],
  ["card", "en"],
  ["bank_transfer", "en"],
  ["free", "en"],
  ["wallet", "en"],
  ["table", "en"],
  ["table", "zh"],
];

for (const [way, language] of CASES) {
  test(`an allergen added under an open bill stops the order until it is read and ticked (${way}, ${language})`, async ({ page, request }) => {
    await phone(page, language, { wallet: way === "wallet" ? "applePay" : undefined, at: way === "table" ? `/${shop.address}/t/${card}` : undefined });
    await ready(page, way);
    const before = await orders(request);
    await carries(request, [...RICE, "milk"]);
    await press(page, way);
    await expect(step(page)).toHaveAttribute("data-step", "check");
    await expect(page.getByTestId("confirm-problem")).toHaveText(AGAIN[language]);
    await expect(page.getByTestId("checkout-refused")).toHaveCount(0);
    await expect(tick(page)).not.toBeChecked();
    await expect(listed(page, "allergen").filter({ hasText: language === "zh" ? "奶" : "Milk" })).toHaveCount(1);
    // The other box was for its own list, which has not changed.
    await expect(own(page)).toBeChecked();
    expect(await orders(request)).toBe(before);
    if (way === "card" || way === "wallet") expect((await seen(page)).confirms).toHaveLength(0);
    if (way === "wallet") expect((await seen(page)).wallet).toEqual(["opened", "failed"]);
    if (way === "at_shop") await pictures(page, `ticked-again-${language}`, page.getByTestId("confirm-problem"));
    await tick(page).check();
    await onToSend(page, way);
    await press(page, way);
    await went(page, way, request, before);
  });
}

test("an allergen taken away under an open bill leaves the tick, and the order goes", async ({ page, request }) => {
  await phone(page, "en");
  await ready(page, "at_shop");
  const before = await orders(request);
  await carries(request, ["eggs", "gluten"]);
  await press(page, "at_shop");
  await went(page, "at_shop", request, before);
});

for (const language of ["en", "zh"] as const) {
  test(`one of the shop's own entries added stops the order, and one taken away does not (${language})`, async ({ page, request }) => {
    await phone(page, language);
    await ready(page, "at_shop");
    const before = await orders(request);
    await carries(request, RICE, entries);
    await press(page, "at_shop");
    await expect(step(page)).toHaveAttribute("data-step", "check");
    await expect(page.getByTestId("confirm-problem")).toHaveText(AGAIN[language]);
    await expect(page.getByTestId("checkout-refused")).toHaveCount(0);
    await expect(own(page)).not.toBeChecked();
    await expect(tick(page)).toBeChecked();
    await expect(listed(page, "own")).toHaveCount(2);
    expect(await orders(request)).toBe(before);
    await own(page).check();
    await onToSend(page, "at_shop");
    // Taken away again before the press: more was on the screen than the order carries, which is fine.
    await carries(request, RICE);
    await press(page, "at_shop");
    await went(page, "at_shop", request, before);
  });
}

test("a new name alone on a dish does not stop its order; a new dish typed over it, with its own allergens, does", async ({ page, request }) => {
  await phone(page, "en");
  await ready(page, "at_shop");
  const before = await orders(request);
  await patch(request, { nameEn: "House fried rice" });
  await press(page, "at_shop");
  await went(page, "at_shop", request, before);
  await phone(page, "en");
  await ready(page, "at_shop");
  await patch(request, { nameEn: "Seafood rice", nameZh: "海鮮炒飯" });
  await carries(request, [...RICE, "fish"]);
  await press(page, "at_shop");
  await expect(page.getByTestId("confirm-problem")).toHaveText(AGAIN.en);
  await expect(listed(page, "allergen").filter({ hasText: "Fish" })).toHaveCount(1);
  expect(await orders(request)).toBe(before + 1);
});

test("the list on the screen goes with the tick, beside the ticks and as it was when ticked", async ({ page }) => {
  await phone(page, "en");
  const sent = page.waitForRequest((request) => (request.postData() ?? "").includes("placeOrder("));
  await ready(page, "at_shop");
  await press(page, "at_shop");
  const { input } = ((await sent).postDataJSON() as { variables: { input: { confirmed: string[]; confirmedEntries: string[]; allergensConfirmed: boolean } } }).variables;
  expect(input.allergensConfirmed).toBe(true);
  expect(input.confirmed.sort()).toEqual(["allergens", group].sort());
  expect(input.confirmedEntries.sort()).toEqual([...RICE.map((allergen) => `allergens/${allergen}`), entries[0]].sort());
});
