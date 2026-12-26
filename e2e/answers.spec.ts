import { devices, expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { toPay } from "./checkout";
import { cloud, cloudCommand, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";

/**
 * How the forms answer (DAN-303), on one shop of its own on Dan Pro that
 * delivers, has collection, tables, bookings and a promo code: one line round
 * the field in use, the customer taken to what is missing with the reason tied
 * to it, a button that turns while its answer is on the way and is not lost to
 * the keyboard, and nothing of a hover left behind by a finger.
 */
test.skip(!cloudShopOn, cloudShopSkip);
// A running cloud takes up to a minute and a half to put a shop on Dan Pro.
test.describe.configure({ timeout: 180_000 });
// A press that cannot be made is told of soon, and not when the whole test runs out.
test.use({ viewport: { width: 390, height: 844 }, actionTimeout: 10_000 });

let shop: CloudShop;
let code: string;
test.beforeAll(async ({ playwright }) => {
  test.setTimeout(240_000);
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "answers");
  const staff = <T,>(query: string, variables: Record<string, unknown> = {}) => owner<T>(request, shop.token, query, variables);
  await staff("mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", {
    s: { ...serving("table"), collection: true, delivery: true, deliveryFeePence: 250, deliveryMinimumPence: 0 },
  });
  await staff("mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { __typename } }", { p: { areas: [], tables: [{ id: "tanswers00000001", name: "1", areaId: null, seats: 4 }], withSeats: true } });
  code = (await staff<{ tableCodes: { code: string }[] }>("{ tableCodes { tableId code } }")).tableCodes[0].code;
  cloudCommand(["shop", "plan", shop.address, "pro"]);
  const rules = { online: true, hours: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, from: "12:00", to: "21:00" })), closed: [], minutes: 90, every: 15, daysAhead: 30, noticeMinutes: 60, largestParty: 8 };
  await expect(async () => {
    await staff("mutation($i: BookingSettingsInput!) { setBookingSettings(input: $i) { online } }", { i: rules });
    await staff("mutation($i: PromoCodeInput!) { savePromoCode(input: $i) { id } }", { i: { code: "LUNCH10", kind: "percent", value: 1000, ways: ["collection", "delivery", "eat_in"] } });
  }).toPass({ timeout: 90_000, intervals: [3_000] });
  await request.dispose();
});

/** Holds the requests that say `which` until they are let go, and counts them. */
async function hold(page: Page, which: string) {
  const held: Route[] = [];
  const line = { on: true, count: 0 };
  await page.route(`${cloud}/graphql**`, async (route) => {
    if (!(route.request().postData() ?? "").includes(which)) return route.fallback();
    line.count++;
    if (line.on) held.push(route);
    else await route.fallback();
  });
  return {
    get count() {
      return line.count;
    },
    letGo: async () => {
      line.on = false;
      for (const route of held.splice(0)) await route.fallback();
    },
  };
}

