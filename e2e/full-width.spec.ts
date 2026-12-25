import { expect, test } from "@playwright/test";
import { toPay } from "./checkout";
import { cardAsked, cardPaid, cloud, cloudCommand, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, standInStripe } from "./cloud-shop";

/**
 * A code and a postcode in full-width letters, as a Chinese keyboard can type them, are read as ordinary ones (DAN-211,
 * text 27). On a shop of its own that delivers, and that Dan moves to Dan Pro for its promo code.
 */
test.skip(!cloudShopOn, cloudShopSkip);
// A running cloud takes up to a minute to put a shop on Dan Pro.
test.describe.configure({ timeout: 180_000 });

test("a promo code typed in full-width letters takes its money off, and a postcode typed so places the order", async ({ page, request }) => {
  const shop = await makeCloudShop(request, "width");
  const base = serving("collection");
  await owner(request, shop.token, "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", {
    s: {
      ...base, collection: false, delivery: true, deliveryFeePence: 250, deliveryMinimumPence: 0,
      // A delivery is never paid at the door (DAN-118): by card.
      payments: { ...base.payments, delivery: { inPerson: false, card: true, bankTransfer: false } },
    },
  });
  cloudCommand(["shop", "plan", shop.address, "pro"]);
  // Refused (`feature_locked`) until the running cloud has taken up the new plan, so it is tried again.
  await expect(async () => {
    const answer = await request.post(`${cloud}/graphql`, {
      headers: { authorization: `Bearer ${shop.token}` },
      data: { query: "mutation($i: PromoCodeInput!) { savePromoCode(input: $i) { id } }", variables: { i: { code: "LEAF10", kind: "percent", value: 1000, ways: ["delivery"] } } },
    });
    expect(((await answer.json()) as { errors?: unknown[] }).errors).toBeUndefined();
  }).toPass({ timeout: 90_000, intervals: [3_000] });

  await standInStripe(page);
  // An address of its own: the cloud takes only so many orders from one.
  const caller = `10.71.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  await page.route(`${cloud}/graphql**`, (route) => route.continue({ headers: { ...route.request().headers(), origin: new URL(page.url()).origin, "do-connecting-ip": caller } }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/${shop.address}`);
  await page.getByRole("button", { name: /^Add: 1 / }).click();
  await page.getByTestId("basket-bar").click();
  // The duck (£11.80) and the delivery (£2.50).
  await expect(page.getByTestId("checkout-total")).toHaveText("£14.30");
  await page.getByTestId("promo-input").fill("ＬＥＡＦ１０");
  await page.getByTestId("promo-apply").click();
  await expect(page.getByTestId("promo-applied")).toHaveText("LEAF10");
  await expect(page.getByTestId("checkout-total")).toHaveText("£13.12");

  const name = `Width ${Date.now()}`;
  await toPay(page, { name, phone: `07700 9${String(Date.now()).slice(-5)}` });
  await page.locator("#address").fill("27 Long Road");
  // With the full-width space of the same keyboard.
  await page.locator("#postcode").fill("ＲＧ１\u3000８ＥＡ");
  await page.getByTestId("send-order").click();
  // The shop has the order once Stripe says it is paid.
  await cardAsked(page);
  await cardPaid(request, shop);
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 20_000 });

  const { orders } = await owner<{ orders: { customerName: string; address: string; totalPence: number; promo: { code: string } | null }[] }>(
    request, shop.token, "{ orders { customerName address totalPence promo { code } } }",
  );
  expect(orders.filter((order) => order.customerName === name)).toEqual([{ customerName: name, address: "27 Long Road, RG1 8EA", totalPence: 1312, promo: { code: "LEAF10" } }]);
});
