import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { cloudCommand, cloudShopOn, cloudShopSkip, itemId, makeCloudShop, owner, type CloudShop } from "./cloud-shop";

/**
 * The language a shop's page starts in (DAN-231): the choice made by hand at
 * the shop, then the one made last at any shop in this browser, then the
 * phone's first language, then English. And the page is never painted in one
 * language and then the other.
 *
 * Runs against a local Dan cloud and the stand-in Stripe, on shops of its own. Nothing is ordered.
 */
test.skip(!cloudShopOn, cloudShopSkip);

let shop: CloudShop;
let second: CloudShop;

test.beforeAll(async ({ playwright }) => {
  if (!cloudShopOn) return;
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "words");
  second = await makeCloudShop(request, "next");
  await request.dispose();
});

/** A phone's size, so that what is painted is what a phone paints. */
test.use({ viewport: { width: 390, height: 844 } });

/** The page's own words that only one language has. (A menu's names stand in both on either page.) */
const ENGLISH = ["Order for collection", "Open now", "on the menu", "Allergens", "Ordering by"];
const CHINESE = ["自取點餐", "營業中", "餐牌上有", "致敏原", "點餐系統"];

const button = (page: Page, name: "EN" | "中文") => page.getByRole("button", { name, exact: true });

async function inLanguage(page: Page, language: "en" | "zh-Hant") {
  const zh = language === "zh-Hant";
  await expect(page.locator(".site-footer")).toContainText(zh ? "點餐系統" : "Ordering by");
  await expect(page.getByTestId("ordering-for")).toHaveText(zh ? "自取點餐" : "Order for collection");
  await expect(button(page, zh ? "中文" : "EN")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("html")).toHaveAttribute("lang", language);
}

/** What the page throws or logs as an error, from its first request on: a draw that does not match the server's is one. */
function errorsOf(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`${message.text()} ${message.location().url}`);
  });
  return errors;
}

/** Every state the page goes through, from before there is a body: its words on show, the switch as it looks, and `<html lang>`. */
async function watch(page: Page) {
  const errors = errorsOf(page);
  await page.addInitScript(() => {
    const seen: { words: string; chosen: string; lang: string }[] = [];
    (window as unknown as { seen: typeof seen }).seen = seen;
    const look = () => {
      if (!document.body) return;
      const words: string[] = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const holder = node.parentElement!;
        if (!node.textContent!.trim() || holder.closest("script, style, .sr-only") || !holder.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
        words.push(node.textContent!.trim());
      }
      // As it looks: the darker of the two words, and the one the white highlight is on, once there is a highlight.
      const chosen = new Set<string>();
      const buttons = [...document.querySelectorAll<HTMLElement>('[role="group"]:is([aria-label="Language"], [aria-label="語言"]) button')];
      if (buttons.length === 2) {
        const light = (element: HTMLElement) => (getComputedStyle(element).color.match(/[\d.]+/g) ?? []).slice(0, 3).reduce((sum, part) => sum + Number(part), 0);
        const [en, zh] = buttons;
        if (light(en) !== light(zh)) chosen.add((light(en) < light(zh) ? en : zh).textContent!);
        const mark = en.parentElement!.querySelector<HTMLElement>(".segment-mark")!;
        if (getComputedStyle(mark).opacity !== "0") {
          const at = mark.getBoundingClientRect().left;
          chosen.add((Math.abs(at - en.getBoundingClientRect().left) < Math.abs(at - zh.getBoundingClientRect().left) ? en : zh).textContent!);
        }
      }
      seen.push({ words: words.join(" | "), chosen: [...chosen].join("+"), lang: document.documentElement.lang });
    };
    new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
    const frame = () => {
      look();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  return errors;
}

/**
 * Opens (or reloads) a page with the site's own scripts held back, so that the
 * page as the server built it stands painted, as on a slow connection. Then
 * lets them come, and says what was seen all the way.
 */
async function firstPaint(page: Page, language: "en" | "zh-Hant", open: () => Promise<unknown>) {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/_next/static/**/*.js", async (route) => {
    await held;
    await route.continue();
  });
  await open();
  const switched = page.getByRole("group", { name: /^(Language|語言)$/ });
  await expect(switched).toBeVisible();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  release();
  await inLanguage(page, language);
  // The highlight has had time to slide, if it was ever going to.
  await page.waitForTimeout(400);
  await page.unroute("**/_next/static/**/*.js");
  const seen = await page.evaluate(() => (window as unknown as { seen: { words: string; chosen: string; lang: string }[] }).seen);
  const other = language === "en" ? CHINESE : ENGLISH;
  expect(seen.length).toBeGreaterThan(3);
  expect(other.filter((word) => seen.some((state) => state.words.includes(word))), "words of the other language").toEqual([]);
  expect([...new Set(seen.map((state) => state.chosen).filter(Boolean))], "the language the switch showed as chosen").toEqual([language === "en" ? "EN" : "中文"]);
  expect([...new Set(seen.map((state) => state.lang))], "the page's language").toEqual([language]);
}

test.describe("on a phone set to Chinese (Hong Kong)", () => {
  test.use({ locale: "zh-HK" });

  test("a shop with nothing saved is Chinese from the first paint, and that is not saved as a choice (DAN-231)", async ({ page }) => {
    const errors = await watch(page);
    await firstPaint(page, "zh-Hant", () => page.goto(`/${shop.address}`, { waitUntil: "commit" }));
    expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("dan.customer.language")))).toEqual([]);
    for (const [width, height] of [
      [390, 844],
      [320, 568],
    ]) {
      await page.setViewportSize({ width, height });
      await page.screenshot({ path: picture(`start-zh-hk-${width}.png`) });
    }
    expect(errors, "errors on the page").toEqual([]);
  });

  test("EN tapped by hand stays English there after a reload, from the first paint (DAN-231)", async ({ page }) => {
    const errors = await watch(page);
    await page.goto(`/${shop.address}`);
    await inLanguage(page, "zh-Hant");
    await button(page, "EN").click();
    await inLanguage(page, "en");
    await firstPaint(page, "en", () => page.reload({ waitUntil: "commit" }));
    expect(errors, "errors on the page").toEqual([]);
  });

  test("a further language tapped at one shop is carried, and a shop without it shows a whole page and asks for no names (DAN-231, DAN-137)", async ({ page, request }) => {
    const errors = errorsOf(page);
    const translated = await japaneseShop(request);
    const asked: string[] = [];
    page.on("request", (sent) => {
      if ((sent.postData() ?? "").includes("menuNames(")) asked.push(sent.headers().referer ?? sent.url());
    });
    await page.goto(`/${translated.address}`);
    await expect(page.getByTestId("language-picker")).toHaveValue("zh-Hant");
    await page.getByTestId("language-picker").selectOption("ja");
    await expect(page.getByText("卵チャーハン")).toBeVisible();
    expect(asked).toHaveLength(1);

    await page.goto(`/${second.address}`);
    // Japanese reads with the page's own words in English, carried over the phone's Chinese. This shop has neither Japanese nor a list.
    await inLanguage(page, "en");
    await expect(page.getByText("Egg fried rice")).toBeVisible();
    await expect(page.getByTestId("language-picker")).toHaveCount(0);
    await page.waitForLoadState("networkidle");
    expect(asked).toHaveLength(1);

    // And back where it was chosen, it is still read in.
    await page.goto(`/${translated.address}`);
    await expect(page.getByTestId("language-picker")).toHaveValue("ja");
    await expect(page.getByText("卵チャーハン")).toBeVisible();
    expect(errors, "errors on the page").toEqual([]);
  });
});