/** What a screen reader says of it beside its name: the words of everything it is described by. */
const described = (page: Page, selector: string) =>
  page.locator(selector).evaluate((node) => (node.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").filter(Boolean));

async function billOpen(page: Page) {
  await standInStripe(page);
  await page.goto(`/${shop.address}`);
  await page.getByRole("button", { name: /^Add: 1 / }).click();
  await page.getByTestId("basket-bar").click();
  await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "order");
}

/** A button that is waiting for its answer: turning, as wide as it was, still where the keyboard is, and deaf to a second press. */
async function turning(page: Page, testId: string, width: number) {
  const button = page.getByTestId(testId);
  await expect(button).toHaveAttribute("aria-busy", "true");
  await expect(button.locator(".ss-spinner")).toBeVisible();
  await expect(button).toBeFocused();
  expect(await button.evaluate((node) => (node as HTMLButtonElement).disabled)).toBe(false);
  expect(Math.abs((await button.boundingBox())!.width - width)).toBeLessThan(0.5);
  await button.click({ force: true });
  await page.keyboard.press("Enter");
}

test("the field in use has one line round it, in the fault's colour where it is wrong", async ({ page }) => {
  await page.goto(`/${shop.address}/book`);
  const name = page.getByTestId("book-name");
  const lines = () => name.evaluate((node) => {
    const { outlineStyle, outlineColor, boxShadow } = getComputedStyle(node);
    return { outlineStyle, outlineColor, boxShadow };
  });
  await name.click();
  await expect.poll(async () => (await lines()).boxShadow).toBe("none");
  expect((await lines()).outlineStyle).toBe("solid");
  await page.getByTestId("book-submit").click();
  await name.click();
  await expect.poll(async () => (await lines()).outlineColor).toBe("rgb(215, 55, 42)");
});

test("a booking sent with nothing filled in goes to the time, then to each field in turn, and says why", async ({ page }) => {
  await page.goto(`/${shop.address}/book`);
  await expect(page.getByTestId("book-time").first()).toBeVisible();
  await page.getByTestId("book-submit").click();
  const times = page.getByTestId("book-times");
  await expect(page.getByTestId("book-time").first()).toBeFocused();
  await expect(times).toBeInViewport();
  expect(await described(page, "fieldset:has([data-testid=book-times])")).toEqual(["Choose a time."]);

  await page.getByTestId("book-time").first().click();
  for (const [field, value] of [["book-name", "Ada Lovelace"], ["book-phone", "07700 900123"]] as const) {
    await page.getByTestId("book-submit").click();
    await expect(page.getByTestId(field)).toBeFocused();
    await expect(page.getByTestId(field)).toBeInViewport({ ratio: 1 });
    await page.keyboard.type(value);
    await expect(page.getByTestId(field)).not.toHaveAttribute("aria-invalid", "true");
  }
  await page.getByTestId("book-submit").click();
  await expect(page.getByTestId("book-email")).toBeFocused();
  // The reason and the hint are both said with the field.
  expect(await described(page, "#book-email")).toEqual(["Enter your email address, such as name@example.com.", "We send your booking here, with a link to see or cancel it."]);
});

test("a booking on its way turns its button, sends once, and keeps the keyboard's place", async ({ page }) => {
  await page.goto(`/${shop.address}/book`);
  await page.getByTestId("book-time").first().click();
  await page.getByTestId("book-name").fill("Ada Lovelace");
  await page.getByTestId("book-phone").fill("07700 900123");
  await page.getByTestId("book-email").fill("ada@e2e.example");
  const line = await hold(page, "mutation BookTable(");
  const button = page.getByTestId("book-submit");
  const { width } = (await button.boundingBox())!;
  await button.click();
  await turning(page, "book-submit", width);
  await expect(button).toHaveAccessibleName("Booking…");
  expect(line.count).toBe(1);
  await line.letGo();
  await page.getByTestId("booked-link").click();

  // And cancelling it.
  await page.getByTestId("booking-cancel").click();
  const cancelling = await hold(page, "mutation CancelMyBooking(");
  const yes = page.getByTestId("booking-cancel-yes");
  await expect(yes).toBeVisible();
  const cancel = (await yes.boundingBox())!;
  await yes.click();
  await turning(page, "booking-cancel-yes", cancel.width);
  expect(cancelling.count).toBe(1);
  await cancelling.letGo();
  await expect(page.getByTestId("booking-status")).toHaveAttribute("data-state", "cancelled");
});

test("the checkout goes to what is missing: the choice of collection or delivery, the allergens, and each field", async ({ page }) => {
  await billOpen(page);
  await page.getByTestId("checkout-next").click();
  await expect(page.getByTestId("way-collection")).toBeFocused();
  expect(await described(page, "[data-testid=checkout-way] fieldset")).toEqual(["Choose collection or delivery."]);
  await page.getByTestId("way-delivery").check();
  await expect(page.getByTestId("choose-way")).toHaveCount(0);
  await page.getByTestId("checkout-next").click();

  await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "check");
  await page.getByTestId("pay-card").click();
  await expect(page.getByTestId("allergen-confirm")).toBeFocused();
  await expect(page.getByTestId("allergen-confirm")).toHaveAttribute("aria-invalid", "true");
  expect(await described(page, "[data-testid=allergen-confirm]")).toEqual(["Tick the allergen check to go on."]);

  await toPay(page);
  await page.getByTestId("send-order").click();
  for (const [field, value] of [["address", "12 High Street"], ["postcode", "RG1 1AA"], ["name", "Mei"], ["phone", "07700 900123"]] as const) {
    await expect(page.locator(`#${field}`)).toBeFocused();
    await expect(page.locator(`#${field}`)).toBeInViewport({ ratio: 1 });
    await page.keyboard.type(value);
    if (field !== "phone") await page.getByTestId("send-order").click();
  }
  await expect(page.locator("[aria-invalid=true]")).toHaveCount(0);
  // The right keyboard for each: capitals for a postcode, a telephone's keys for a number.
  await expect(page.locator("#postcode")).toHaveAttribute("autocapitalize", "characters");
  await expect(page.locator("#phone")).toHaveAttribute("type", "tel");
});

