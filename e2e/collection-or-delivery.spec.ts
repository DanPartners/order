import { expect, test, type Page } from "@playwright/test";
import { toCheck, toPay } from "./checkout";
import { cardAsked, cardPaid, cloud, cloudCommand, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, standInStripe, stripeThere, type CloudShop } from "./cloud-shop";

/**
 * Collection or delivery (DAN-211, text 28), against a real Dan cloud with
 * Stripe stood in for. A shop that offers both asks, and ticks neither; the
 * later steps say which it is, with the way back to change it; and nothing the
 * customer chose or typed is lost while the page stays open: not when the
 * tablet is turned, when the time to pay runs out, or when a table goes back
 * to its bill. A page loaded again keeps the way alone.
 */
test.skip(!cloudShopOn, cloudShopSkip);
// A running cloud takes up to a minute to put a shop on Dan Pro.
test.describe.configure({ timeout: 240_000 });

const SMALL = { width: 320, height: 568 };
const PHONE = { width: 390, height: 844 };
const UPRIGHT = { width: 834, height: 1194 };
const ACROSS = { width: 1194, height: 834 };

const ASKED = { en: "Choose collection or delivery.", zh: "請選擇自取或外送。" };
const DELIVERY = { en: "Delivery to your door", zh: "送到府上" };
const COLLECTION = { en: "Collection from the shop", zh: "到店自取" };
const STOPPED = { en: "This shop is not delivering right now.", zh: "這間店舖現在不提供外送。" };

const SAVE = "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }";
const both = { ...serving("collection"), delivery: true, deliveryFeePence: 250, deliveryMinimumPence: 0 };
const deliveryAlone = { ...both, collection: false };
const collectionAlone = { ...both, delivery: false };
const five = [1, 2, 81, 90, 91];

let shop: CloudShop;
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "ways");
  await owner(request, shop.token, SAVE, { s: both });
  const { catalog } = await owner<{ catalog: { items: { number: number; categoryId: string }[] } }>(request, shop.token, "{ catalog { items { number categoryId } } }");
  const { categoryId } = catalog.items.find((item) => item.number === 81)!;
  for (const [number, nameEn, nameZh] of [
    [90, "Singapore noodles", "星洲炒米"],
    [91, "Beef in black bean sauce", "豉椒牛肉"],
  ] as const) {
    await owner(request, shop.token, "mutation($i: NewItem!) { createItem(input: $i) { id } }", { i: { number, nameEn, nameZh, pricePence: 780, allergens: ["soya"], categoryId } });
  }
  await request.dispose();
});

