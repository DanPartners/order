import { expect, test, type Page } from "@playwright/test";
import { cloudShopOn, cloudShopSkip, itemId, makeCloudShop, owner, type CloudShop } from "./cloud-shop";

/**
 * Item options and add-ons, against a real Dan cloud, each test on a shop of
 * its own (e2e/cloud-shop.ts). The owner gives an item its options and the
 * shop its add-ons; the customer chooses how the item is taken, sees the bill
 * the shop works out (never one worked out here), ticks an add-on and unticks
 * another, and the order that reaches the shop is that bill to the penny.
 */
test.skip(!cloudShopOn, cloudShopSkip);

/** Presses "Continue" until the checkout is on this step (DAN-76): one section at a time, each the whole page. */
async function onTo(page: Page, step: string) {
  const shown = page.getByTestId("checkout-step");
  for (let pressed = 0; pressed < 8 && (await shown.getAttribute("data-step")) !== step; pressed++) await page.getByTestId("checkout-next").click();
  await expect(shown).toHaveAttribute("data-step", step);
}

const SET_ADDONS = "mutation($a: [AddonInput!]!) { updateAddons(addons: $a) { id } }";
const SET_OPTIONS = "mutation($id: ID!, $p: ItemPatch!) { updateItem(id: $id, patch: $p) { number } }";

/** A fresh shop's menu, with nothing kept from before. */
async function freshMenu(page: Page, shop: CloudShop) {
  await page.goto(`/${shop.address}`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByTestId("dish-1")).toBeVisible();
}

test("a customer chooses how an item is taken, ticks add-ons, and pays the bill the shop worked out", async ({ page, request }) => {
  const shop = await makeCloudShop(request, "options");
  const staff = (query: string, variables: Record<string, unknown>) => owner<Record<string, unknown>>(request, shop.token, query, variables);
  const rice = await itemId(request, shop, 81);
  await staff(SET_OPTIONS, {
    id: rice,
    p: {
      options: [
        { id: "size", nameEn: "Size", nameZh: "份量", kind: "one", choices: [{ id: "regular", nameEn: "Regular" }, { id: "large", nameEn: "Large", nameZh: "大", pricePence: 150 }] },
        { id: "extras", nameEn: "Extras", kind: "any", choices: [{ id: "cheese", nameEn: "Cheese", pricePence: 80, allergens: ["milk"] }] },
      ],
    },
  });
  await staff(SET_ADDONS, {
    a: [
      { id: "service", nameEn: "Service charge", nameZh: "服務費", scope: "bill", kind: "percent", value: 1000, required: true },
      { id: "bag", nameEn: "Carrier bag", scope: "bill", kind: "fixed", value: 10 },
      { id: "web", nameEn: "Web offer", scope: "bill", kind: "percent", value: -500, auto: true, channels: "online" },
      { id: "staff", nameEn: "Staff discount", scope: "bill", kind: "percent", value: -2000, channels: "local" },
      { id: "sauce", nameEn: "Extra sauce", scope: "item", kind: "fixed", value: 50 },
    ],
  });
  await freshMenu(page, shop);

  // The rice has a choice to make: its plus opens its sheet, which asks before it is added.
  await page.getByRole("button", { name: /Rice/ }).first().click();
  await page.getByTestId("choose-81").click();
  const chooser = page.getByTestId("dish-chooser");
  await expect(chooser).toBeVisible();
  await expect(chooser.getByTestId("group-size")).toContainText("Size");
  await expect(chooser.getByTestId("group-extras")).toContainText("Extras");
  await expect(chooser.getByTestId("choice-regular")).toBeChecked();
  await expect(chooser.getByTestId("chooser-add-price")).toHaveText("£3.90");
  await chooser.getByTestId("choice-large").check();
  await expect(chooser.getByTestId("choice-regular")).not.toBeChecked();
  // A choice says the allergens it brings before it is chosen.
  await expect(chooser.getByTestId("choice-allergens-cheese")).toHaveText("Allergens: Milk");
  await chooser.getByTestId("choice-cheese").check();
  await expect(chooser.getByTestId("chooser-add-price")).toHaveText("£6.20");
  await chooser.getByTestId("addon-sauce").check();
  await chooser.getByRole("button", { name: "Add", exact: true }).click();
  await expect(chooser.getByTestId("chooser-qty")).toHaveText("2");
  await chooser.getByTestId("chooser-add").click();
  await expect(chooser).toBeHidden();
  await expect(page.getByTestId("in-order-81")).toHaveText("2 in your order");

  // With an add-on for an item to tick, every item asks. The duck is taken as it comes.
  await page.getByRole("button", { name: /Appetisers/ }).first().click();
  await page.getByTestId("choose-1").click();
  await expect(chooser.getByTestId("addon-sauce")).not.toBeChecked();
  await chooser.getByTestId("chooser-add").click();
  // The bar gives no figure: with add-ons, the bill is the shop's to work out.
  await expect(page.getByTestId("basket-bar")).toContainText("3 items");
  await expect(page.getByTestId("basket-total")).toHaveCount(0);
  await page.getByTestId("basket-bar").click();

  // The checkout shows the shop's own figures.
  const line = page.getByTestId("checkout-line");
  await expect(line).toHaveCount(2);
  await expect(line.first().getByTestId("line-choices")).toHaveText("Large · Cheese");
  await expect(line.first().getByTestId("line-addon")).toHaveText("+ Extra sauce £1.00");
  // 2 x (3.90 + 1.50 + 0.80) + 2 x 0.50.
  await expect(line.first().getByTestId("line-total")).toHaveText("£13.40");
  await expect(line.nth(1).getByTestId("line-total")).toHaveText("£11.80");
  const addons = page.getByTestId("checkout-addons");
  // The staff-only discount is never offered here; the required charge is a line, not a choice.
  await expect(addons).not.toContainText("Staff discount");
  await expect(addons.getByTestId("bill-addon-service")).toHaveCount(0);
  await expect(addons.getByTestId("bill-addon-amount-service")).toHaveText("£2.52");
  await expect(addons.getByTestId("bill-addon-web")).toBeChecked();
  await expect(addons.getByTestId("bill-addon-amount-web")).toHaveText("-£1.26");
  await expect(addons.getByTestId("bill-addon-bag")).not.toBeChecked();
  await expect(page.getByTestId("checkout-total")).toHaveText("£26.46");
  await addons.getByTestId("bill-addon-bag").check();
  await expect(page.getByTestId("checkout-total")).toHaveText("£26.56");
  await addons.getByTestId("bill-addon-web").uncheck();
  await expect(page.getByTestId("checkout-total")).toHaveText("£27.82");
  // The cheese's milk is in the allergen check, which is the next page (DAN-76).
  await onTo(page, "check-allergens");
  await expect(page.getByTestId("allergen-check")).toContainText("Milk");

  const name = `Options ${Date.now()}`;
  await page.getByTestId("allergen-confirm").check();
  // How to pay comes before the details (DAN-165).
  await onTo(page, "method");
  await page.getByTestId("pay-at_shop").check();
  await onTo(page, "details");
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Phone number").fill(`07700 9${String(Date.now()).slice(-5)}`);
  // The bill is said again where the order is sent.
  await onTo(page, "pay");
  await expect(page.getByTestId("checkout-total")).toHaveText("£27.82");
  await expect(page.getByTestId("paying-by")).toHaveAttribute("data-pay", "at_shop");
  await page.getByTestId("send-order").click();
  // Sent from the bill: stamped, then the order's own page, with the bill printed on it (DAN-101).
  const status = page.getByTestId("order-status");
  await expect(status).toBeVisible({ timeout: 10_000 });
  const rows = page.getByTestId("bill-row");
  // Each choice and extra is a note under its line.
  for (const part of ["2 × Egg fried rice", "Large", "Cheese", "+ Extra sauce £1.00", "£13.40"]) await expect(rows.first()).toContainText(part);
  await expect(rows.filter({ hasText: "Service charge" })).toContainText("£2.52");
  await expect(rows.filter({ hasText: "Carrier bag" })).toContainText("£0.10");
  await expect(page.getByTestId("bill-total")).toHaveText("£27.82");

  // The order at the counter is that bill to the penny.
  const board = (await staff("{ orders { customerName totalPence addons { id amountPence } lines { number qty unitPricePence options { choiceId } addons { id amountPence } } } }", {})) as {
    orders: { customerName: string; totalPence: number; addons: unknown[]; lines: unknown[] }[];
  };
  const placed = board.orders.find((order) => order.customerName === name)!;
  expect(placed.totalPence).toBe(2782);
  expect(placed.addons).toEqual([
    { id: "service", amountPence: 252 },
    { id: "bag", amountPence: 10 },
  ]);
  expect(placed.lines).toEqual([
    { number: 81, qty: 2, unitPricePence: 620, options: [{ choiceId: "large" }, { choiceId: "cheese" }], addons: [{ id: "sauce", amountPence: 100 }] },
    { number: 1, qty: 1, unitPricePence: 1180, options: [], addons: [] },
  ]);
});