test.describe("on a phone set to English (UK)", () => {
  test.use({ locale: "en-GB" });

  test("a shop with nothing saved is English (DAN-231)", async ({ page }) => {
    const errors = await watch(page);
    await firstPaint(page, "en", () => page.goto(`/${shop.address}`, { waitUntil: "commit" }));
    await page.screenshot({ path: picture("start-en-gb-390.png") });
    expect(errors, "errors on the page").toEqual([]);
  });

  test("中文 tapped at one shop: a reload there and the next shop open in Chinese, from the first paint (DAN-231)", async ({ page }) => {
    const errors = await watch(page);
    await page.goto(`/${shop.address}`);
    await inLanguage(page, "en");
    await button(page, "中文").click();
    await inLanguage(page, "zh-Hant");
    await firstPaint(page, "zh-Hant", () => page.reload({ waitUntil: "commit" }));
    await firstPaint(page, "zh-Hant", () => page.goto(`/${second.address}`, { waitUntil: "commit" }));
    expect(errors, "errors on the page").toEqual([]);
  });
});

test.describe("a shop whose menu has no Chinese names", () => {
  test.use({ locale: "zh-HK" });

  test("shows a whole page in Chinese words, with its English names (DAN-231)", async ({ page, request }) => {
    const plain = await makeCloudShop(request, "plain");
    const { catalog } = await owner<{ catalog: { categories: { id: string; nameEn: string }[] } }>(request, plain.token, "{ catalog { categories { id nameEn } } }");
    for (const { id, nameEn } of catalog.categories) {
      await owner(request, plain.token, "mutation($id: ID!, $c: CategoryInput!) { updateCategory(id: $id, input: $c) { id } }", { id, c: { nameEn, nameZh: "" } });
    }
    for (const number of [1, 2, 81]) {
      await owner(request, plain.token, 'mutation($id: ID!) { updateItem(id: $id, patch: { nameZh: "" }) { id } }', { id: await itemId(request, plain, number) });
    }
    await page.goto(`/${plain.address}`);
    await inLanguage(page, "zh-Hant");
    for (const name of ["Egg fried rice", "Mini vegetable spring rolls", "Crispy aromatic duck (quarter)"]) await expect(page.getByText(name, { exact: true })).toHaveCount(1);
    await expect(page.getByRole("heading", { name: "Appetisers" })).toBeVisible();
    await expect(page.getByText("餐牌上有 2 款")).toBeVisible();
    // The cards have finished arriving.
    await page.waitForTimeout(800);
    await page.screenshot({ path: picture("no-chinese-names-390.png") });
    await page.setViewportSize({ width: 320, height: 568 });
    await page.screenshot({ path: picture("no-chinese-names-320.png") });
  });
});

function picture(name: string) {
  return `${process.env.DAN_PICTURES ?? test.info().outputDir}/${name}`;
}

/** A shop on Dan Pro with one name published in Japanese. */
async function japaneseShop(request: APIRequestContext) {
  const made = await makeCloudShop(request, "nihon");
  // A running cloud applies a new plan within a minute.
  cloudCommand(["shop", "plan", made.address, "pro"]);
  await expect(async () => {
    await owner(request, made.token, "mutation { setMenuLanguages(languages: [ja]) { offered } }");
  }).toPass({ timeout: 90_000, intervals: [5_000] });
  const { menuNames } = await owner<{ menuNames: { names: { key: string; text: string }[] } }>(request, made.token, "{ menuNames(language: ja) { names { key text } } }");
  const rice = menuNames.names.find((entry) => entry.text === "Egg fried rice")!;
  await owner(request, made.token, "mutation($k: String!, $n: String!) { setMenuName(language: ja, key: $k, name: $n) { key } }", { k: rice.key, n: "卵チャーハン" });
  await owner(request, made.token, "mutation { publishMenuNames(language: ja) { language } }");
  return made;
}