/** The customer's network, from an address of its own: the cloud takes 5 orders from one in 10 minutes. `lapsed`: the shop says the time to pay for the order ran out. `changesAt`: when what it serves changes next. `unread`: the shop cannot be read. */
async function network(page: Page) {
  const here: { lapsed: boolean; changesAt: string | null; unread: boolean } = { lapsed: false, changesAt: null, unread: false };
  const caller = `10.114.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  await standInStripe(page);
  await page.route(`${cloud}/graphql**`, async (route) => {
    const headers = { ...route.request().headers(), "do-connecting-ip": caller };
    if (here.unread && (route.request().postData() ?? "").includes("changesAt")) return route.abort("connectionreset");
    if (here.changesAt && (route.request().postData() ?? "").includes("changesAt")) {
      const answer = await route.fetch({ headers });
      return route.fulfill({ response: answer, body: (await answer.text()).replace('"changesAt":null', `"changesAt":"${here.changesAt}"`) });
    }
    if (!here.lapsed || !(route.request().postData() ?? "").includes("query Order(")) return route.continue({ headers });
    const answer = await route.fetch({ headers });
    await route.fulfill({ response: answer, body: (await answer.text()).replace('"awaiting_payment"', '"expired"') });
  });
  return here;
}

/** These dishes on the bill, and the bill up. */
async function billWith(page: Page, dishes: number[], size = PHONE, path = `/${shop.address}`) {
  await page.setViewportSize(size);
  await page.goto(path);
  for (const number of dishes) await page.getByRole("button", { name: new RegExp(`^Add: ${number} `) }).first().click();
  // Beside the menu it is always up.
  if (size !== ACROSS) await page.getByTestId("basket-bar").click();
  await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "order");
}

/** The page is come back to after the hour the menu changes: it reads the shop again by itself. The page was loaded with `changesAt` an hour ahead. */
async function readAgain(page: Page, here: { changesAt: string | null }) {
  here.changesAt = null;
  const read = page.waitForResponse((answer) => (answer.request().postData() ?? "").includes("changesAt"));
  await page.evaluate(() => {
    const now = Date.now.bind(Date);
    Date.now = () => now() + 2 * 3_600_000;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await read;
}
const inAnHour = () => new Date(Date.now() + 3_600_000).toISOString();

/** The tablet is turned: the bill is beside the menu, or over it. */
async function turn(page: Page, size: typeof ACROSS) {
  await page.setViewportSize(size);
  await expect(page.locator(".bill-sheet")).toHaveCount(size === ACROSS ? 0 : 1);
}

const step = (page: Page) => page.getByTestId("checkout-step");
const radio = (page: Page, way: "collection" | "delivery") => page.getByTestId(`way-${way}`);
const decline = async (page: Page, words: string | null) => {
  await stripeThere(page);
  await page.evaluate((said) => void ((window as unknown as { stubStripe: { decline: string | null } }).stubStripe.decline = said), words);
};

/** `phone`: the cloud takes 3 orders from one in 10 minutes. */
async function typeDelivery(page: Page, phone = "07700 900111") {
  await page.locator("#address").fill("27 Long Road");
  await page.locator("#postcode").fill("RG1 8EA");
  await page.locator("#name").fill("Dev Patel");
  await page.locator("#phone").fill(phone);
}
async function deliveryIsThere(page: Page) {
  await expect(page.locator("#address")).toHaveValue("27 Long Road");
  await expect(page.locator("#postcode")).toHaveValue("RG1 8EA");
  await expect(page.locator("#name")).toHaveValue("Dev Patel");
  await expect(page.locator("#phone")).toHaveValue("07700 900111");
}

const anyPhone = () => `07700 900${200 + Math.floor(Math.random() * 700)}`;

/** The whole of the choice is between the top of the bill's page and its foot. */
async function choiceInSight(page: Page) {
  await expect
    .poll(async () => {
      const foot = (await page.getByTestId("checkout-bar").boundingBox())!;
      const boxes = await Promise.all((["collection", "delivery"] as const).map(async (way) => (await page.locator("label", { has: radio(page, way) }).boundingBox())!));
      const [first, last] = boxes;
      return first.y > 60 && last.y + last.height <= foot.y;
    })
    .toBe(true);
}

for (const language of ["en", "zh"] as const) {
  test(`five dishes on a small phone: neither is ticked, going on asks and brings the choice into sight, and each step says which (${language})`, async ({ page }) => {
    await network(page);
    await billWith(page, five, SMALL);
    if (language === "zh") {
      await page.getByTestId("bill-close").click();
      await page.getByRole("button", { name: "中文" }).first().click();
      await page.getByTestId("basket-bar").click();
    }
    await expect(radio(page, "collection")).not.toBeChecked();
    await expect(radio(page, "delivery")).not.toBeChecked();
    await page.getByTestId("checkout-next").click();
    await expect(page.getByTestId("choose-way")).toHaveText(ASKED[language]);
    await expect(step(page)).toHaveAttribute("data-step", "order");
    await page.waitForTimeout(600);
    await page.screenshot({ path: test.info().outputPath("asked.png") });
    await choiceInSight(page);

    await radio(page, "delivery").check();
    await expect(page.getByTestId("choose-way")).toHaveCount(0);
    await toCheck(page);
    await expect(page.getByTestId("chosen-way")).toContainText(DELIVERY[language]);
    await page.waitForTimeout(400);
    await page.screenshot({ path: test.info().outputPath("check.png") });
    await toPay(page);
    await expect(page.getByTestId("chosen-way")).toContainText(DELIVERY[language]);
    const button = (await page.getByTestId("change-way").boundingBox())!;
    expect(button.height).toBeGreaterThanOrEqual(43.9);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await page.waitForTimeout(400);
    await page.screenshot({ path: test.info().outputPath("pay.png") });

    // Changed: the choice comes up, ready to be changed, and one Back from there puts the bill down.
    await page.getByTestId("change-way").click();
    await expect(step(page)).toHaveAttribute("data-step", "order");
    await expect(radio(page, "delivery")).toBeFocused();
    await choiceInSight(page);
    await radio(page, "collection").check();
    await toPay(page);
    await expect(page.getByTestId("chosen-way")).toContainText(COLLECTION[language]);
    await expect(page.getByTestId("delivery-address")).toHaveCount(0);
    await page.getByTestId("change-way").click();
    await expect(step(page)).toHaveAttribute("data-step", "order");
    await page.goBack();
    await expect(page.getByTestId("bill")).toHaveAttribute("data-bill-state", "peek");
  });
}

test("loaded again on each step, Delivery is still chosen and the address is asked for again; nothing typed is on the device, and another tab asks", async ({ page, context }) => {
  await network(page);
  await billWith(page, [81]);
  await radio(page, "delivery").check();
  await page.reload();
  await expect(radio(page, "delivery")).toBeChecked();

  await toCheck(page);
  await page.reload();
  await expect(step(page)).toHaveAttribute("data-step", "check");
  await expect(page.getByTestId("chosen-way")).toContainText(DELIVERY.en);

  await toPay(page);
  await typeDelivery(page);
  const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
  for (const typed of ["Long Road", "RG1", "Dev", "07700"]) expect(stored).not.toContain(typed);
  await page.reload();
  // What is confirmed is ticked again, as before.
  await expect(step(page)).toHaveAttribute("data-step", "check");
  await toPay(page);
  await expect(page.locator("#address")).toHaveValue("");
  await expect(page.locator("#name")).toHaveValue("");
  await expect(page.getByTestId("checkout-total")).toHaveText("£6.40");

  // A tab of its own, with the same basket: it has a choice of its own.
  const other = await context.newPage();
  await network(other);
  await other.setViewportSize(PHONE);
  await other.goto(`/${shop.address}/checkout`);
  await expect(radio(other, "collection")).not.toBeChecked();
  await expect(radio(other, "delivery")).not.toBeChecked();
  await radio(other, "collection").check();
  await page.reload();
  await expect(page.getByTestId("chosen-way")).toContainText(DELIVERY.en);
});

test("a tablet turned and turned back loses nothing, before the order is placed and after, and the next order starts afresh", async ({ page, request }) => {
  await network(page);
  await billWith(page, [81], UPRIGHT);
  await radio(page, "delivery").check();
  await toCheck(page);
  await page.getByTestId("add-note").click();
  await page.locator("#notes").fill("Blue door");
  await toPay(page);
  await typeDelivery(page);
  await expect(page.getByTestId("card-again")).toHaveCount(0);
  await page.getByLabel("Stand-in card number").fill("4242");

  for (const size of [ACROSS, UPRIGHT]) {
    await turn(page, size);
    await expect(step(page)).toHaveAttribute("data-step", "pay");
    await deliveryIsThere(page);
    // The card form is a new one, and the page says so until a card is typed again.
    await expect(page.getByTestId("card-again")).toContainText("Enter your card details again.");
    await page.getByTestId("card-again").scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await page.screenshot({ path: test.info().outputPath(`turned-${size.width}.png`) });
  }
  await page.getByLabel("Stand-in card number").fill("4242");
  await expect(page.getByTestId("card-again")).toHaveCount(0);
  await expect(page.getByTestId("checkout-total")).toHaveText("£6.40");

  // Placed, and the card refused: turned, it is the same order, still to be paid.
  await decline(page, "Your card was declined.");
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("pay-failed")).toHaveText("Your card was declined.");
  await turn(page, ACROSS);
  await expect(step(page)).toHaveAttribute("data-step", "pay");
  await deliveryIsThere(page);
  await expect(page.getByTestId("change-way")).toHaveCount(0);
  await decline(page, null);
  await expect(page.getByTestId("send-order")).toBeEnabled();
  await page.getByTestId("send-order").click();
  await cardAsked(page, 2);
  await cardPaid(request, shop);
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 20_000 });
  const { orders } = await owner<{ orders: { notes: string; fulfilment: string; customerName: string }[] }>(request, shop.token, "{ orders { notes fulfilment customerName } }");
  expect(orders).toEqual([{ notes: "Blue door", fulfilment: "delivery", customerName: "Dev Patel" }]);

  // Back on the menu by the page's own way, with the page never loaded again.
  await page.evaluate(() => void ((window as unknown as { same: boolean }).same = true));
  await page.goBack();
  await page.getByRole("button", { name: /^Add: 81 / }).click();
  await expect(radio(page, "delivery")).not.toBeChecked();
  await radio(page, "delivery").check();
  await toPay(page);
  await expect(page.locator("#address")).toHaveValue("");
  await expect(page.locator("#name")).toHaveValue("");
  expect(await page.evaluate(() => (window as unknown as { same?: boolean }).same)).toBe(true);
});

for (const language of ["en", "zh"] as const) {
  for (const from of ["check", "pay"] as const) {
    test(`a tablet on its side, turned upright on ${from === "check" ? "step 2" : "step 3"}: Change shows the choice, and one Back from there puts the bill down (${language})`, async ({ page }) => {
      await network(page);
      await billWith(page, [81], ACROSS);
      if (language === "zh") await page.getByRole("button", { name: "中文" }).first().click();
      await radio(page, "delivery").check();
      await (from === "check" ? toCheck(page) : toPay(page));
      await turn(page, UPRIGHT);
      await expect(step(page)).toHaveAttribute("data-step", from);
      await page.getByTestId("change-way").click();
      await expect(step(page)).toHaveAttribute("data-step", "order");
      await expect(page.getByTestId("bill")).toHaveAttribute("data-bill-state", "open");
      await expect(radio(page, "delivery")).toBeFocused();
      await choiceInSight(page);
      await page.waitForTimeout(600);
      await expect(page.getByTestId("bill")).toHaveAttribute("data-bill-state", "open");
      await page.screenshot({ path: test.info().outputPath("changed.png") });

      await page.goBack();
      await expect(page.getByTestId("bill")).toHaveAttribute("data-bill-state", "peek");
      expect(new URL(page.url()).pathname).toBe(`/${shop.address}`);
      // Up again, it goes on as before.
      await page.getByTestId("basket-bar").click();
      await toCheck(page);
      await expect(page.getByTestId("chosen-way")).toContainText(DELIVERY[language]);
    });
  }
}

test("a tablet on its side, turned upright on step 2: the page's own Back shows the first step, and closing the bill there is for good", async ({ page }) => {
  await network(page);
  await billWith(page, [81], ACROSS);
  await radio(page, "delivery").check();
  await toCheck(page);
  await turn(page, UPRIGHT);
  await page.getByTestId("checkout-back").click();
  await expect(step(page)).toHaveAttribute("data-step", "order");
  await expect(page.getByTestId("bill")).toHaveAttribute("data-bill-state", "open");
  await page.getByTestId("bill-close").click();
  await expect(page.getByTestId("bill")).toHaveAttribute("data-bill-state", "peek");
});

test("the time to pay for a delivery runs out: back on the bill, it is a delivery still, to the same address", async ({ page }) => {
  const here = await network(page);
  await page.routeWebSocket(/\/graphql\/ws/, (socket) => void socket.close({ code: 1006 }));
  await billWith(page, [81]);
  await radio(page, "delivery").check();
  await toPay(page);
  await typeDelivery(page);
  await decline(page, "Your card was declined.");
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("pay-failed")).toBeVisible();
  here.lapsed = true;
  await page.getByTestId("pay-lapsed").getByRole("button").click({ timeout: 30_000 });
  await expect(step(page)).toHaveAttribute("data-step", "order");
  await expect(radio(page, "delivery")).toBeChecked();
  await expect(page.getByTestId("checkout-total")).toHaveText("£6.40");
  await toPay(page);
  await deliveryIsThere(page);
});

test("the shop stops delivering: the page says why and asks again, loaded again or as the order is sent", async ({ page, request }) => {
  try {
    await network(page);
    await billWith(page, [81]);
    await radio(page, "delivery").check();
    await toPay(page);
    await typeDelivery(page);
    await owner(request, shop.token, SAVE, { s: { ...both, delivery: false } });
    await page.getByTestId("send-order").click();
    await expect(step(page)).toHaveAttribute("data-step", "order", { timeout: 15_000 });
    await expect(page.getByTestId("checkout-way")).toContainText(STOPPED.en);
    await expect(radio(page, "delivery")).toHaveCount(0);
    await expect(radio(page, "collection")).not.toBeChecked();
    await page.getByTestId("checkout-next").click();
    await expect(page.getByTestId("choose-way")).toHaveText(ASKED.en);
    await radio(page, "collection").check();
    await expect(page.getByTestId("checkout-way")).not.toContainText(STOPPED.en);
    await toCheck(page);
    await expect(page.getByTestId("chosen-way")).toContainText(COLLECTION.en);

    // Chosen, and stopped before the page is loaded again.
    await owner(request, shop.token, SAVE, { s: both });
    await page.reload();
    await page.getByTestId("change-way").click();
    await radio(page, "delivery").check();
    await owner(request, shop.token, SAVE, { s: { ...both, delivery: false } });
    await page.reload();
    await expect(page.getByTestId("way-stopped")).toHaveText(STOPPED.en);
    await expect(radio(page, "collection")).not.toBeChecked();
  } finally {
    await owner(request, shop.token, SAVE, { s: both });
  }
});

for (const language of ["en", "zh"] as const) {
  test(`refused as the shop has stopped delivering, then turned, then loaded again: the reason and the question stay until the customer chooses (${language})`, async ({ page, request }) => {
    const askedStill = async () => {
      await expect(step(page)).toHaveAttribute("data-step", "order", { timeout: 15_000 });
      await expect(page.getByTestId("checkout-way")).toContainText(STOPPED[language]);
      await expect(radio(page, "delivery")).toHaveCount(0);
      await expect(radio(page, "collection")).not.toBeChecked();
      await page.getByTestId("checkout-next").click();
      await expect(page.getByTestId("choose-way")).toHaveText(ASKED[language]);
      await expect(page.getByTestId("checkout-way")).toContainText(STOPPED[language]);
      await expect(step(page)).toHaveAttribute("data-step", "order");
    };
    try {
      await network(page);
      await billWith(page, [81], UPRIGHT);
      if (language === "zh") {
        await page.getByTestId("bill-close").click();
        await page.getByRole("button", { name: "中文" }).first().click();
        await page.getByTestId("basket-bar").click();
      }
      await radio(page, "delivery").check();
      await toPay(page);
      await typeDelivery(page, anyPhone());
      await owner(request, shop.token, SAVE, { s: collectionAlone });
      await page.getByTestId("send-order").click();
      await expect(page.getByTestId("checkout-way")).toContainText(STOPPED[language], { timeout: 15_000 });
      await turn(page, ACROSS);
      await askedStill();
      await turn(page, UPRIGHT);
      await askedStill();
      await page.waitForTimeout(600);
      await page.screenshot({ path: test.info().outputPath("stopped-turned.png") });
      await page.reload();
      await askedStill();
      await page.setViewportSize(SMALL);
      await page.getByTestId("checkout-next").click();
      await page.waitForTimeout(600);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
      await page.screenshot({ path: test.info().outputPath("stopped-reloaded.png") });
      // The last step asked for by the address is not shown either.
      await page.goto(`/${shop.address}/checkout#pay`);
      await askedStill();
      await radio(page, "collection").check();
      await expect(page.getByTestId("checkout-way")).not.toContainText(STOPPED[language]);
      await toPay(page);
      await expect(page.getByTestId("chosen-way")).toContainText(COLLECTION[language]);
    } finally {
      await owner(request, shop.token, SAVE, { s: both });
    }
  });
}

