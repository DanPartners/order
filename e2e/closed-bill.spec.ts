import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { payingWith, toPay } from "./checkout";
import { cloud, cloudCommand, cloudShopOn, cloudShopSkip, itemId, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";
import { spills } from "./spills";

/*
 * The bill of a shop that takes no orders (DAN-211, text 70): the dishes a customer chose stay on it, to read and with
 * nothing to press, and it says they are kept on this phone. The shop closes through the cloud's own call, as its
 * owner does it.
 */
test.skip(!cloudShopOn, cloudShopSkip);

let shop: CloudShop;
/** The card of a table of `shop`. */
let table: string;

const LONG = { en: "Stir-fried king prawns with ginger, spring onion and black bean sauce on crispy noodles", zh: "薑蔥豉汁炒大蝦配香脆麵底（廚師推介，份量特大）" };

const WORDS = {
  en: {
    closed: "Not taking online orders",
    kept: "We keep your dishes on this phone. Order when the shop opens again.",
    total: "Total",
    add: "Add: ",
    soldOut: "Just sold out, so taken off your order: 81 Egg fried rice.",
    // What each line reads, on the first step and on the closed shop's bill.
    lines: [
      { name: LONG.en, more: [LONG.zh, "Extra hot"], qty: "1", price: "£12.40" },
      { name: "Egg fried rice", more: ["蛋炒飯", "Large", "+ Extra sauce £1.00"], qty: "2", price: "£11.80" },
    ],
  },
  zh: {
    closed: "暫停網上點餐",
    kept: "你選的項目會保留在這部手機。店舖恢復接單後，便可送出訂單。",
    total: "總額",
    add: "加入：",
    soldOut: "剛剛沽清，已從你的訂單移除：81 蛋炒飯。",
    lines: [
      { name: LONG.zh, more: [LONG.en, "特辣"], qty: "1", price: "£12.40" },
      { name: "蛋炒飯", more: ["Egg fried rice", "大", "+ 加醬 £1.00"], qty: "2", price: "£11.80" },
    ],
  },
};
type Language = keyof typeof WORDS;
const LANGUAGES = Object.keys(WORDS) as Language[];
const TOTAL = "£24.20";

const call = <T>(request: APIRequestContext, query: string, variables: Record<string, unknown> = {}) => owner<T>(request, shop.token, query, variables);
const setOpen = (request: APIRequestContext, open: boolean) => call(request, "mutation($o: Boolean!) { setOpen(open: $o) { open } }", { o: open });
const settings = (request: APIRequestContext, s: Record<string, unknown>) => call(request, "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", { s });
const options = async (request: APIRequestContext, number: number, group: Record<string, unknown>) =>
  call(request, "mutation($id: ID!, $p: ItemPatch!) { updateItem(id: $id, patch: $p) { number } }", { id: await itemId(request, shop, number), p: { options: [group] } });

const SIZE = {
  id: "size",
  nameEn: "Size",
  nameZh: "份量",
  kind: "one",
  choices: [{ id: "regular", nameEn: "Regular", nameZh: "正常" }, { id: "large", nameEn: "Large", nameZh: "大", pricePence: 150 }],
};
const soldOut = async (request: APIRequestContext, number: number, gone: boolean) =>
  call(request, "mutation($id: ID!, $p: ItemPatch!) { updateItem(id: $id, patch: $p) { number } }", { id: await itemId(request, shop, number), p: { soldOut: gone } });

test.beforeAll(async ({ playwright, browser }) => {
  if (!cloudShopOn) return;
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "closedbill");
  await call(request, "mutation($p: ShopPatch!) { updateShop(patch: $p) { __typename } }", { p: { phone: "020 7946 0018" } });
  const { catalog } = await call<{ catalog: { categories: { id: string; nameEn: string }[] } }>(request, "{ catalog { categories { id nameEn } } }");
  await call(request, "mutation($i: NewItem!) { createItem(input: $i) { id } }", {
    i: { number: 77, nameEn: LONG.en, nameZh: LONG.zh, pricePence: 1240, allergens: ["crustaceans"], categoryId: catalog.categories.find((entry) => entry.nameEn === "Rice")!.id },
  });
  await options(request, 77, { id: "heat", nameEn: "Heat", nameZh: "辣度", kind: "one", choices: [{ id: "hot", nameEn: "Extra hot", nameZh: "特辣" }] });
  await options(request, 81, SIZE);
  // A photo on one dish: a picture of a small page will do.
  const snap = await browser.newPage({ viewport: { width: 200, height: 200 } });
  await snap.setContent('<body style="background: #c60">');
  const photo = await snap.screenshot({ type: "jpeg" });
  await snap.close();
  const uploaded = await request.post(`${cloud}/photos/${await itemId(request, shop, 77)}`, { headers: { authorization: `Bearer ${shop.token}`, "content-type": "image/jpeg" }, data: photo });
  expect(uploaded.ok()).toBe(true);
  // An extra the shop always includes on the rice: in its price, and said under it.
  await call(request, "mutation($a: [AddonInput!]!) { updateAddons(addons: $a) { id } }", {
    a: [{ id: "sauce", nameEn: "Extra sauce", nameZh: "加醬", level: "item", targets: [await itemId(request, shop, 81)], kind: "fixed", value: 50, required: true }],
  });
  const tableId = `tclosed${Date.now()}`;
  await call(request, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { __typename } }", { p: { areas: [], tables: [{ id: tableId, name: "Table 3", areaId: null }] } });
  const { tableCodes } = await call<{ tableCodes: { tableId: string; code: string }[] }>(request, "{ tableCodes { tableId code } }");
  table = tableCodes.find((entry) => entry.tableId === tableId)!.code;
  await request.dispose();
});

