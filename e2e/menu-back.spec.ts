import { expect, test, type Page } from "@playwright/test";
import { toPay } from "./checkout";
import { cloudShopOn, cloudShopSkip, makeCloudShop, owner, type CloudShop } from "./cloud-shop";

/**
 * Finding a dish, its price and the phone's Back (DAN-211, text 30), on one
 * shop of its own with dishes written as a takeaway writes them, choices that
 * take money off, and extras. Nothing is ordered.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.use({ viewport: { width: 390, height: 844 } });

let shop: CloudShop;
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "menuback");
  const staff = <T,>(query: string, variables: Record<string, unknown> = {}) => owner<T>(request, shop.token, query, variables);
  const { catalog } = await staff<{ catalog: { items: { number: number; categoryId: string }[] } }>("{ catalog { items { number categoryId } } }");
  const { categoryId } = catalog.items.find((item) => item.number === 81)!;
  const ids: Record<number, string> = {};
  const size = (...choices: [string, string, number][]) => [{ id: "size", nameEn: "Size", nameZh: "份量", kind: "one", choices: choices.map(([id, nameEn, pricePence]) => ({ id, nameEn, nameZh: "", pricePence })) }];
  for (const [number, nameEn, nameZh, pricePence, options] of [
    [101, "Sweet & sour chicken", "咕嚕雞", 710, size(["reg", "Regular", 0], ["child", "Child's portion", -250], ["large", "Large", 200])],
    [102, "Won ton soup", "雲吞湯", 420, size(["small", "Small", 100], ["large", "Large", 300])],
    [103, "King prawn curry", "咖喱大蝦", 650, []],
    [104, "Plain noodles", "淨麵", 390, []],
    [105, "Beef noodles", "牛肉麵", 590, []],
  ] as const) {
    const { createItem } = await staff<{ createItem: { id: string } }>("mutation($i: NewItem!) { createItem(input: $i) { id } }", { i: { number, nameEn, nameZh, pricePence, allergens: ["gluten"], categoryId } });
    ids[number] = createItem.id;
    if (options.length) await staff("mutation($id: ID!, $p: ItemPatch!) { updateItem(id: $id, patch: $p) { id } }", { id: createItem.id, p: { options } });
  }
  await staff("mutation($a: [AddonInput!]!) { updateAddons(addons: $a) { id } }", {
    a: [
      { id: "egg", nameEn: "Fried egg", nameZh: "煎蛋", scope: "item", level: "item", targets: [ids[104]], value: 120 },
      { id: "box", nameEn: "Box", nameZh: "餐盒", scope: "item", level: "item", targets: [ids[104]], value: 20, required: true },
      { id: "share", nameEn: "For two", nameZh: "二人份", scope: "item", level: "item", targets: [ids[104]], kind: "percent", value: 5000 },
    ],
  });
  await request.dispose();
});

async function freshMenu(page: Page) {
  // Another site first, so that leaving the shop is seen.
  await page.goto("about:blank");
  await page.goto(`/${shop.address}`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByTestId("dish-1")).toBeVisible();
}

const search = async (page: Page, words: string) => {
  if (!(await page.getByTestId("menu-search").count())) await page.getByTestId("menu-search-open").click();
  await page.getByTestId("menu-search").fill(words);
};
const chooser = (page: Page) => page.getByTestId("dish-chooser");
const inShop = (page: Page) => expect(page).toHaveURL(new RegExp(`/${shop.address}$`));

test("the search finds a dish however it is typed, and says what to do when it finds none", async ({ page }) => {
  await freshMenu(page);
  for (const [words, number] of [["sweet and sour", 101], ["wonton", 102], ["prawns", 103], ["curry prawn", 103], ["102", 102], ["蝦", 103]] as const) {
    await search(page, words);
    await expect(page.getByTestId(`dish-${number}`), words).toBeVisible();
    await expect(page.locator('main li[data-testid^="dish-"]'), words).toHaveCount(1);
  }
  await search(page, "lasagne");
  await expect(page.getByTestId("search-none")).toHaveText("Nothing on the menu matches “lasagne”. Try another word, or close the search to see the whole menu.");
});

for (const how of ["the keyboard's search key", "the button beside the box"]) {
  test(`${how} puts the keyboard away and brings the first dish found under the box`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await freshMenu(page);
    await search(page, "a");
    const first = page.locator('main li[data-testid^="dish-"]').first();
    const go = page.getByTestId("menu-search-go");
    await expect(go).toHaveAccessibleName("Search the menu");
    const size = (await go.boundingBox())!;
    expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(44);
    if (how.startsWith("the keyboard")) await page.getByTestId("menu-search").press("Enter");
    else await go.click();
    await expect(page.getByTestId("menu-search")).not.toBeFocused();
    // Measured at one moment, as the shop's bar may still be on its way out; at rest there is a little air between the two.
    await expect
      .poll(() => first.evaluate((dish) => Math.abs(dish.closest("ul")!.getBoundingClientRect().top - document.querySelector(".menu-tabs")!.getBoundingClientRect().bottom - 16)))
      .toBeLessThan(2);
    await expect(first).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

test("the menu's price is the least the dish can be had for, and the button's has the extras in it", async ({ page }) => {
  await freshMenu(page);
  await expect(page.getByTestId("price-101")).toHaveText("from £4.60");
  await expect(page.getByTestId("price-102")).toHaveText("from £5.20");
  await expect(page.getByTestId("price-103")).toHaveText("£6.50");
  await page.getByTestId("choose-101").click();
  await page.getByTestId("choice-child").check();
  await expect(page.getByTestId("chooser-add-price")).toHaveText("£4.60");
  await page.keyboard.press("Escape");
  await expect(chooser(page)).toHaveCount(0);
  await page.getByTestId("choose-104").click();
  // The box is included.
  await expect(page.getByTestId("chooser-add-price")).toHaveText("£4.10");
  await page.getByTestId("addon-egg").check();
  await expect(page.getByTestId("chooser-add-price")).toHaveText("£5.30");
  // What a percentage comes to is the shop's to work out.
  await page.getByTestId("addon-share").check();
  await expect(page.getByTestId("chooser-add-price")).toHaveCount(0);
  await page.getByTestId("addon-share").uncheck();
  await expect(page.getByTestId("chooser-add-price")).toHaveText("£5.30");
  await page.getByTestId("chooser-add").click();
  await page.getByTestId("basket-bar").click();
  await expect(page.getByTestId("line-total")).toHaveText("£5.30");
});

test("Back closes an open dish, then the open search, and then leaves the shop", async ({ page }) => {
  await freshMenu(page);
  await search(page, "noodles");
  await page.getByTestId("dish-105").getByRole("button", { name: "105 Beef noodles", exact: true }).click();
  await expect(chooser(page)).toBeVisible();
  await page.goBack();
  await expect(chooser(page)).toHaveCount(0);
  await expect(page.getByTestId("menu-search")).toHaveValue("noodles");
  await page.goBack();
  await expect(page.getByTestId("menu-search")).toHaveCount(0);
  await expect(page.getByTestId("dish-1")).toBeVisible();
  await inShop(page);
  await page.goBack();
  await expect(page).toHaveURL("about:blank");
});

test("what was closed by its own button takes no Back", async ({ page }) => {
  await freshMenu(page);
  await search(page, "noodles");
  // Escape is what Android's Back is to an open dish: one press closes the dish and nothing else.
  await page.getByTestId("choose-104").click();
  await expect(chooser(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(chooser(page)).toHaveCount(0);
  await expect(page.getByTestId("menu-search")).toHaveValue("noodles");
  await page.getByTestId("menu-search-close").click();
  await expect(page.getByTestId("menu-search")).toHaveCount(0);
  await page.waitForTimeout(300);
  await page.goBack();
  await expect(page).toHaveURL("about:blank");
});

for (const [reducedMotion, how] of [["no-preference", "with the slide"], ["reduce", "with reduced motion"]] as const) {
  test(`a dish tapped again as its sheet closes opens and stays open, and Back still closes one thing, ${how}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    await freshMenu(page);
    await page.getByTestId("choose-101").click();
    await expect(chooser(page)).toBeVisible();
    const entries = () => page.evaluate(() => history.length);
    const before = await entries();
    let lost = 0;
    // How often "Add" was pressed: the dishes the order must hold at the end.
    let added = 0;
    for (let go = 0; go < 30; go += 1) {
      const way = go % 2 ? '[aria-label="Close"]' : '[data-testid="chooser-add"]';
      if (way.includes("chooser-add")) added += 1;
      // Tapped from inside the page: it must come in the moment between the sheet closing and the menu hearing of it,
      // which the robot's own taps only sometimes meet. By the sheet's button and by its cross, turn and turn about.
      await page.evaluate(
        (way) =>
          new Promise<void>((done) => {
            const sheet = document.querySelector<HTMLDialogElement>('[data-testid="dish-chooser"]')!;
            new MutationObserver((_, watch) => {
              if (sheet.open) return;
              watch.disconnect();
              document.querySelector<HTMLElement>('[data-testid="choose-101"]')!.click();
              done();
            }).observe(sheet, { attributes: true, attributeFilter: ["open"] });
            sheet.querySelector<HTMLElement>(way)!.click();
          }),
        way,
      );
      // Long enough for the late word of the close, and the step back, to have done their worst.
      await page.waitForTimeout(150);
      if (!(await chooser(page).isVisible())) {
        lost += 1;
        await page.getByTestId("choose-101").click();
      }
      await expect(chooser(page)).toBeVisible();
    }
    expect(lost, "sheets lost, of 30").toBe(0);
    // The sheet left up is one a customer can use: the robot's own tap, which a sheet out of reach would not take.
    await page.getByTestId("chooser-add").click();
    added += 1;
    await expect(chooser(page)).toHaveCount(0);
    // One tap added one dish, as its row says.
    await expect(page.getByTestId("in-order-101")).toHaveText(`${added} in your order`);
    await page.getByTestId("choose-101").click();
    await expect(chooser(page)).toBeVisible();
    // No entry of the history is left behind by all that: one Back closes the sheet, and the next leaves the shop.
    expect(await entries()).toBe(before);
    await page.goBack();
    await expect(chooser(page)).toHaveCount(0);
    await inShop(page);
    await page.goBack();
    await expect(page).toHaveURL("about:blank");
  });
}

for (const step of ["pay", "check"] as const) {
  test(`a bill put down on the step to ${step} does not come up again on Back`, async ({ page }) => {
    await freshMenu(page);
    await page.getByTestId("add-103").click();
    await page.getByTestId("basket-bar").click();
    await toPay(page, { payWith: "at_shop" });
    if (step === "check") {
      await page.goBack();
      await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "check");
    }
    await page.getByTestId("bill-close").click();
    const bill = page.getByTestId("bill");
    await expect(bill).toHaveAttribute("data-bill-state", "peek");
    await inShop(page);
    await page.waitForTimeout(300);
    await page.goBack();
    await expect(page).toHaveURL("about:blank");
  });
}

// Beside the menu, on a wide screen, the bill and the search are both in use at once.
test("on a wide screen, the bill's own Back goes one step back with the search open, and the search stays", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await freshMenu(page);
  await page.getByTestId("add-103").click();
  await toPay(page, { payWith: "at_shop" });
  const step = page.getByTestId("checkout-step");
  await search(page, "noodles");
  for (const before of ["check", "order"]) {
    await page.getByTestId("checkout-back").click();
    await expect(step).toHaveAttribute("data-step", before);
    await expect(page.getByTestId("menu-search")).toHaveValue("noodles");
  }
  await page.goBack();
  await expect(page.getByTestId("menu-search")).toHaveCount(0);
  await expect(step).toHaveAttribute("data-step", "order");
});

test("what was open when the page was loaded again, or left, takes no Back", async ({ page }) => {
  await freshMenu(page);
  await search(page, "noodles");
  await page.getByTestId("choose-104").click();
  await expect(chooser(page)).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("dish-1")).toBeVisible();
  await expect(chooser(page)).toHaveCount(0);
  await page.waitForTimeout(500);
  await page.goBack();
  await expect(page).toHaveURL("about:blank");
  // Away to another page of the shop with the search open, and back.
  await freshMenu(page);
  await search(page, "noodles");
  await page.evaluate((to) => (window as unknown as { next: { router: { push: (to: string) => void } } }).next.router.push(to), `/${shop.address}/book`);
  await expect(page).toHaveURL(/\/book$/);
  await page.goBack();
  await expect(page.getByTestId("dish-1")).toBeVisible();
  await expect(page.getByTestId("menu-search")).toHaveCount(0);
  await page.waitForTimeout(500);
  await page.goBack();
  await expect(page).toHaveURL("about:blank");
});

test("on a phone on its side, the menu, the bars and the bill keep clear of the camera", async ({ page }) => {
  await page.setViewportSize({ width: 852, height: 393 });
  await freshMenu(page);
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setSafeAreaInsetsOverride" as never, { insets: { left: 59, right: 59, bottom: 21 } } as never);
  /** Every word, picture and button on the screen that starts or ends under the camera's side. */
  const under = () =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("button, a, img, input, h1, h2, h3, p, span")]
        .filter((each) => (each.matches("button, a, img, input") || !each.children.length) && !each.closest(".sr-only, [aria-hidden]") && !each.closest(".no-scrollbar") && each.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && (each.textContent!.trim() || each.matches("button, img, input")))
        .filter((each) => {
          const box = each.getBoundingClientRect();
          return box.width > 1 && box.bottom > 0 && box.top < innerHeight && (box.left < 58 || box.right > innerWidth - 58);
        })
        .map((each) => `${each.tagName} ${each.className} ${each.textContent!.trim().slice(0, 30)}`),
    );
  await expect.poll(under).toEqual([]);
  await page.getByTestId("add-103").click();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect.poll(under).toEqual([]);
  await page.getByTestId("basket-bar").click();
  await expect(page.getByTestId("bill")).toHaveAttribute("data-bill-state", "open");
  await expect.poll(() => page.getByTestId("bill").evaluate((bill) => [...bill.querySelectorAll<HTMLElement>("button, h3, p")].filter((each) => each.checkVisibility({ checkOpacity: true }) && each.getBoundingClientRect().width > 1).every((each) => each.getBoundingClientRect().left >= 58 && each.getBoundingClientRect().right <= innerWidth - 58))).toBe(true);
});