for (const [found, on] of [["read again", "check"], ["read again", "pay"], ["order sent", "pay"]] as const) {
  test(`a shop with delivery alone changes to collection alone, on ${on === "check" ? "step 2" : "step 3"}, found by the ${found === "read again" ? "shop read again" : "order sent"}: the page says so and asks`, async ({ page, request }) => {
    try {
      await owner(request, shop.token, SAVE, { s: deliveryAlone });
      const here = await network(page);
      here.changesAt = inAnHour();
      await billWith(page, five, PHONE);
      // One way, which is not asked.
      await expect(page.getByTestId("checkout-way")).toHaveCount(0);
      await (on === "check" ? toCheck(page) : toPay(page));
      await expect(page.getByTestId("chosen-way")).toHaveCount(0);
      if (on === "pay") await typeDelivery(page, anyPhone());
      const stored = await page.evaluate(() => JSON.stringify({ ...sessionStorage }));
      for (const typed of ["Long Road", "RG1", "Dev", "07700"]) expect(stored).not.toContain(typed);
      await owner(request, shop.token, SAVE, { s: collectionAlone });
      if (found === "read again") await readAgain(page, here);
      else await page.getByTestId("send-order").click();
      await expect(step(page)).toHaveAttribute("data-step", "order", { timeout: 15_000 });
      await expect(page.getByTestId("checkout-way")).toContainText(STOPPED.en);
      // In sight, though the order is a long one.
      await expect(page.getByTestId("way-stopped")).toBeInViewport({ ratio: 1 });
      await page.waitForTimeout(600);
      await page.screenshot({ path: test.info().outputPath("stopped.png") });
      here.changesAt = null;
      await page.reload();
      await expect(page.getByTestId("checkout-way")).toContainText(STOPPED.en);
      await expect(radio(page, "collection")).not.toBeChecked();
      await page.getByTestId("checkout-next").click();
      await expect(page.getByTestId("choose-way")).toHaveText(ASKED.en);
      await radio(page, "collection").check();
      await toPay(page);
      await expect(page.getByTestId("chosen-way")).toContainText(COLLECTION.en);
    } finally {
      await owner(request, shop.token, SAVE, { s: both });
    }
  });
}