test("a shop with options but no add-ons: the basket and the bill are worked out here, as before", async ({ page, request }) => {
  const shop = await makeCloudShop(request, "plain");
  const rice = await itemId(request, shop, 81);
  await owner(request, shop.token, SET_OPTIONS, {
    id: rice,
    p: { options: [{ id: "size", nameEn: "Size", kind: "one", choices: [{ id: "regular", nameEn: "Regular" }, { id: "large", nameEn: "Large", pricePence: 150 }] }] },
  });
  await freshMenu(page, shop);
  // An item without options is still one tap, with its stepper.
  await page.getByRole("button", { name: /^Add: 1 / }).click();
  await page.getByRole("button", { name: /Rice/ }).first().click();
  await page.getByTestId("choose-81").click();
  const chooser = page.getByTestId("dish-chooser");
  await chooser.getByTestId("choice-large").check();
  await chooser.getByTestId("chooser-add").click();
  // The same rice the regular way is another line.
  await page.getByTestId("choose-81").click();
  await chooser.getByTestId("chooser-add").click();
  await expect(page.getByTestId("in-order-81")).toHaveText("2 in your order");
  await page.getByTestId("basket-bar").click();
  await expect(page.getByTestId("checkout-line")).toHaveCount(3);
  await expect(page.getByTestId("line-choices")).toHaveText(["Large", "Regular"]);
  // 11.80 + 5.40 + 3.90. The total is said once, at the bill's foot (DAN-114).
  await expect(page.getByTestId("checkout-total")).toHaveText("£21.10");
  // On a phone the peeking head stays in the page while the bill is up, out of sight and out of the reading order.
  await expect(page.locator('[data-testid="basket-total"]:not([aria-hidden="true"] *)')).toHaveCount(0);
  await expect(page.getByTestId("checkout-addons")).toHaveCount(0);
});
