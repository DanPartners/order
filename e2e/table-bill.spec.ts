import { expect, test, type Browser, type Page } from "@playwright/test";
import { toCheck, toPay } from "./checkout";
import { cloud, cloudCommand, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";

/**
 * At a table, a promo code and the shop's optional charges are the table's
 * (DAN-211, text 83): what one guest applies or takes off is on every phone,
 * with who did it and the same total, and a guest past the first step is told
 * when it changes. Against a real Dan cloud (e2e/cloud-shop.ts).
 *
 * DAN_PICTURES=<folder> also saves pictures there.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.describe.configure({ timeout: 180_000 });

const pictures = process.env.DAN_PICTURES ?? "";

async function picture(page: Page, name: string) {
  if (!pictures) return;
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${pictures}/${name}.png` });
}

// A discount the shop ticks, and an extra it does not: only a discount can start ticked on a newer cloud (DAN-291).
const EXTRAS = [
  { id: "offer", nameEn: "Table offer", nameZh: "堂食優惠", level: "bill", kind: "percent", value: -500, auto: true },
  { id: "tip", nameEn: "Tip for the team", nameZh: "員工貼士", level: "bill", kind: "fixed", value: 100, auto: false },
];

/** A shop on Dan Pro with two optional add-ons, a code, and two tables. Answers it with the tables' card codes. */
async function tableShop(request: Parameters<typeof makeCloudShop>[0]): Promise<{ shop: CloudShop; cards: string[] }> {
  const shop = await makeCloudShop(request, "tbill");
  await owner(request, shop.token, "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", { s: serving("table") });
  await owner(request, shop.token, "mutation($a: [AddonInput!]!) { updateAddons(addons: $a) { id } }", { a: EXTRAS });
  const tables = [1, 2].map((n) => ({ id: `tbill${Date.now()}${n}`, name: String(n), areaId: null }));
  await owner(request, shop.token, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id } } }", { p: { areas: [], tables } });
  const { tableCodes } = await owner<{ tableCodes: { tableId: string; code: string }[] }>(request, shop.token, "{ tableCodes { tableId code } }");
  cloudCommand(["shop", "plan", shop.address, "pro"]);
  await expect(async () => {
    const answer = await request.post(`${cloud}/graphql`, {
      headers: { authorization: `Bearer ${shop.token}` },
      data: { query: "mutation($i: PromoCodeInput!) { savePromoCode(input: $i) { id } }", variables: { i: { code: "LUNCH10", kind: "percent", value: 1000, ways: ["eat_in"] } } },
    });
    expect(((await answer.json()) as { errors?: unknown[] }).errors).toBeUndefined();
  }).toPass({ timeout: 90_000, intervals: [3_000] });
  return { shop, cards: tables.map((table) => tableCodes.find((entry) => entry.tableId === table.id)!.code) };
}

/** A guest's phone at the table, on the menu. */
async function guest(browser: Browser, shop: CloudShop, card: string, language: "en" | "zh" = "en"): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 320, height: 568 } })).newPage();
  await standInStripe(page);
  await page.goto(`/${shop.address}/t/${card}`);
  await expect(page.getByTestId("ordering-for")).toBeVisible();
  if (language === "zh") await page.getByRole("button", { name: "中文", exact: true }).first().click();
  return page;
}

const openBill = async (page: Page) => {
  await page.getByTestId("basket-bar").click();
  await expect(page.getByTestId("checkout-lines")).toBeVisible();
};

const total = async (page: Page) => (await page.getByTestId("checkout-total").textContent())!.trim();
/** Both phones say this total, and no other. */
async function both(one: Page, other: Page, sum: string) {
  await expect(one.getByTestId("checkout-total")).toHaveText(sum);
  await expect(other.getByTestId("checkout-total")).toHaveText(sum);
}

test("a code and the charges changed on one phone are on the other, with who did it; a change is said past the first step; and the order has them", async ({ browser, request }) => {
  const { shop, cards } = await tableShop(request);
  const ann = await guest(browser, shop, cards[0]);
  await ann.getByRole("button", { name: /^Add: 1 / }).click();
  const jo = await guest(browser, shop, cards[0], "zh");
  await openBill(ann);
  await openBill(jo);
  // £11.80 of duck, less the shop's 5%.
  await both(ann, jo, "£11.21");

  await ann.getByTestId("promo-input").fill("lunch10");
  await ann.getByTestId("promo-input").press("Enter");
  await expect(ann.getByTestId("checkout-promo-by")).toHaveText("Added by you");
  await expect(jo.getByTestId("checkout-promo-by")).toHaveText("加入者：客人 1");
  await ann.getByTestId("bill-addon-offer").click();
  await expect(ann.getByTestId("bill-addon-by-offer")).toHaveText("Taken off by you");
  await expect(jo.getByTestId("bill-addon-by-offer")).toHaveText("移除者：客人 1");
  await expect(jo.getByTestId("bill-addon-offer")).not.toBeChecked();
  await ann.getByTestId("bill-addon-tip").click();
  await expect(ann.getByTestId("bill-addon-by-tip")).toHaveText("Added by you");
  await expect(jo.getByTestId("bill-addon-by-tip")).toHaveText("加入者：客人 1");
  // £11.80 and the £1 tip, less the code's 10%.
  await both(ann, jo, "£11.52");
  await jo.getByTestId("checkout-addons").scrollIntoViewIfNeeded();
  await picture(jo, "table-bill-zh-320");
  await ann.getByTestId("checkout-addons").scrollIntoViewIfNeeded();
  await picture(ann, "table-bill-en-320");

  // Jo goes on to the second step, and then to the last; Ann goes on changing the bill.
  await toCheck(jo);
  await ann.getByTestId("bill-addon-tip").click();
  await expect(jo.getByTestId("table-changed")).toContainText("同枱有人更改了訂單，現在是 £10.62。");
  // On a screen this short the line is part of the bill that scrolls, seen whole, and the foot stays a third of it or less.
  await expect(jo.getByTestId("table-changed")).toBeInViewport({ ratio: 1 });
  const body = (await jo.getByTestId("table-changed").locator("xpath=ancestor::div[contains(@class, 'overflow-y-auto')]").boundingBox())!;
  expect(568 - (body.y + body.height)).toBeLessThanOrEqual(568 / 3);
  await picture(jo, "table-changed-zh-320");
  await toPay(jo, { payWith: "at_shop" });
  await ann.getByTestId("promo-remove").click();
  await expect(jo.getByTestId("table-changed")).toContainText("£11.80");
  await ann.getByTestId("promo-input").fill("LUNCH10");
  await ann.getByTestId("promo-apply").click();
  await both(ann, jo, "£10.62");

  expect(await total(jo)).toBe("£10.62");
  await expect(jo.getByTestId("send-order")).toBeEnabled();
  await jo.waitForTimeout(700);
  await jo.getByTestId("send-order").click();
  await expect
    .poll(async () => (await owner<{ orders: { totalPence: number; promo: { code: string } | null }[] }>(request, shop.token, "{ orders { totalPence promo { code } } }")).orders)
    .toEqual([{ totalPence: 1062, promo: { code: "LUNCH10" } }]);
});