test("a shop that has only ever offered collection asks nothing, read again and loaded again", async ({ page, request }) => {
  try {
    await owner(request, shop.token, SAVE, { s: collectionAlone });
    const here = await network(page);
    here.changesAt = inAnHour();
    await billWith(page, [81]);
    const nothingAsked = async () => {
      await expect(page.getByTestId("checkout-way")).toHaveCount(0);
      await expect(page.getByTestId("chosen-way")).toHaveCount(0);
    };
    await nothingAsked();
    await toPay(page);
    await readAgain(page, here);
    await expect(step(page)).toHaveAttribute("data-step", "pay");
    await nothingAsked();
    await page.reload();
    await nothingAsked();
    await toPay(page);
    await nothingAsked();
  } finally {
    await owner(request, shop.token, SAVE, { s: both });
  }
});

for (const [language, left] of [["en", "collection"], ["zh", "delivery"]] as const) {
  test(`not chosen yet, and the shop stops one of its two ways: each step says that it is now ${left}, turned too (${language})`, async ({ page, request }) => {
    const words = (left === "delivery" ? DELIVERY : COLLECTION)[language];
    try {
      const here = await network(page);
      here.changesAt = inAnHour();
      await billWith(page, [81], ACROSS);
      if (language === "zh") await page.getByRole("button", { name: "中文" }).first().click();
      await turn(page, UPRIGHT);
      await page.getByTestId("basket-bar").click();
      await expect(radio(page, left)).not.toBeChecked();
      await owner(request, shop.token, SAVE, { s: left === "delivery" ? deliveryAlone : collectionAlone });
      await readAgain(page, here);
      const said = async () => {
        await expect(page.getByTestId("chosen-way")).toContainText(words);
        // The one way there is: nothing to change it to.
        await expect(page.getByTestId("change-way")).toHaveCount(0);
      };
      await expect(radio(page, left)).toHaveCount(0);
      await said();
      await page.setViewportSize(SMALL);
      await page.getByTestId("chosen-way").scrollIntoViewIfNeeded();
      await page.waitForTimeout(400);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
      await page.screenshot({ path: test.info().outputPath("now.png") });
      await turn(page, ACROSS);
      await said();
      await toCheck(page);
      await said();
      await toPay(page);
      await said();
    } finally {
      await owner(request, shop.token, SAVE, { s: both });
    }
  });
}

