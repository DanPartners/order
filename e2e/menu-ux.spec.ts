import { expect, test, type Page } from "@playwright/test";
import { cloud } from "./cloud-shop";

const menuUxOn = Boolean(cloud || process.env.DAN_E2E_DEMO);
const menuUxSkip = "Set DAN_E2E_CLOUD to a local Dan cloud, or DAN_E2E_DEMO=1 when the demo shops can be opened.";

/**
 * Mobile ordering UX on a demo shop: search on a collection menu, the shop
 * bar hiding on a scroll down, the peeking bill leaving the last cards
 * reachable, and a plain item's − qty + on its card where the demo has one.
 *
 * Runs against a local Dan cloud with its demo shops, like demo.spec.ts, or
 * against the demo shops when DAN_E2E_DEMO=1. These tests add to the basket
 * and do not send an order.
 */
test.describe("menu UX on a phone", () => {
  test.skip(!menuUxOn, menuUxSkip);

  async function openDemo(page: Page) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/demo");
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await expect(page.getByTestId("shop-hero")).toContainText("Takoyaki Party");
    // The demo strip opens its own space once the shop has loaded, and the page moves down with it.
    // A scroll measured before it has settled lands that much off, so these tests start after it.
    await expect(page.locator(".ss-collapse[data-open]:not([data-moving])").filter({ has: page.getByTestId("demo-ribbon") })).toBeVisible();
  }

  /** Each demo shop, its address, and the first of its dishes. */
  const DEMOS = [
    ["demo", "Takoyaki Party", ""],
    ["pearl-party", "Pearl Party", ""],
    ["mill-lane", "Mill Lane Café", "14 Mill Lane, Bristol"],
    ["the-oak-room", "The Oak Room", "8 Queen Square, Bristol"],
    ["elm-and-co", "Elm & Co", "22 Elm Street, Manchester"],
  ] as const;
  for (const [address, name, where] of DEMOS) {
    test(`the food at ${name} starts on a phone's first screen, under a short banner (DAN-219)`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`/${address}`);
      const hero = page.getByTestId("shop-hero");
      // The name, that it is open and where it is, and no sentence.
      await expect(hero.getByRole("heading", { level: 1 })).toHaveText(name);
      await expect(hero.getByTestId("open-now")).toHaveText("Open now");
      if (where) await expect(hero).toContainText(where);
      await expect(hero).not.toContainText("skip the queue");
      // Each opens its own space as the shop arrives: measured once the page has come to rest.
      const dish = page.locator("li[data-testid^=dish-]").first();
      await expect(dish).toBeVisible();
      await expect(page.locator(".ss-collapse[data-moving]")).toHaveCount(0);
      expect((await hero.boundingBox())!.height).toBeLessThan(150);
      const box = (await dish.boundingBox())!;
      // Enough of the first dish to see what it is: its photo, or its name and price.
      expect(844 - box.y).toBeGreaterThan(220);
    });
  }

  test("collection menus can be searched, and the shop bar hides on a scroll down", async ({ page }) => {
    await openDemo(page);
    await expect(page.getByTestId("menu-search-open")).toBeVisible();
    await page.getByTestId("menu-search-open").click();
    await page.getByTestId("menu-search").fill("Osaka");
    await expect(page.getByTestId("dish-1")).toBeVisible();
    await expect(page.getByTestId("dish-2")).toHaveCount(0);
    await page.getByTestId("menu-search-close").click();
    await expect(page.getByTestId("dish-2")).toBeVisible();

    const bar = page.getByTestId("site-bar");
    await expect(bar).not.toHaveAttribute("data-hidden");
    await page.evaluate(() => window.scrollTo(0, 480));
    await expect(bar).toHaveAttribute("data-hidden", "true");
    await expect.poll(async () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--site-bar").trim())).toBe("0px");
    await page.evaluate(() => window.scrollTo(0, 80));
    await expect(bar).not.toHaveAttribute("data-hidden");
  });

  test("the peeking bill leaves the last card's price and add control reachable", async ({ page }) => {
    await openDemo(page);
    await page.getByTestId("choose-1").click();
    await page.getByTestId("chooser-add").click();
    await expect(page.getByTestId("bill")).toHaveAttribute("data-bill-state", "peek");
    // The item's sheet has gone and the bill has come to rest before anything is measured.
    await expect(page.getByTestId("dish-chooser")).toHaveCount(0);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const last = page.locator("li[data-testid^=dish-]").last();
    await expect(last).toBeVisible();
    const price = last.locator("span.font-display").last();
    const add = last.getByRole("button", { name: /^(Add|Choose):/ });
    const bill = page.getByTestId("bill");
    await expect
      .poll(async () => {
        const billBox = await bill.boundingBox();
        const priceBox = await price.boundingBox();
        const addBox = await add.boundingBox();
        if (!billBox || !priceBox || !addBox) return false;
        return priceBox.y + priceBox.height <= billBox.y + 1 && addBox.y + addBox.height <= billBox.y + 1;
      })
      .toBe(true);
  });

  test("on a phone with a home bar, the page's last words clear the peeking bill", async ({ page }) => {
    // An iPhone's safe area at the bottom, stood in for by the browser (DAN-180).
    const session = await page.context().newCDPSession(page);
    await session.send("Emulation.setSafeAreaInsetsOverride" as never, { insets: { bottom: 34 } } as never);
    await openDemo(page);
    await page.getByTestId("choose-1").click();
    await page.getByTestId("chooser-add").click();
    await expect(page.getByTestId("bill")).toHaveAttribute("data-bill-state", "peek");
    await expect(page.getByTestId("dish-chooser")).toHaveCount(0);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const bill = document.querySelector("[data-testid=bill]")!.getBoundingClientRect();
          const shown = window.innerHeight - bill.top;
          const foot = Number.parseFloat(getComputedStyle(document.querySelector(".site-footer")!).paddingBottom);
          const list = Number.parseFloat(getComputedStyle(document.querySelector(".menu-list")!).paddingBottom);
          // The bill at rest shows more than its 4.85rem: the safe area is under it.
          return shown > 100 && foot >= shown && list >= shown;
        }),
      )
      .toBe(true);
  });

  test("after a search, the lit tab keeps its highlight under it", async ({ page }) => {
    // A first visit, as a customer makes it: the page is opened once and not loaded again.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/demo");
    await expect(page.getByTestId("category-tab-row")).toBeVisible();
    await page.locator("[data-tab]").last().click();
    await expect(page.locator("[data-tab]").last()).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("menu-search-open").click();
    await page.getByTestId("menu-search").fill("Snow");
    await expect(page.locator("[data-tab]")).toHaveCount(1);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const lit = document.querySelector<HTMLElement>("[data-tab][aria-pressed=true]");
          const pill = document.querySelector<HTMLElement>(".tab-pill");
          return Boolean(lit && pill && pill.style.transform === `translateX(${lit.offsetLeft}px)`);
        }),
      )
      .toBe(true);
  });

  test("a tap on an earlier category, with the shop bar hidden, leaves its title in view and its tab lit", async ({ page }) => {
    await openDemo(page);
    await page.mouse.wheel(0, 1600);
    await expect(page.getByTestId("site-bar")).toHaveAttribute("data-hidden", "true");
    const second = page.locator("[data-tab]").nth(1);
    const id = await second.getAttribute("data-tab");
    await second.click();
    await expect
      .poll(() =>
        page.evaluate((id) => {
          const title = document.getElementById(`category-${id}`)!.getBoundingClientRect();
          const tabs = document.querySelector("[data-testid=category-tabs]")!.getBoundingClientRect();
          return title.top >= tabs.bottom - 1 && title.top <= tabs.bottom + 40;
        }, id),
      )
      .toBe(true);
    // The quiet after a tap is over: the tab in view is still the one tapped.
    await page.waitForTimeout(1200);
    await expect(second).toHaveAttribute("aria-pressed", "true");
  });
});