test("a promo code asked for with nothing typed says so, beside its field", async ({ page }) => {
  await billOpen(page);
  await page.getByTestId("promo-apply").click();
  await expect(page.getByTestId("promo-input")).toBeFocused();
  await expect(page.getByTestId("promo-error")).toHaveText("Enter your promo code.");
  expect(await described(page, "#promo-code")).toEqual(["Enter your promo code."]);
  await page.keyboard.type("l");
  await expect(page.getByTestId("promo-error")).toHaveCount(0);
});

test("at a table: a name is typed at once, saved once, and the keyboard is given back; a call to staff turns where it was pressed", async ({ page }) => {
  await standInStripe(page);
  await page.goto(`/${shop.address}/t/${code}`);
  await page.getByRole("button", { name: /^Add: 1 / }).click();
  await page.getByTestId("basket-bar").click();
  await page.getByTestId("table-guest-edit").click();
  await expect(page.getByTestId("table-guest-input")).toBeFocused();
  // Escape puts the name away, and not the bill with it.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("table-guest-input")).toHaveCount(0);
  await expect(page.getByTestId("table-guest-edit")).toBeFocused();
  await expect(page.getByTestId("bill")).toHaveAttribute("data-state", "open");

  await page.getByTestId("table-guest-edit").click();
  await page.keyboard.type("Mei");
  const naming = await hold(page, "mutation Name(");
  const save = page.getByTestId("table-guest-save");
  const { width } = (await save.boundingBox())!;
  await save.click();
  await turning(page, "table-guest-save", width);
  await naming.letGo();
  await expect(page.getByTestId("table-guest-name")).toHaveText("Mei");
  await expect(page.getByTestId("table-guest-edit")).toBeFocused();
  expect(naming.count).toBe(1);

  await page.getByTestId("bill-close").click();
  await page.getByTestId("call-staff-open").click();
  const calling = await hold(page, "mutation Call(");
  const water = page.locator('[data-testid="call-choice"][data-kind="water"]');
  await water.click();
  await expect(water).toHaveAttribute("aria-busy", "true");
  await expect(water.locator(".ss-spinner")).toBeVisible();
  await expect(page.locator('[data-testid="call-choice"][data-kind="napkins"]')).toBeDisabled();
  await calling.letGo();
  await expect(page.getByTestId("call-sheet")).toHaveCount(0);
  await expect(page.locator('[data-testid="call-staff-call"][data-kind="water"]')).toBeVisible();
});