test("the shop stops delivering as the order is sent, and cannot be read again: the page asks with nothing ticked, until the customer chooses", async ({ page, request }) => {
  try {
    const here = await network(page);
    await billWith(page, [81]);
    await radio(page, "delivery").check();
    await toPay(page);
    await typeDelivery(page, anyPhone());
    await owner(request, shop.token, SAVE, { s: collectionAlone });
    here.unread = true;
    await page.getByTestId("send-order").click();
    await expect(step(page)).toHaveAttribute("data-step", "order", { timeout: 15_000 });
    await expect(page.getByTestId("way-stopped")).toHaveText(STOPPED.en);
    // As far as the page knows the shop still offers both, and neither is taken as chosen.
    await expect(radio(page, "delivery")).not.toBeChecked();
    await expect(radio(page, "collection")).not.toBeChecked();
    await page.getByTestId("checkout-next").click();
    await expect(page.getByTestId("choose-way")).toHaveText(ASKED.en);
    await radio(page, "collection").check();
    await expect(page.getByTestId("way-stopped")).toHaveCount(0);
    await expect(page.getByTestId("choose-way")).toHaveCount(0);
    await toPay(page);
    await expect(page.getByTestId("chosen-way")).toContainText(COLLECTION.en);
  } finally {
    await owner(request, shop.token, SAVE, { s: both });
  }
});