test.describe("a plain item's quantity on its card", () => {
  test.skip(!menuUxOn, menuUxSkip);

  test("Mill Lane Café: a plain item shows − qty + on the card", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/mill-lane");
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await expect(page.getByTestId("shop-hero")).toBeVisible();
    const add = page.getByRole("button", { name: /^Add: / }).first();
    test.skip((await add.count()) === 0, "This demo has no plain item to add in one tap.");
    const name = (await add.getAttribute("aria-label")) ?? "";
    const number = name.match(/^Add: (\d+)/)?.[1];
    expect(number).toBeTruthy();
    await add.click();
    await expect(page.getByTestId(`stepper-${number}`)).toBeVisible();
    await expect(page.getByTestId(`qty-${number}`)).toHaveText("1");
    await page.getByTestId(`more-${number}`).click();
    await expect(page.getByTestId(`qty-${number}`)).toHaveText("2");
    await page.getByTestId(`less-${number}`).click();
    await expect(page.getByTestId(`qty-${number}`)).toHaveText("1");
    await page.getByTestId(`less-${number}`).click();
    await expect(page.getByTestId(`stepper-${number}`)).toHaveCount(0);
  });
});

test.describe("the foot of a card on a phone", () => {
  test.skip(!menuUxOn, menuUxSkip);

  type Box = { x: number; y: number; width: number; height: number };
  const apart = (a: Box, b: Box) => a.x + a.width <= b.x + 0.5 || b.x + b.width <= a.x + 0.5 || a.y + a.height <= b.y + 0.5 || b.y + b.height <= a.y + 0.5;
  const within = (inner: Box, outer: Box) => inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 && inner.x + inner.width <= outer.x + outer.width + 0.5 && inner.y + inner.height <= outer.y + outer.height + 0.5;

  /** Where an element's words are drawn: words that run out of a squeezed box are measured too, as the box alone would not show them. */
  const drawn = (words: ReturnType<Page["getByTestId"]>): Promise<Box | null> =>
    words.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const rect = range.getBoundingClientRect();
      return rect.width > 0 ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null;
    });

  // 390 is a current iPhone, 360 most Android phones, 320 the narrowest still in use.
  for (const width of [390, 360, 320]) {
    test(`Mill Lane Café at ${width} wide: the Allergens mark, the price and − qty + each keep their own place`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/mill-lane");
      await page.evaluate(() => localStorage.clear());
      await page.reload();
      await expect(page.getByTestId("shop-hero")).toBeVisible();
      // A plain item that lists an allergen: its card carries the mark, and its + adds one a tap.
      const card = page
        .locator("li[data-testid^=dish-]")
        .filter({ has: page.locator("[data-testid^=allergens-]") })
        .filter({ has: page.getByRole("button", { name: /^Add: / }) })
        .first();
      await expect(card).toBeVisible();
      const number = ((await card.getAttribute("data-testid")) ?? "").replace("dish-", "");
      const mark = page.getByTestId(`allergens-${number}`);
      const price = page.getByTestId(`price-${number}`);
      await expect(mark).toHaveText("Allergens");

      const placed = async (control: ReturnType<Page["getByTestId"]>) => {
        const [cardBox, markBox, priceBox, controlBox] = await Promise.all([card.boundingBox(), drawn(mark), drawn(price), control.boundingBox()]);
        if (!cardBox || !markBox || !priceBox || !controlBox) return "not drawn";
        if (![markBox, priceBox, controlBox].every((box) => within(box, cardBox))) return "outside the card";
        if (!apart(markBox, priceBox) || !apart(markBox, controlBox) || !apart(priceBox, controlBox)) return "on top of each other";
        return "apart";
      };

      // Before it is added: the mark, the price and the +.
      await expect.poll(() => placed(page.getByTestId(`add-${number}`))).toBe("apart");
      // Once it is on the bill, − qty + takes more room than the + did, and still covers nothing.
      // Two taps on one spot of the screen, as a thumb makes them: the page is brought to rest first, so it is not
      // scrolled between them.
      await card.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
      const was = (await page.getByTestId(`add-${number}`).boundingBox())!;
      const spot = { x: was.x + was.width / 2, y: was.y + was.height / 2 };
      await page.mouse.click(spot.x, spot.y);
      const stepper = page.getByTestId(`stepper-${number}`);
      await expect(stepper).toBeVisible();
      await expect.poll(() => placed(stepper)).toBe("apart");
      // The control is wider than the + was, so the + may have moved: a second tap where it was adds one more or does
      // nothing, and never opens the item's sheet instead.
      await page.mouse.click(spot.x, spot.y);
      await expect(page.getByTestId(`qty-${number}`)).toHaveText(/^[12]$/);
      await expect(page.getByTestId("dish-chooser")).toHaveCount(0);
      // And a tap on the card's picture still opens it.
      await page.getByTestId(`photo-${number}`).click({ position: { x: 20, y: 40 }, force: true });
      await expect(page.getByTestId("dish-chooser")).toBeVisible();
    });
  }

  test("Mill Lane Café at 390 wide: the + stays on the price's line, as before it is added", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/mill-lane");
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await expect(page.getByTestId("shop-hero")).toBeVisible();
    const card = page
      .locator("li[data-testid^=dish-]")
      .filter({ has: page.locator("[data-testid^=allergens-]") })
      .filter({ has: page.getByRole("button", { name: /^Add: / }) })
      .first();
    await expect(card).toBeVisible();
    const number = ((await card.getAttribute("data-testid")) ?? "").replace("dish-", "");
    await expect
      .poll(async () => {
        const priceBox = await drawn(page.getByTestId(`price-${number}`));
        const addBox = await page.getByTestId(`add-${number}`).boundingBox();
        if (!priceBox || !addBox) return false;
        // The middle of the price is level with the button: they share the card's last line.
        const middle = priceBox.y + priceBox.height / 2;
        return middle > addBox.y && middle < addBox.y + addBox.height && priceBox.x + priceBox.width <= addBox.x;
      })
      .toBe(true);
  });
});

