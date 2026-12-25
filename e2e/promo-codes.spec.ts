import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { readHead, toPay } from "./checkout";
import { cloud, cloudCommand, cloudShopOn, cloudShopSkip, makeCloudShop, owner, standInStripe, type CloudShop } from "./cloud-shop";

/**
 * Promo codes at checkout (RK, 10 Dec 2026, DAN-67), against a real Dan
 * cloud, each test on a shop of its own (e2e/cloud-shop.ts) that Dan moves to
 * Dan Pro. The customer types a code on the bill. One the shop does not have,
 * and one that asks for a bigger bill, are refused in the customer's words; a
 * code the shop has is a line on the bill, which the shop works out. A code
 * for one use per customer needs the phone number, so Skip is not offered,
 * and a second order from that phone loses the code, with the reason said. A
 * code that takes the bill to £0 is a free order: nothing to pay, and the bill
 * says so.
 *
 * DAN_PICTURES=<folder> also saves pictures of each step there.
 */
test.skip(!cloudShopOn, cloudShopSkip);
// A running cloud takes up to a minute to put a shop on Dan Pro.
test.describe.configure({ timeout: 180_000 });

const pictures = process.env.DAN_PICTURES ?? "";

async function picture(page: Page, name: string) {
  if (!pictures) return;
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${pictures}/${name}.png` });
}

const SAVE = "mutation($i: PromoCodeInput!) { savePromoCode(input: $i) { id } }";

/**
 * Dan moves the shop to Dan Pro and the owner adds the codes. A running cloud takes up the new plan within a
 * minute: until then the owner's first code is refused (`feature_locked`), so it is tried again.
 */
async function withCodes(request: APIRequestContext, shop: CloudShop, codes: Record<string, unknown>[]) {
  cloudCommand(["shop", "plan", shop.address, "pro"]);
  const [first, ...rest] = codes;
  await expect(async () => {
    const answer = await request.post(`${cloud}/graphql`, { headers: { authorization: `Bearer ${shop.token}` }, data: { query: SAVE, variables: { i: first } } });
    expect(((await answer.json()) as { errors?: unknown[] }).errors).toBeUndefined();
  }).toPass({ timeout: 90_000, intervals: [3_000] });
  for (const code of rest) await owner(request, shop.token, SAVE, { i: code });
}

/** The shop's menu with nothing kept from before, the duck in the basket (and the rice too, when asked), and the bill open. */
async function billWith(page: Page, shop: CloudShop, rice: boolean) {
  await standInStripe(page);
  await page.goto(`/${shop.address}`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByRole("button", { name: /^Add: 1 / }).click();
  if (rice) {
    await page.getByRole("button", { name: /Rice/ }).first().click();
    await page.getByRole("button", { name: /^Add: 81 / }).click();
  }
  await page.getByTestId("basket-bar").click();
  await expect(page.getByTestId("promo-input")).toBeVisible();
}

/** Types a code on the bill and applies it with Enter, as a customer on a phone would. */
async function typeCode(page: Page, code: string) {
  await page.getByTestId("promo-input").fill(code);
  await page.getByTestId("promo-input").press("Enter");
}

type Placed = { customerName: string; totalPence: number; promo: { code: string; amountPence: number } | null; payment: { method: string; status: string; free: boolean } };
const ORDERS = "{ orders { customerName totalPence promo { code amountPence } payment { method status free } } }";

test("a customer's code is refused in their words, then taken off the food on the bill; once per customer means a phone number, and a second order loses it", async ({ page, request }) => {
  const shop = await makeCloudShop(request, "promo");
  // 10% off, on £15.00 of food or more, once per customer, for collection.
  await withCodes(request, shop, [{ code: "LUNCH10", kind: "percent", value: 1000, minPence: 1500, maxUsesPerCustomer: 1, ways: ["collection"] }]);

  // The duck alone (£11.80). A code the shop does not have.
  await billWith(page, shop, false);
  await typeCode(page, "nope42");
  const error = page.getByTestId("promo-error");
  await expect(error).toHaveText("We don’t recognise that code.");
  await expect(error).toHaveAttribute("data-code", "promo_unknown");
  // Typed in small letters, as most people do: the shop's code, but for a bigger bill. The amount is the code's own.
  await typeCode(page, "lunch10");
  await expect(error).toHaveText("Spend £15.00 or more to use this code.");
  await expect(page.getByTestId("checkout-total")).toHaveText("£11.80");
  await picture(page, "1-code-refused");

  // With the rice too (£15.70), the code is a line on the bill: 10% of the food, worked out by the shop.
  await billWith(page, shop, true);
  await typeCode(page, "lunch10");
  await expect(page.getByTestId("promo-applied")).toHaveText("LUNCH10");
  const line = page.getByTestId("checkout-promo-line");
  await expect(line).toContainText("Code LUNCH10");
  await expect(line).toContainText("10%");
  await expect(page.getByTestId("checkout-promo-amount")).toHaveText("−£1.57");
  await expect(page.getByTestId("checkout-total")).toHaveText("£14.13");
  await picture(page, "2-code-on-the-bill");

  // Too many prices asked for from this Wi-Fi (DAN-260): the total is not known, and a code that is on the bill stays on it.
  const limited = (route: import("@playwright/test").Route) =>
    (route.request().postData() ?? "").includes("quote(input")
      ? route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: { data: null, errors: [{ message: "", extensions: { code: "rate_limited" } }] } })
      : route.fallback();
  await page.route(`${cloud}/graphql**`, limited);
  await page.getByTestId("checkout-line").first().getByRole("button", { name: /^Add: / }).click();
  await expect(page.getByTestId("price-failed")).toContainText("We cannot work out the total just now.");
  await expect(page.getByTestId("promo-applied")).toHaveText("LUNCH10");
  // Refused a second time, it is still a code that was on the bill (DAN-211, text 44).
  const again = page.waitForResponse((answer) => (answer.request().postData() ?? "").includes("quote(input"));
  await page.getByTestId("price-failed").getByRole("button", { name: "Try again" }).click();
  await again;
  await page.waitForTimeout(300);
  await expect(page.getByTestId("price-failed")).toContainText("We cannot work out the total just now.");
  await expect(page.getByTestId("promo-applied")).toHaveText("LUNCH10");
  await page.unroute(`${cloud}/graphql**`, limited);
  await page.getByTestId("price-failed").getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("checkout-promo-line")).toContainText("10%");
  await page.getByTestId("checkout-line").first().getByRole("button", { name: /^Remove one: / }).click();
  await expect(page.getByTestId("checkout-total")).toHaveText("£14.13");

  // Once per customer goes by the phone number: the details are asked for before the order goes, even paying by card,
  // which without the code would go to the kitchen first and have them added after (DAN-165).
  await toPay(page, { payWith: "card" });
  await expect(page.getByTestId("checkout-details")).toBeVisible();
  await expect(page.getByTestId("details-later")).toHaveCount(0);
  // Paid at the counter, after all.
  await page.getByTestId("checkout-back").click();
  await toPay(page, { payWith: "at_shop" });
  const name = `Promo ${Date.now()}`;
  const phone = `07700 9${String(Date.now()).slice(-5)}`;
  await page.getByLabel("Name").fill(name);
  const checked = page.waitForRequest((asked) => (asked.postData() ?? "").includes("quote") && (asked.postData() ?? "").includes(phone));
  await page.getByLabel("Phone number").fill(phone);
  // The code is checked again once the phone number is given; the customer stays on the page while it is.
  await page.getByLabel("Phone number").blur();
  await checked;
  await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "pay");
  await expect(page.getByTestId("checkout-total")).toHaveText("£14.13");
  await expect(page.getByTestId("promo-dropped")).toHaveCount(0);
  await page.getByTestId("send-order").click();

  // The order's page: the code is on the bill, under the food.
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("bill-row").filter({ hasText: "Code LUNCH10" })).toContainText("−£1.57");
  await expect(page.getByTestId("bill-total")).toHaveText("£14.13");
  await picture(page, "3-order-page-bill");
  const first = (await owner<{ orders: Placed[] }>(request, shop.token, ORDERS)).orders.find((order) => order.customerName === name)!;
  expect(first.totalPence).toBe(1413);
  expect(first.promo).toEqual({ code: "LUNCH10", amountPence: -157 });

  // The same customer again. The code is taken on the bill, which does not know the phone yet; once the details
  // are given, the shop says the code is used up for them, and the bill is the full amount again.
  await billWith(page, shop, true);
  await typeCode(page, "LUNCH10");
  await expect(page.getByTestId("checkout-total")).toHaveText("£14.13");
  await toPay(page, { payWith: "at_shop", name: `${name} again`, phone });
  await page.getByLabel("Phone number").blur();
  // Said by the total and the button, before the order is sent, with the bill as it is now.
  const dropped = page.getByTestId("promo-dropped");
  await expect(dropped).toHaveText("You’ve used this code as many times as allowed.");
  await expect(dropped).toHaveAttribute("data-code", "promo_used_by_you");
  await expect(page.getByTestId("checkout-total")).toHaveText("£15.70");
  await picture(page, "4-code-used-by-you");
});

test("a code that takes the bill to £0 is a free order: nothing to pay, no card asked for, and the bill says so", async ({ page, request }) => {
  const shop = await makeCloudShop(request, "free");
  // £50.00 off, any number of times: more than the bill, which stops at £0.
  await withCodes(request, shop, [{ code: "OPENING", kind: "fixed", value: 5000, ways: ["collection"] }]);

  await billWith(page, shop, false);
  await typeCode(page, "opening");
  await expect(page.getByTestId("checkout-promo-amount")).toHaveText("−£11.80");
  await expect(page.getByTestId("checkout-total")).toHaveText("£0.00");
  // Not once per customer, and nothing to pay: no details asked for, they can be added on the order page after (DAN-165).
  await expect(page.getByTestId("checkout-next")).toContainText("Continue");
  await toPay(page);
  await expect(page.getByTestId("checkout-details")).toHaveCount(0);
  await expect(page.getByTestId("details-later")).toBeVisible();
  await expect(page.getByTestId("free-order")).toHaveText("Nothing to pay");
  await expect(page.getByTestId("checkout-step").getByRole("heading", { level: 2 })).toHaveText("Free order");
  await expect(page.getByTestId("pay-card")).toHaveCount(0);
  await expect(page.getByTestId("send-order")).toContainText("Place order");
  await picture(page, "5-free-order-nothing-to-pay");

  const head = await readHead(page);
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 10_000 });
  // Nothing waits for a payment, so the bill never says that the number does (DAN-211, text 78).
  const said = await head();
  expect(said.join()).not.toContain("Number given once paid");
  expect(said.at(-1)).toMatch(/Order #\d{4}$/);
  // Paid as it is, so nothing at the counter; the bill says how.
  await expect(page.getByTestId("pay-at-counter")).toHaveCount(0);
  await expect(page.getByTestId("bill-payment")).toContainText("Free order");
  await expect(page.getByTestId("bill-total")).toHaveText("£0.00");
  await picture(page, "6-free-order-bill");
  // What the last step promised: the name and phone can be added here, and the shop has them (DAN-211, text 44).
  const details = page.getByTestId("my-details");
  await expect(details).toContainText("Add your name and phone");
  await details.locator("#my-name, [autocomplete=name]").first().fill("Ann Lee");
  await details.locator("[autocomplete=tel]").fill("07700 900456");
  await page.getByTestId("my-details-save").click();
  await expect(page.getByTestId("my-details-saved")).toBeVisible();
  const { orders: named } = await owner<{ orders: { customerName: string }[] }>(request, shop.token, "{ orders { customerName } }");
  expect(named).toEqual([{ customerName: "Ann Lee" }]);
  const { orders } = await owner<{ orders: Placed[] }>(request, shop.token, ORDERS);
  expect(orders).toHaveLength(1);
  expect(orders[0]).toMatchObject({ totalPence: 0, promo: { code: "OPENING", amountPence: -1180 }, payment: { method: "at_shop", status: "paid", free: true } });
});