test("a card refused while the tablet is being turned: the page still says why, and not over another order", async ({ page }) => {
  await network(page);
  await billWith(page, [81], UPRIGHT);
  await radio(page, "collection").check();
  await toPay(page);
  const stub = (does: "hold" | "release") =>
    page.evaluate((what) => {
      const { stubStripe } = window as unknown as { stubStripe: { hold: boolean; release: () => void } };
      if (what === "hold") stubStripe.hold = true;
      else stubStripe.release();
    }, does);
  await stripeThere(page);
  await stub("hold");
  await decline(page, "Your card has insufficient funds.");
  await page.getByTestId("send-order").click();
  await cardAsked(page);
  await turn(page, ACROSS);
  await stub("release");
  await expect(page.getByTestId("pay-failed")).toHaveText("Your card has insufficient funds.");
  // Turned once more, it is said still.
  await turn(page, UPRIGHT);
  await expect(page.getByTestId("pay-failed")).toHaveText("Your card has insufficient funds.");

  // Refused only once the bill was closed: the next order has nothing to do with it.
  await expect(page.getByTestId("send-order")).toBeEnabled();
  await page.getByTestId("send-order").click();
  await cardAsked(page, 2);
  await page.getByTestId("bill-close").click();
  await page.getByRole("button", { name: /^Add: 81 / }).click();
  await page.getByTestId("basket-bar").click();
  await toPay(page);
  await stub("release");
  await page.waitForTimeout(500);
  await expect(page.getByTestId("pay-failed")).toHaveCount(0);
});

