import { expect, test, type Locator, type Page } from "@playwright/test";
import { cloudCommand, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";

/**
 * What opens over the page (DAN-303), on one shop of its own on Dan Pro with a
 * table and bookings: each opens from what was pressed and closes back to it,
 * has the keyboard while it is up and gives it back after, and nothing behind
 * it can be pressed.
 */
test.skip(!cloudShopOn, cloudShopSkip);
// A running cloud takes up to a minute and a half to put a shop on Dan Pro.
test.describe.configure({ timeout: 180_000 });
test.use({ viewport: { width: 390, height: 844 }, actionTimeout: 10_000 });

let shop: CloudShop;
let code: string;
test.beforeAll(async ({ playwright }) => {
  test.setTimeout(240_000);
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "sheets");
  const staff = <T,>(query: string, variables: Record<string, unknown> = {}) => owner<T>(request, shop.token, query, variables);
  await staff("mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", { s: { ...serving("table"), collection: true } });
  await staff("mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { __typename } }", { p: { areas: [], tables: [{ id: "tsheets000000001", name: "1", areaId: null, seats: 4 }], withSeats: true } });
  code = (await staff<{ tableCodes: { code: string }[] }>("{ tableCodes { tableId code } }")).tableCodes[0].code;
  cloudCommand(["shop", "plan", shop.address, "pro"]);
  const rules = { online: true, hours: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, from: "12:00", to: "21:00" })), closed: [], minutes: 90, every: 15, daysAhead: 30, noticeMinutes: 60, largestParty: 8 };
  await expect(async () => {
    await staff("mutation($i: BookingSettingsInput!) { setBookingSettings(input: $i) { online } }", { i: rules });
  }).toPass({ timeout: 90_000, intervals: [3_000] });
  await request.dispose();
});

const holdsKeyboard = (sheet: Locator) => sheet.evaluate((node) => node.contains(document.activeElement));

/** Tab, a good many times: the keyboard never gets to what is behind. */
async function keepsKeyboard(page: Page, sheet: Locator) {
  await expect.poll(() => holdsKeyboard(sheet)).toBe(true);
  for (let press = 0; press < 25; press++) {
    await page.keyboard.press("Tab");
    // Past the last control the browser's own bar has its turn, and the page's body is what is left: nothing behind is.
    expect(await sheet.evaluate((node) => node.contains(document.activeElement) || document.activeElement === document.body)).toBe(true);
  }
}

test("the bill on a phone has the page to itself, and gives it back to the bar it came up from", async ({ page }) => {
  await standInStripe(page);
  await page.goto(`/${shop.address}`);
  await page.getByRole("button", { name: /^Add: 1 / }).click();
  await page.getByTestId("basket-bar").click();
  const bill = page.getByTestId("bill");
  await expect(bill).toHaveAttribute("data-state", "open");
  await keepsKeyboard(page, bill);
  const behind = () => page.evaluate(() => [".site-bar", ".site-footer", "[data-testid='dish-1']"].map((part) => Boolean(document.querySelector(part)?.closest("[inert]"))));
  expect(await behind()).toEqual([true, true, true]);
  // The dim is still a way to close it.
  await page.mouse.click(195, 20);
  await expect(bill).toHaveAttribute("data-state", "peek");
  await expect(page.getByTestId("basket-bar")).toBeFocused();
  expect(await behind()).toEqual([false, false, false]);

  await page.keyboard.press("Enter");
  await expect(bill).toHaveAttribute("data-state", "open");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("basket-bar")).toBeFocused();
});