test.afterEach(async ({ request }) => {
  await setOpen(request, true);
  await settings(request, serving("collection"));
  await soldOut(request, 81, false);
  await options(request, 81, SIZE);
});

/** A phone of its own: its caller's address, and Stripe stood in for. */
async function onAPhone(page: Page) {
  const caller = `10.131.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  await page.route(`${cloud}/graphql**`, (route) => route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } }));
  await standInStripe(page);
  await page.setViewportSize({ width: 390, height: 844 });
}

/** The menu, in this language. */
async function menu(page: Page, language: Language, path = `/${shop.address}`) {
  await page.goto(path);
  await expect(page.getByTestId("dish-81")).toBeVisible({ timeout: 15_000 });
  if (language === "zh") await page.getByRole("button", { name: "中文", exact: true }).first().click();
}

/** Takes a dish from its sheet, with this choice. */
async function choose(page: Page, number: number, choice: string) {
  await page.getByTestId(`choose-${number}`).click();
  await page.getByTestId(`choice-${choice}`).check();
  await page.getByTestId("chooser-add").click();
  await expect(page.getByTestId("dish-chooser")).toBeHidden();
}

const step = (page: Page) => page.getByTestId("checkout-step");
const held = (page: Page) => page.getByTestId("checkout-held");

/** The first step's lines and total, as this language reads them. */
async function firstStep(page: Page, language: Language) {
  const rows = page.getByTestId("checkout-line");
  await expect(rows).toHaveCount(2);
  for (const [at, line] of WORDS[language].lines.entries()) {
    const row = rows.nth(at);
    for (const words of [line.name, ...line.more]) await expect(row).toContainText(words);
    await expect(row.getByTestId("line-qty")).toHaveText(line.qty);
    await expect(row.getByTestId("line-total")).toHaveText(line.price);
  }
  await expect(page.getByTestId("checkout-total")).toHaveText(TOTAL);
}

/** Both phones: nothing runs off the page, and a picture of each where DAN_PICTURES names a folder. */
async function pictures(page: Page, name: string) {
  const folder = process.env.DAN_PICTURES;
  for (const [width, height] of [[390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    // The bill has arrived: nothing on the page is still moving, but what never stops.
    await page.waitForFunction(() => document.getAnimations().every((each) => each.playState !== "running" || each.effect?.getTiming().iterations === Infinity));
    // The menu's row of category tabs scrolls sideways, so the last of them is off the page by design.
    expect((await spills(page)).filter((entry) => !/^"(Appetisers|Rice|小食|飯)" off the page/.test(entry)), `${name} at ${width}`).toEqual([]);
    if (folder) await page.screenshot({ path: `${folder}/${name}-${width}.png` });
    // A long bill scrolls inside itself: its end can be brought up.
    const total = page.getByTestId("kept-total");
    await total.scrollIntoViewIfNeeded();
    await expect(total).toBeInViewport();
    if (folder) await page.screenshot({ path: `${folder}/${name}-end-${width}.png` });
  }
  await page.setViewportSize({ width: 390, height: 844 });
}

for (const language of LANGUAGES) {
  const words = WORDS[language];

  test(`a closed shop's bill keeps the dishes chosen, to read, and they are sent once it opens again, in ${language} (DAN-211, text 70)`, async ({ page, request }) => {
    await onAPhone(page);
    await menu(page, language);
    await choose(page, 77, "hot");
    await choose(page, 81, "large");
    await page.getByTestId("basket-bar").click();
    await page.getByTestId("checkout-line").nth(1).getByRole("button", { name: `${words.add}81` }).click();
    await firstStep(page, language);
    const photo = (await page.getByTestId("checkout-line").first().locator("img").getAttribute("src"))!;

    await setOpen(request, false);
    await page.goto(`/${shop.address}`);
    await page.getByTestId("basket-bar").click();
    await expect(held(page)).toContainText(words.closed);
    await expect(held(page)).toContainText(words.kept);
    const list = held(page).getByRole("list");
    const rows = list.getByRole("listitem").filter({ has: page.getByTestId("kept-qty") });
    await expect(rows).toHaveCount(2);
    for (const [at, line] of words.lines.entries()) {
      const row = rows.nth(at);
      for (const text of [line.name, ...line.more]) await expect(row).toContainText(text);
      await expect(row.getByTestId("kept-qty")).toHaveText(`× ${line.qty}`);
      await expect(row.getByTestId("kept-price")).toHaveText(line.price);
    }
    // The photo the first step had, and its number where a dish has none.
    await expect(rows.first().locator("img")).toHaveAttribute("src", photo);
    await expect(rows.nth(1).locator("img")).toHaveCount(0);
    await expect(rows.nth(1).locator("span[aria-hidden]")).toHaveText("81");
    await expect(page.getByTestId("kept-total")).toHaveText(new RegExp(`^${words.total}\\s*${TOTAL}$`));
    // Nothing to press or type in, by hand or from the keyboard. (The bill itself may take the focus, to be scrolled.)
    await expect(held(page).locator("button, a, input, select, textarea, summary, [tabindex], [contenteditable]")).toHaveCount(0);
    await expect(step(page)).toHaveCount(0);
    for (let tab = 0; tab < 12; tab++) {
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[data-testid="checkout-held"] ul')))).toBe(false);
    }
    await pictures(page, `closed-${language}`);
    // Beside the menu on a wide screen too.
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(list).toBeVisible();
    // The bill is drawn anew beside the menu, so the total may be another element a moment later.
    await expect(async () => {
      await page.getByTestId("kept-total").scrollIntoViewIfNeeded({ timeout: 1_000 });
      await expect(page.getByTestId("kept-total")).toBeInViewport({ timeout: 1_000 });
    }).toPass({ timeout: 10_000 });
    if (process.env.DAN_PICTURES) await page.screenshot({ path: `${process.env.DAN_PICTURES}/closed-${language}-wide.png` });
    await page.setViewportSize({ width: 390, height: 844 });

    // Open again, and read again: the ordinary bill with the same dishes, and it goes.
    await setOpen(request, true);
    await page.goto(`/${shop.address}`);
    await page.getByTestId("basket-bar").click();
    await firstStep(page, language);
    await expect(held(page)).toHaveCount(0);
    await toPay(page, { payWith: "at_shop" });
    await expect(payingWith(page, "at_shop")).toHaveCount(1);
    await page.locator("#name").fill("Ann Wong");
    await page.locator("#phone").fill(`07700 9${String(Math.floor(Math.random() * 100000)).padStart(5, "0")}`);
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
  });
}