test("a finger leaves no hover behind, and a dish and a choice answer while they are pressed", async ({ browser }) => {
  const phone = await browser.newContext({ ...devices["Pixel 7"], baseURL: "http://localhost:3001" });
  const page = await phone.newPage();
  await page.goto(`/${shop.address}`);
  // A rule for a pointer that is not inside the question whether there is one would stay after a tap.
  const loose = await page.evaluate(() => {
    const found: string[] = [];
    const walk = (rules: CSSRuleList, asked: boolean) => {
      for (const rule of rules) {
        const inside = asked || (rule instanceof CSSMediaRule && /hover:\s*hover/.test(rule.conditionText));
        if (rule instanceof CSSStyleRule && rule.selectorText.includes(":hover") && !inside) found.push(rule.selectorText);
        if ("cssRules" in rule) walk(rule.cssRules as CSSRuleList, inside);
      }
    };
    for (const sheet of document.styleSheets) walk(sheet.cssRules, false);
    return found;
  });
  expect(loose).toEqual([]);

  const ground = (selector: string) => page.locator(selector).first().evaluate((node) => getComputedStyle(node).backgroundColor);
  const session = await phone.newCDPSession(page);
  const pressed = async (selector: string) => {
    const before = await ground(selector);
    const box = (await page.locator(selector).first().boundingBox())!;
    await session.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x + 40, y: box.y + box.height / 2 });
    await session.send("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x + 40, y: box.y + box.height / 2, button: "left", clickCount: 1 });
    await page.waitForTimeout(150);
    const during = await ground(selector);
    // Let go elsewhere, so that nothing is chosen by it.
    await session.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
    await session.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 2, y: 2, button: "left", clickCount: 1 });
    expect(during, selector).not.toBe(before);
  };
  await pressed('[data-testid="dish-1"] article > button');
  await page.getByRole("button", { name: /^Add: 1 / }).tap();
  await page.getByTestId("basket-bar").tap();
  await expect(page.getByTestId("bill")).toHaveAttribute("data-state", "open");
  await page.waitForTimeout(500);
  await page.getByTestId("way-delivery").scrollIntoViewIfNeeded();
  await pressed('.choice:has([data-testid="way-delivery"])');
  await phone.close();
});

/** Whether what changes in here is seen to change: the old and the new are both in their place for a moment. Asked before the change. */
const watched = (part: Locator) =>
  part.evaluate((node) => {
    const seen = { rolled: false };
    (window as unknown as { change: typeof seen }).change = seen;
    new MutationObserver(() => (seen.rolled ||= Boolean(node.querySelector("[data-out]")))).observe(node, { childList: true, subtree: true });
  });
const rolled = (page: Page) => page.evaluate(() => (window as unknown as { change: { rolled: boolean } }).change.rolled);

test("how many, and what became of a call, change in their place, move nothing beside them, and are said once", async ({ page, request }) => {
  await page.goto(`/${shop.address}`);
  await page.getByRole("button", { name: /^Add: 1 / }).click();
  const row = page.getByTestId("stepper-1");
  await expect(row).toBeVisible();
  await page.waitForTimeout(800);
  await watched(row);
  const more = page.getByTestId("more-1");
  const { x } = (await more.boundingBox())!;
  await more.click();
  await expect.poll(() => rolled(page)).toBe(true);
  await expect(page.getByTestId("qty-1")).toHaveText("2");
  expect((await more.boundingBox())!.x).toBeCloseTo(x, 0);

  // And in the item's own sheet.
  await page.getByTestId("dish-1").locator('button[aria-haspopup="dialog"]').first().click();
  const sheet = page.getByTestId("dish-chooser");
  await page.waitForTimeout(600);
  await watched(sheet.getByTestId("chooser-qty"));
  const plus = sheet.getByRole("button", { name: "Add", exact: true });
  const before = (await plus.boundingBox())!;
  await plus.click();
  await expect.poll(() => rolled(page)).toBe(true);
  await expect(sheet.getByTestId("chooser-qty")).toHaveText("2");
  expect((await plus.boundingBox())!.x).toBeCloseTo(before.x, 0);
  // Read out plainly beside it, once: the rolling figures are kept from a screen reader.
  await expect(sheet.locator('[aria-live="polite"]').filter({ hasText: /^2$/ })).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);

  await page.goto(`/${shop.address}/t/${code}`);
  await page.getByTestId("call-staff-open").click();
  await page.locator('[data-testid="call-choice"][data-kind="cutlery"]').click();
  const said = page.locator('[data-testid="call-staff-call"][data-kind="cutlery"]');
  await expect(said).toBeVisible();
  await expect(page.getByTestId("call-sheet")).toHaveCount(0);
  await watched(said);
  await owner(request, shop.token, "mutation($t: String!) { seeTableCalls(tableId: $t) { __typename } }", { t: "tanswers00000001" });
  await expect(said).toHaveAttribute("data-seen", "true", { timeout: 15_000 });
  await expect.poll(() => rolled(page)).toBe(true);
});