test.describe("sold-out items stay on the menu", () => {
  test.skip(!menuUxOn, menuUxSkip);

  test("Elm & Co: a sold-out dish stays visible and cannot be added", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/elm-and-co");
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await expect(page.getByTestId("shop-hero")).toBeVisible();
    const sold = page.getByTestId("dish-12");
    test.skip((await sold.count()) === 0, "Lemon posset is not on this menu now.");
    await expect(sold).toBeVisible();
    await expect(sold).toContainText("Sold out");
    await expect(sold.getByRole("button", { name: /^Add/ })).toHaveCount(0);
  });
});

/** On a computer the bill stands beside the menu, and stays in view for as long as the menu is (DAN-101). */
test.describe("menu UX on a computer", () => {
  test.skip(!menuUxOn, menuUxSkip);

  test("the bill stays in view beside the menu as the page scrolls", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/pearl-party");
    const bill = page.getByTestId("bill");
    await expect(bill).toBeVisible();
    await expect(page.getByTestId("dish-1")).toBeVisible();
    const from = (await bill.boundingBox())!.y;
    await page.evaluate(() => window.scrollTo(0, 700));
    // It goes up with the page only as far as the shop's bar, and all of it shows.
    await expect.poll(async () => {
      const box = await bill.boundingBox();
      return box ? { up: box.y < from, under: box.y > 0, whole: box.y + box.height <= 900 } : null;
    }).toEqual({ up: true, under: true, whole: true });
  });
});
