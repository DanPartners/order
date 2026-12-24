import { expect, test, type Page } from "@playwright/test";
import { cloud } from "./cloud-shop";
import { spills } from "./spills";

/**
 * The page around every screen (DAN-217): it holds still while the shop loads,
 * its tab says which page it is, and an address with no shop has a way on.
 *
 * Runs against a local Dan cloud with its demo shops, like demo.spec.ts. Nothing is ordered.
 */
test.skip(!cloud, "Set DAN_E2E_CLOUD to a local Dan cloud that has made its demo shops.");

/** The cloud answers after a while, as it does over a phone's connection, so the page is painted while it waits. */
async function slowly(page: Page) {
  await page.route(`${new URL(cloud).origin}/graphql**`, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 700));
    await route.continue();
  });
}

/** Adds up how much of the page jumps, as browsers and search engines count it: up to 0.1 is good. */
async function countJumps(page: Page) {
  await page.addInitScript(() => {
    const seen = window as unknown as { jumped: number };
    seen.jumped = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) if (!entry.hadRecentInput) seen.jumped += entry.value;
    }).observe({ type: "layout-shift", buffered: true });
  });
  return () => page.evaluate(() => (window as unknown as { jumped: number }).jumped);
}

for (const [size, viewport] of Object.entries({ "a phone": { width: 390, height: 844 }, "a computer": { width: 1280, height: 900 } })) {
  for (const [shop, name] of [
    ["pearl-party", "Pearl Party"],
    ["the-oak-room", "The Oak Room"],
  ]) {
    test(`${name} on ${size}: the page holds still as the menu arrives`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const jumped = await countJumps(page);
      await slowly(page);
      await page.goto(`/${shop}`);
      const bar = page.getByTestId("site-bar");
      await expect(page.locator("[aria-busy=true]")).toBeVisible();
      const waiting = await bar.evaluate((element) => element.getBoundingClientRect().height);
      await expect(page.getByTestId("shop-hero")).toContainText(name);
      await expect(page.locator(".ss-collapse[data-open]:not([data-moving])").filter({ has: page.getByTestId("demo-ribbon") })).toBeVisible();
      // The bar is as tall with the shop's names in it as it was while they were on their way.
      expect(await bar.evaluate((element) => element.getBoundingClientRect().height)).toBe(waiting);
      expect(await jumped()).toBeLessThan(0.1);
      await expect(page.locator(".site-footer")).toHaveCount(1);
    });
  }
}

test("each page's tab says which page it is, in the reader's language", async ({ page }) => {
  await page.goto("/the-oak-room");
  await expect(page).toHaveTitle("The Oak Room · Order for collection");
  await page.goto("/the-oak-room/book");
  await expect(page).toHaveTitle("The Oak Room · Book a table");
  await page.getByRole("button", { name: "中文" }).click();
  await expect(page).toHaveTitle("The Oak Room · 訂座");
  await page.goto("/the-oak-room/no-such-page");
  await expect(page).toHaveTitle("The Oak Room · 餐牌上沒有這一頁");
});

test("an address with no shop says so, in the tab too, and has a way on", async ({ page }) => {
  await page.goto("/no-shop-at-all");
  const missing = page.getByTestId("shop-error");
  await expect(missing.getByRole("heading", { level: 1 })).toHaveText("No shop at this address");
  await expect(missing).toContainText("ask the shop for its ordering link");
  await expect(missing.getByRole("link", { name: "Go to dan.partners" })).toHaveAttribute("href", "https://dan.partners");
  await expect(page).toHaveTitle("No shop at this address");
  await page.getByRole("button", { name: "中文" }).click();
  await expect(page).toHaveTitle("這個地址沒有店舖");
});

test("a shop's address typed with a capital, a space or a dot at the end opens the shop, and its table's link keeps the table (DAN-278)", async ({ page }) => {
  for (const typed of ["/The-Oak-Room", "/the%20oak%20room", "/THE_OAK_ROOM", "/the-oak-room.", "/the-oak-room,"]) {
    await page.goto(typed);
    await expect(page.getByTestId("shop-hero"), typed).toContainText("The Oak Room");
    expect(new URL(page.url()).pathname, typed).toBe("/the-oak-room");
  }
  await page.goto("/The-Oak-Room/book?from=Leaflet");
  await expect(page).toHaveTitle("The Oak Room · Book a table");
  expect(page.url()).toMatch(/\/the-oak-room\/book\?from=Leaflet$/);
  // A table's link keeps its table.
  const table = await page.request.get("/The%20Oak%20Room/t/k7m2x9ab?a=b", { maxRedirects: 0 });
  expect(table.status()).toBe(307);
  expect(table.headers().location).toMatch(/\/the-oak-room\/t\/k7m2x9ab\?a=b$/);
  // Real files answer as themselves.
  expect((await page.request.get("/sw.js")).headers()["content-type"]).toContain("javascript");
});

test("whatever is still no address of a shop says so, with what to do (DAN-278)", async ({ page }) => {
  for (const wrong of ["/金龍", "/-golden", "/golden-dragon.co", "/theoakroom"]) {
    await page.goto(wrong);
    const missing = page.getByTestId("shop-error");
    await expect(missing, wrong).toContainText("No shop at this address");
    await expect(missing).toContainText("Check the address, or ask the shop for its ordering link.");
    await expect(missing.getByRole("link", { name: "Go to dan.partners" })).toBeVisible();
    await expect(page).toHaveTitle("No shop at this address");
  }
});

test("the ordering address alone tells a customer how to find the shop, in both languages (DAN-278)", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  expect((await page.goto("/"))!.status()).toBe(200);
  const which = page.getByTestId("shop-error");
  await expect(which).toContainText("Which shop?");
  await expect(which).toContainText("Add its name to the address, as in order.dan.partners/shopname, or scan the code at the shop.");
  await expect(which.getByRole("link", { name: "Go to dan.partners" })).toHaveAttribute("href", "https://dan.partners");
  await expect(page).toHaveTitle("Which shop?");
  expect(await spills(page)).toEqual([]);
  await page.getByRole("button", { name: "中文" }).click();
  await expect(which).toContainText("你想向哪間店舖點餐？");
  await expect(which).toContainText("請在網址後加上店舖名稱，例如 order.dan.partners/shopname，或掃描店內的二維碼。");
  await expect(which.getByRole("link", { name: "前往 dan.partners" })).toBeVisible();
  // Each line keeps to the text's own column, the mark after the address too.
  const past = await which.locator("p").first().evaluate((text) => {
    const words = document.createRange();
    words.selectNodeContents(text);
    return Math.max(...[...words.getClientRects()].map((line) => line.right)) - text.getBoundingClientRect().right;
  });
  expect(past).toBeLessThanOrEqual(0.5);
  await expect(page).toHaveTitle("你想向哪間店舖點餐？");
  expect(await spills(page)).toEqual([]);
});
