import { expect, test, type Page } from "@playwright/test";
import { toCheck, toPay } from "./checkout";
import { cloudShopOn, cloudShopSkip, makeCloudShop, owner, type CloudShop } from "./cloud-shop";

/**
 * The total at the foot of the bill is whole at every height of the page
 * (DAN-211, text 34). Its size changes at 688 px, which a phone crosses when it
 * is turned and when its browser's bars slide away, and a rolling figure kept
 * the width it had before: £11.80 read "£11.8". One shop of its own, with
 * dishes whose sums gain and lose a digit. Nothing is ordered.
 */
test.skip(!cloudShopOn, cloudShopSkip);

const BARS = { width: 390, height: 664 };
const NO_BARS = { width: 390, height: 745 };
const TURNED = { width: 844, height: 390 };

let shop: CloudShop;
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "total");
  const { catalog } = await owner<{ catalog: { items: { number: number; categoryId: string }[] } }>(request, shop.token, "{ catalog { items { number categoryId } } }");
  const { categoryId } = catalog.items.find((item) => item.number === 81)!;
  for (const [number, nameEn, pricePence] of [
    [90, "Nine ninety", 990],
    [91, "Ten pence", 10],
    [92, "Ninety", 9000],
    [93, "On the house", 0],
  ] as const) {
    await owner(request, shop.token, "mutation($i: NewItem!) { createItem(input: $i) { id } }", { i: { number, nameEn, nameZh: "", pricePence, allergens: ["gluten"], categoryId } });
  }
  await request.dispose();
});

async function freshMenu(page: Page, size: { width: number; height: number }) {
  await page.setViewportSize(size);
  await page.goto(`/${shop.address}`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByTestId("dish-1")).toBeVisible();
}

/** The figure at the foot reads this, and once it has come to rest its box is as wide as its digits: none cut off, and no hole. */
async function whole(page: Page, figure: string) {
  const total = page.getByTestId("checkout-total");
  await expect(total).toHaveText(figure);
  await expect(total.locator("[data-out]")).toHaveCount(0);
  await expect
    .poll(() =>
      total.evaluate((element) => {
        const box = element.querySelector<HTMLElement>(".ss-roll__mid")!;
        const digits = document.createRange();
        digits.selectNodeContents(box.querySelector("[data-live]")!);
        return Math.abs(box.getBoundingClientRect().width - digits.getBoundingClientRect().width);
      }),
    )
    .toBeLessThan(1);
}

const add = (page: Page, number: number) => page.getByRole("button", { name: new RegExp(`^Add: ${number} `) }).first().click();

for (const motion of ["no-preference", "reduce"] as const) {
  test(`the browser's bars slide away between a dish and the bill: the total is whole on all three steps (motion: ${motion})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: motion });
    await freshMenu(page, BARS);
    await add(page, 1);
    await expect(page.getByTestId("basket-total")).toHaveText("£11.80");
    await page.setViewportSize(NO_BARS);
    await page.getByTestId("basket-bar").click();
    await whole(page, "£11.80");
    await toCheck(page);
    await whole(page, "£11.80");
    await toPay(page, { payWith: "at_shop" });
    await whole(page, "£11.80");
    // And turned on its side and back, with the bill up.
    for (const size of [TURNED, NO_BARS, BARS]) {
      await page.setViewportSize(size);
      await whole(page, "£11.80");
    }
  });
}

test("a sum that gains or loses a digit, or comes to nothing, is whole at both sizes, with large text too", async ({ page }) => {
  await freshMenu(page, BARS);
  await add(page, 93);
  await page.getByTestId("basket-bar").click();
  const both = async (figure: string) => {
    for (const size of [NO_BARS, BARS]) {
      await page.setViewportSize(size);
      await whole(page, figure);
    }
  };
  const down = async () => {
    await page.getByTestId("bill-close").click();
    await expect(page.getByTestId("bill")).toHaveAttribute("data-bill-state", "peek");
  };
  const up = () => page.getByTestId("basket-bar").click();
  await both("£0.00");
  await down();
  await add(page, 90);
  await up();
  await both("£9.90");
  await down();
  await add(page, 91);
  await up();
  await both("£10.00");
  await down();
  await page.getByTestId("less-91").click();
  await up();
  await both("£9.90");
  await down();
  await add(page, 92);
  await up();
  await both("£99.90");
  await down();
  await add(page, 91);
  await up();
  await both("£100.00");
  // The browser's text at twice its size, set while the bill is up.
  await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
  await both("£100.00");
});

test("beside the menu on a wide screen, the total is whole when the window's height changes", async ({ page }) => {
  await freshMenu(page, { width: 1280, height: 640 });
  await add(page, 1);
  await whole(page, "£11.80");
  for (const height of [900, 640]) {
    await page.setViewportSize({ width: 1280, height });
    await whole(page, "£11.80");
  }
});
