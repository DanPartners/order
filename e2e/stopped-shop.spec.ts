import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { toPay } from "./checkout";
import { cloud, cloudCommand, cloudShopOn, cloudShopSkip, makeCloudShop, owner, type CloudShop } from "./cloud-shop";
import { spills } from "./spills";

/**
 * A shop that Dan has stopped (DAN-211, text 64), on shops of the spec's own
 * in a local Dan cloud (e2e/cloud-shop.ts): a customer still reads their
 * order, and one who sends an order is told that nothing was charged. Dan's
 * own command stops the shop. No real payment.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.setTimeout(180_000);

const PHONE = "020 7946 0018";
const STOPPED = ["This shop has stopped taking orders on Dan. For this order or a refund, call the shop.", "這間店舖已停止在 Dan 接單。查詢這張訂單或退款，請致電店舖。"];

async function aShop(request: APIRequestContext, label: string) {
  const shop = await makeCloudShop(request, label);
  await owner(request, shop.token, "mutation($p: ShopPatch!) { updateShop(patch: $p) { __typename } }", { p: { phone: PHONE } });
  return shop;
}

/** A customer's own call to the shop. */
async function asked(request: APIRequestContext, shop: CloudShop, query: string, variables: Record<string, unknown>) {
  const answer = await request.post(`${cloud}/graphql?shop=${shop.address}`, { headers: { origin: "http://localhost:3001", "do-connecting-ip": "198.51.100.64" }, data: { query, variables } });
  return (await answer.json()) as { data?: Record<string, never>; errors?: { extensions?: { code?: string } }[] };
}

/** Dan's own command, by the shop's id as its list of shops gives it. */
function dan(command: "revoke" | "reopen", shop: CloudShop) {
  const id = cloudCommand(["shop", "list"]).split("\n").find((line) => line.includes(`  ${shop.address}  `))!.split("  ")[0];
  cloudCommand(["shop", command, id]);
}

const speak = (page: Page, language: "en" | "zh") => page.getByRole("button", { name: language === "en" ? "EN" : "中文", exact: true }).click();

/** At the smallest phone, in each language: nothing spills, and a picture where asked for (DAN_LOOK=<a folder>). */
async function look(page: Page, state: string) {
  for (const language of ["zh", "en"] as const) {
    await speak(page, language);
    await page.evaluate(() => document.fonts.ready);
    await expect.poll(() => spills(page), { message: `${state} in ${language}`, timeout: 6_000 }).toEqual([]);
    if (process.env.DAN_LOOK) await page.screenshot({ path: `${process.env.DAN_LOOK}/${state}-${language}.png`, fullPage: true });
  }
}

test("a customer still reads their order after Dan stops its shop, also on a page that stands open", async ({ page, request }) => {
  const shop = await aShop(request, "stopped");
  const placed = await asked(request, shop, "mutation($i: PlaceOrderInput!) { placeOrder(input: $i) { token } }", {
    i: { customerName: "Sam", phone: "07700 900123", notes: "", lines: [{ number: 81, qty: 1 }], payWith: "at_shop", allergensConfirmed: true, table: null },
  });
  const { token } = (placed.data as unknown as { placeOrder: { token: string } }).placeOrder;
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto(`/${shop.address}/order/${token}`);
  const order = page.getByTestId("order-status");
  await expect(order.getByTestId("order-message")).toHaveText("Sent. The shop starts it once you have paid.", { timeout: 15_000 });
  const toMenu = page.locator(`a[href="/${shop.address}"]`);
  await expect(toMenu).not.toHaveCount(0);

  dan("revoke", shop);
  // The running cloud hears of the command at the next call to the shop.
  await asked(request, shop, "query($t: String!) { order(token: $t) { status } }", { t: token });
  await expect(order.getByTestId("order-message")).toHaveText(STOPPED[0], { timeout: 20_000 });
  const nothingElse = async () => {
    await expect(order.getByTestId("call-shop")).toContainText(PHONE);
    await expect(toMenu).toHaveCount(0);
    await expect(page.getByTestId("ordering-for")).toHaveCount(0);
    await expect(order.getByTestId("pay-at-counter")).toHaveCount(0);
    await expect(order.getByTestId("order-late")).toHaveCount(0);
    await expect(order.getByTestId("order-stations")).toHaveCount(0);
  };
  await nothingElse();

  // Loaded again, the shop and its menu are not found, and the order still is.
  await page.reload();
  await expect(order.getByTestId("order-message")).toHaveText(STOPPED[0], { timeout: 15_000 });
  await expect(page.getByTestId("shop-error")).toHaveCount(0);
  await expect(page.getByTestId("site-bar")).toContainText(shop.name);
  await expect(order.getByTestId("bill")).toContainText("Egg fried rice");
  // With the allergens the shop kept with the order (DAN-308).
  await expect(order.getByTestId("bill-allergens")).toContainText("Allergens");
  await nothingElse();
  await look(page, "stopped-order");
  await speak(page, "zh");
  await expect(order.getByTestId("order-message")).toHaveText(STOPPED[1]);

  // The menu of a stopped shop stays gone.
  await page.goto(`/${shop.address}`);
  await expect(page.getByTestId("shop-error")).toContainText("這個地址沒有店舖", { timeout: 15_000 });

  // Restored: a page that stands open hears of it within the cloud's minute, and is the order's page again.
  await page.goto(`/${shop.address}/order/${token}`);
  await expect(order.getByTestId("order-message")).toHaveText(STOPPED[1], { timeout: 15_000 });
  dan("reopen", shop);
  await expect(order.getByTestId("order-message")).toHaveText("已送出。付款後，店舖便會開始製作。", { timeout: 90_000 });
  await expect(toMenu).not.toHaveCount(0);
  await expect(page.getByTestId("ordering-for")).toBeVisible();
});

test("an order sent to a shop Dan has just stopped is refused in words that say so", async ({ page, request }) => {
  const shop = await aShop(request, "stopsend");
  await page.goto(`/${shop.address}`);
  await page.getByRole("button", { name: /^Add: 81 / }).first().click();
  await toPay(page, { payWith: "at_shop", name: "Ellie", phone: "07700 900124" });
  dan("revoke", shop);
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("checkout-refused")).toContainText("This shop has stopped taking orders on Dan. Nothing was charged.", { timeout: 15_000 });
  await speak(page, "zh");
  await expect(page.getByTestId("checkout-refused")).toContainText("這間店舖已停止在 Dan 接單。沒有收費。");
  dan("reopen", shop);
  const { orders } = await owner<{ orders: { number: number }[] }>(request, shop.token, "{ orders { number } }");
  expect(orders).toEqual([]);
});