test("at a table: call staff's sheet has the page to itself, and the categories open from their button and close to it", async ({ page }) => {
  await page.goto(`/${shop.address}/t/${code}`);
  await page.getByTestId("call-staff-open").click();
  const sheet = page.getByTestId("call-sheet");
  await keepsKeyboard(page, sheet);
  expect(await page.evaluate(() => Boolean(document.querySelector(".site-bar")?.closest("[inert]")))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(page.getByTestId("call-staff-open")).toBeFocused();
  expect(await page.evaluate(() => Boolean(document.querySelector(".site-bar")?.closest("[inert]")))).toBe(false);

  const button = page.getByTestId("all-categories");
  await button.click();
  const list = page.getByTestId("category-list");
  await expect(list).toBeVisible();
  await page.keyboard.press("Tab");
  expect(await holdsKeyboard(list)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(button).toBeFocused();
  // It leaves, and takes no press as it does; then it is gone.
  expect(await page.evaluate(() => document.querySelector("[data-testid='category-list']")?.hasAttribute("inert") ?? true)).toBe(true);
  await expect(list).toHaveCount(0);
});

/** Where the item's sheet is and how large, in each frame from the press until it has come to rest or gone. */
async function frames(page: Page, press: () => Promise<void>) {
  await page.evaluate(() => {
    const seen: { x: number; y: number; width: number; height: number }[] = [];
    (window as unknown as { seen: typeof seen }).seen = seen;
    const from = performance.now();
    const look = () => {
      const box = document.querySelector("dialog[open]")?.getBoundingClientRect();
      if (box) seen.push({ x: box.x, y: box.y, width: box.width, height: box.height });
      if (performance.now() - from < 1500) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await press();
  await page.waitForTimeout(1600);
  return page.evaluate(() => (window as unknown as { seen: { x: number; y: number; width: number; height: number }[] }).seen);
}

test.describe("on a wide screen", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("an item's sheet opens out of its card, and closes back into it", async ({ page }) => {
    await page.goto(`/${shop.address}`);
    const cover = page.getByTestId("dish-1").locator('button[aria-haspopup="dialog"]').first();
    await expect(cover).toBeVisible();
    await page.waitForTimeout(800);
    const card = (await page.getByTestId("dish-1").locator("article").boundingBox())!;
    const opening = await frames(page, () => cover.click());
    const [first] = opening;
    const rest = opening.at(-1)!;
    expect(Math.abs(first.x - card.x)).toBeLessThan(60);
    expect(Math.abs(first.width - card.width)).toBeLessThan(60);
    expect(Math.abs(rest.x + rest.width / 2 - 640)).toBeLessThan(1);
    expect(rest.width).toBeGreaterThan(500);
    // Never past its own size on the way: nothing overshoots.
    expect(Math.max(...opening.map((box) => box.height))).toBeLessThanOrEqual(rest.height + 0.5);

    const closing = await frames(page, () => page.keyboard.press("Escape"));
    const last = closing.at(-1)!;
    expect(Math.abs(last.x - card.x)).toBeLessThan(60);
    expect(last.width).toBeLessThan(rest.width);
    await expect(page.getByTestId("dish-chooser")).toHaveCount(0);
    await expect(cover).toBeFocused();
  });

  test("an item answers a pointer that stays on it, and not one that passes over", async ({ page }) => {
    await page.goto(`/${shop.address}`);
    const item = page.getByTestId("dish-1");
    const cover = item.locator('button[aria-haspopup="dialog"]').first();
    await expect(cover).toBeVisible();
    await page.waitForTimeout(800);
    const box = (await item.boundingBox())!;
    // This shop has no pictures, so its items are rows. A card with a picture has the same answer in its shadow: one is lent to the row.
    await item.locator("article").evaluate((node) => node.classList.add("lift"));
    // Looked at frame by frame from now on: whether the row's tint and the card's shadow are to be seen, now and at any time so far.
    await item.evaluate((node) => {
      const state = { entered: false, row: false, card: false, ever: false };
      (window as unknown as { state: typeof state }).state = state;
      const seen = (colours: string) => (colours.match(/(rgba?|oklab|color)\([^)]*\)/g) ?? []).some((colour) => !/[,/] 0\)$/.test(colour));
      const look = () => {
        state.row = seen(getComputedStyle(node.querySelector("button")!).backgroundColor);
        state.card = seen(getComputedStyle(node.querySelector("article")!).boxShadow);
        state.ever ||= state.row || state.card;
        requestAnimationFrame(look);
      };
      look();
      node.addEventListener("pointerenter", () => (state.entered = true));
    });
    const state = () => page.evaluate(() => (window as unknown as { state: { entered: boolean; row: boolean; card: boolean; ever: boolean } }).state);
    // On it and off again at once.
    await page.mouse.move(box.x + 40, box.y + 30);
    await page.mouse.move(box.x + 40, box.y - 40);
    await page.waitForTimeout(400);
    expect(await state()).toEqual({ entered: true, row: false, card: false, ever: false });
    await page.mouse.move(box.x + 40, box.y + 30);
    await expect.poll(state).toMatchObject({ row: true, card: true });
    await page.mouse.move(box.x + 40, box.y - 40);
    await expect.poll(state).toMatchObject({ row: false, card: false });
  });

  test("with reduced motion it is simply there, and simply gone", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/${shop.address}`);
    const opening = await frames(page, () => page.getByTestId("dish-1").locator('button[aria-haspopup="dialog"]').first().click());
    expect(new Set(opening.map((box) => Math.round(box.width))).size).toBe(1);
    const closing = await frames(page, () => page.keyboard.press("Escape"));
    expect(new Set(closing.map((box) => Math.round(box.width))).size).toBeLessThanOrEqual(1);
    await expect(page.getByTestId("dish-chooser")).toHaveCount(0);
  });
});

test("cancelling a booking asks first, with the keyboard on the answer that keeps it, and gives it back", async ({ page }) => {
  await page.goto(`/${shop.address}/book`);
  await page.getByTestId("book-time").first().click();
  await page.getByTestId("book-name").fill("Mei");
  await page.getByTestId("book-phone").fill("07700900123");
  await page.getByTestId("book-email").fill("mei@e2e.example");
  await page.getByTestId("book-submit").click();
  await page.getByTestId("booked-link").click();
  await page.getByTestId("booking-cancel").click();
  await expect(page.getByTestId("booking-cancel-no")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("booking-cancel")).toBeFocused();
  await expect(page.getByTestId("booking-cancel-sure")).toHaveCount(0);
  await expect(page.getByTestId("booking-status")).toHaveAttribute("data-state", "booked");
});