for (const language of LANGUAGES) {
  const words = WORDS[language];

  test(`a closed shop's bill says what was taken off the dishes kept, in ${language} (DAN-211, text 70)`, async ({ page, request }) => {
    await onAPhone(page);
    await menu(page, language);
    await choose(page, 77, "hot");
    await choose(page, 81, "large");
    await setOpen(request, false);
    await soldOut(request, 81, true);
    await page.goto(`/${shop.address}`);
    await page.getByTestId("basket-bar").click();
    await expect(held(page)).toContainText(words.closed);
    await expect(held(page).getByTestId("taken-off")).toHaveText(words.soldOut);
    await expect(held(page).getByTestId("kept-qty")).toHaveCount(1);
    await expect(page.getByTestId("kept-total")).toHaveText(new RegExp(`^${words.total}\\s*£12\\.40$`));
    await pictures(page, `closed-taken-${language}`);
  });
}

test("a closed shop's bill names a dish whose size is offered no more, and its total is of the ones left (DAN-211, text 70; DAN-279)", async ({ page, request }) => {
  await onAPhone(page);
  await menu(page, "en");
  await choose(page, 77, "hot");
  await choose(page, 81, "large");
  await setOpen(request, false);
  // The size chosen is not offered any more, so the dish comes off the order.
  await options(request, 81, { ...SIZE, choices: SIZE.choices.slice(0, 1) });
  await page.goto(`/${shop.address}`);
  await page.getByTestId("basket-bar").click();
  await expect(held(page)).toContainText(WORDS.en.kept);
  await expect(held(page).getByTestId("taken-off")).toHaveText("Egg fried rice has changed, so it was taken off your order. Choose it again.");
  await expect(held(page).getByTestId("kept-qty")).toHaveCount(1);
  await expect(page.getByTestId("kept-total")).toHaveText(/^Total\s*£12\.40$/);
});