test("a card refused at a table: back on its bill, the note, the code and the service charge the customer chose are as they were, and a code that has ended says so", async ({ page, request }) => {
  const own = await makeCloudShop(request, "tableways");
  await owner(request, own.token, SAVE, { s: serving("table") });
  await owner(request, own.token, "mutation($a: [AddonInput!]!) { updateAddons(addons: $a) { id } }", { a: [{ id: "service", nameEn: "Service charge", nameZh: "服務費", level: "bill", kind: "percent", value: 1250, auto: true }] });
  cloudCommand(["shop", "plan", own.address, "pro"]);
  const code = { code: "LUNCH10", kind: "percent", value: 1000, ways: ["eat_in"] };
  const SAVE_CODE = "mutation($i: PromoCodeInput!) { savePromoCode(input: $i) { id } }";
  let codeId = "";
  await expect(async () => {
    const answer = await request.post(`${cloud}/graphql`, { headers: { authorization: `Bearer ${own.token}` }, data: { query: SAVE_CODE, variables: { i: code } } });
    codeId = ((await answer.json()) as { data?: { savePromoCode: { id: string } } }).data!.savePromoCode.id;
  }).toPass({ timeout: 90_000, intervals: [3_000] });
  const table = `tways${Date.now()}`;
  await owner(request, own.token, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id } } }", { p: { areas: [], tables: [{ id: table, name: "Window 3", areaId: null }] } });
  const { tableCodes } = await owner<{ tableCodes: { tableId: string; code: string }[] }>(request, own.token, "{ tableCodes { tableId code } }");

  await network(page);
  await billWith(page, [81], PHONE, `/${own.address}/t/${tableCodes.find((entry) => entry.tableId === table)!.code}`);
  // Nothing about how to get it is asked, or said, at a table.
  await expect(page.getByTestId("checkout-way")).toHaveCount(0);
  // A charge the customer may refuse never starts ticked, whatever the shop saved (DAN-291).
  await expect(page.getByTestId("bill-addon-service")).not.toBeChecked();
  await expect(page.getByTestId("checkout-total")).toHaveText("£3.90");
  await page.getByTestId("bill-addon-service").check();
  await expect(page.getByTestId("checkout-total")).toHaveText("£4.39");
  await page.getByTestId("promo-input").fill("LUNCH10");
  await page.getByTestId("promo-input").press("Enter");
  await expect(page.getByTestId("checkout-total")).toHaveText("£3.95");
  await toCheck(page);
  await expect(page.getByTestId("chosen-way")).toHaveCount(0);
  await page.getByTestId("add-note").click();
  await page.locator("#notes").fill("No spring onion");
  await toPay(page);

  const refusedAndBack = async () => {
    await decline(page, "Your card was declined.");
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("pay-failed")).toHaveText("Your card was declined.");
    await page.getByTestId("pay-back-to-bill").click();
    await expect(step(page)).toHaveAttribute("data-step", "order", { timeout: 10_000 });
    await expect(page.getByTestId("bill-addon-service")).toBeChecked();
  };
  await refusedAndBack();
  await expect(page.getByTestId("promo-applied")).toHaveText("LUNCH10");
  await expect(page.getByTestId("checkout-total")).toHaveText("£3.95");
  await toCheck(page);
  await expect(page.locator("#notes")).toHaveValue("No spring onion");
  await toPay(page);

  // The shop stops the code while the card is being tried again.
  await decline(page, "Your card was declined.");
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("pay-failed")).toBeVisible();
  await owner(request, own.token, "mutation($id: String!) { setPromoCodePaused(id: $id, paused: true) { id } }", { id: codeId });
  await page.getByTestId("pay-back-to-bill").click();
  await expect(page.getByTestId("promo-dropped")).toHaveText("This code can no longer be used, so it was taken off. Check the new total.", { timeout: 15_000 });
  await expect(page.getByTestId("promo-input")).toBeVisible();
  await expect(page.getByTestId("promo-error")).toHaveCount(0);
  await expect(page.getByTestId("checkout-total")).toHaveText("£4.39");
  await toCheck(page);
  await expect(page.locator("#notes")).toHaveValue("No spring onion");
});