// A guard only: an empty order says it is empty before the closed bill is reached.
test("a closed shop's bill with no dishes is as it was: nothing of kept dishes (DAN-211, text 70)", async ({ page, request }) => {
  await setOpen(request, false);
  await onAPhone(page);
  for (const [width, height] of [[390, 844], [1280, 900]]) {
    await page.setViewportSize({ width, height });
    await page.goto(`/${shop.address}/checkout`);
    await expect(page.getByTestId("dish-81")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("basket-bar")).toHaveCount(0);
    await expect(page.getByText(WORDS.en.kept)).toHaveCount(0);
    await expect(page.getByTestId("kept-total")).toHaveCount(0);
  }
});

test("a table whose shop stops taking orders from tables reads what it did before, with no list (DAN-211, text 70)", async ({ page, request }) => {
  await onAPhone(page);
  await menu(page, "en");
  // A dish on the phone's own order, from before it sat down.
  await choose(page, 81, "large");
  await settings(request, { ...serving("collection"), table: true });
  await page.goto(`/${shop.address}/t/${table}`);
  await expect(page).toHaveURL(/[?&]k=[0-9a-f]{64}$/, { timeout: 15_000 });
  await choose(page, 77, "hot");
  await expect(page.getByTestId("basket-bar")).toBeVisible();

  await settings(request, serving("collection"));
  await page.goto(`/${shop.address}`);
  await page.getByTestId("basket-bar").click();
  await expect(held(page)).toHaveText(WORDS.en.closed);
  await expect(held(page)).toHaveAttribute("data-reason", "table_off");
  await expect(held(page).getByRole("list")).toHaveCount(0);
});

test("a closed shop's bill says no total while a code is on it (DAN-211, text 70)", async ({ page, request }) => {
  // A running cloud takes up to a minute to know the plan.
  test.setTimeout(180_000);
  cloudCommand(["shop", "plan", shop.address, "pro"]);
  await expect
    .poll(
      async () => {
        const answer = await request.post(`${cloud}/graphql`, {
          headers: { authorization: `Bearer ${shop.token}` },
          data: { query: "mutation($i: PromoCodeInput!) { savePromoCode(input: $i) { id } }", variables: { i: { code: "KEPT", kind: "fixed", value: 100, ways: ["collection"] } } },
        });
        return ((await answer.json()) as { errors?: unknown }).errors;
      },
      { timeout: 90_000, intervals: [2000] },
    )
    .toBeUndefined();
  await onAPhone(page);
  await menu(page, "en");
  await choose(page, 77, "hot");
  await choose(page, 81, "large");
  await page.getByTestId("basket-bar").click();
  await page.getByTestId("promo-input").fill("KEPT");
  await page.getByTestId("promo-input").press("Enter");
  // £12.40 and £5.90, less the code's £1.00, as the shop worked it out.
  await expect(page.getByTestId("checkout-total")).toHaveText("£17.30");
  // The shop closes while the bill is up, and the next price asked for finds a dish sold out: the page reads the shop again.
  await setOpen(request, false);
  await soldOut(request, 81, true);
  await page.getByTestId("checkout-line").first().getByRole("button", { name: "Add: 77" }).click();
  await expect(held(page)).toContainText(WORDS.en.kept);
  await expect(held(page).getByTestId("kept-qty")).toHaveText("× 2");
  await expect(page.getByTestId("kept-total")).toHaveCount(0);
});
