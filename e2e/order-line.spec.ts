import { expect, test, type Page } from "@playwright/test";
import { cloud, cloudShopOn, cloudShopSkip, makeCloudShop, owner, type CloudShop } from "./cloud-shop";

/**
 * The line on the menu that leads back to an order (DAN-211, text 26): its
 * state is whole on the narrowest phones, with the number in the small line
 * under it. One order is placed for real; each state is then stood in for in
 * the shop's answer, so that every one is read at every width.
 *
 * With DAN_PICTURES=<folder>, the longest state is saved at each width in both
 * languages.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.setTimeout(240_000);

let shop: CloudShop;
let token: string;
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "line");
  // A phone number, so the page's head is as a real shop's.
  await owner(request, shop.token, "mutation($p: ShopPatch!) { updateShop(patch: $p) { __typename } }", { p: { phone: "020 7946 0018" } });
  const placed = await request.post(`${cloud}/graphql?shop=${shop.address}`, {
    headers: { origin: "http://localhost:3001", "do-connecting-ip": `10.114.${Math.floor(Math.random() * 250)}.7` },
    data: {
      query: "mutation($i: PlaceOrderInput!) { placeOrder(input: $i) { token } }",
      variables: { i: { customerName: "Sam Lee", phone: "07700 900123", notes: "", lines: [{ number: 81, qty: 1 }], payWith: "at_shop", allergensConfirmed: true, table: null } },
    },
  });
  token = ((await placed.json()) as { data: { placeOrder: { token: string } } }).data.placeOrder.token;
  await request.dispose();
});

const paid = { method: "card", status: "paid" };
/** Every state the line can show today: what the shop answers, and the words for it. */
const STATES: { name: string; order: Record<string, unknown>; en: string; zh: string }[] = [
  { name: "awaiting-payment", order: { status: "awaiting_payment", number: null, payment: { method: "card", status: "due" } }, en: "Waiting for your payment.", zh: "等待你付款。" },
  { name: "pay-at-counter", order: { status: "new", payment: { method: "at_shop", status: "due" } }, en: "Pay at the counter", zh: "到櫃檯付款" },
  { name: "received", order: { status: "new", payment: paid }, en: "Received", zh: "已收到" },
  { name: "being-prepared", order: { status: "preparing", payment: paid }, en: "Being prepared", zh: "準備中" },
  { name: "ready", order: { status: "ready", payment: paid }, en: "Ready", zh: "已準備好" },
  { name: "ready-for-a-table", order: { status: "ready", fulfilment: "eat_in", table: "1", payment: paid }, en: "On its way", zh: "正送來" },
  { name: "delivery-on-its-way", order: { status: "ready", fulfilment: "delivery", payment: paid }, en: "On its way", zh: "送餐中" },
];
/** The one that is longest in each language: the pictures are of it. */
const LONGEST = "awaiting-payment";

/** The menu, with the shop answering for this browser's order what `now` says. */
async function menu(page: Page, now: () => Record<string, unknown>) {
  await page.routeWebSocket(/\/graphql\/ws/, (socket) => void socket.close({ code: 1006 }));
  await page.route(`${cloud}/graphql**`, async (route) => {
    if (!(route.request().postData() ?? "").includes("query Order(")) return route.fallback();
    const answer = await route.fetch({ headers: { ...route.request().headers(), origin: "http://localhost:3001" } });
    const { data } = (await answer.json()) as { data: { order: Record<string, unknown> } };
    await route.fulfill({ response: answer, json: { data: { order: { ...data.order, ...now() } } } });
  });
  // This browser's latest order, as the order's page leaves it.
  await page.goto(`/${shop.address}`);
  await page.evaluate(([key, value]) => window.localStorage.setItem(key, value), [`dan.latest:${shop.address}`, token]);
}

const speak = (page: Page, language: string) => page.getByRole("button", { name: language === "en" ? "EN" : "中文", exact: true }).click();

/** What is wrong with the line as it stands: words cut, broken or under "Follow order". And how many lines the state takes. */
const read = (page: Page) =>
  page.getByTestId("your-order").evaluate((row) => {
    const wrong: string[] = [];
    const follow = row.querySelector('[data-testid="your-order-follow"]')!.getBoundingClientRect();
    const box = row.getBoundingClientRect();
    let lines = 0;
    for (const part of ["your-order-state", "your-order-number"]) {
      const element = row.querySelector<HTMLElement>(`[data-testid="${part}"]`)!;
      const style = getComputedStyle(element);
      if (element.scrollWidth > element.clientWidth + 1) wrong.push(`${part} is ${element.scrollWidth - element.clientWidth}px too wide for its box`);
      if (style.textOverflow === "ellipsis") wrong.push(`${part} may end in dots`);
      const tops = new Set<number>();
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent ?? "";
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) {
          tops.add(Math.round(rect.top));
          if (rect.right > box.right + 1 || rect.right > document.documentElement.clientWidth + 1) wrong.push(`${part} runs out of the row: ${text}`);
          if (rect.left < follow.right - 1 && rect.right > follow.left + 1 && rect.top < follow.bottom - 1 && rect.bottom > follow.top + 1) wrong.push(`${part} runs into "Follow order": ${text}`);
        }
        // A word of Latin letters stays on one line.
        for (const word of text.matchAll(/[A-Za-z0-9#]+/g)) {
          range.setStart(node, word.index);
          range.setEnd(node, word.index + word[0].length);
          if (range.getClientRects().length > 1) wrong.push(`${part} breaks the word ${word[0]}`);
        }
      }
      if (part === "your-order-state") lines = tops.size;
    }
    if (box.right > document.documentElement.clientWidth + 1) wrong.push("the row runs off the screen");
    if (follow.right > box.right + 1 || follow.left < box.left - 1) wrong.push('"Follow order" runs out of the row');
    return { wrong, lines, height: Math.round(box.height), sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth };
  });

test("every state the line can show is whole at 320, 360 and 390 wide in both languages, with the number under it", async ({ page }) => {
  let state = STATES[0];
  await menu(page, () => state.order);
  const found: string[] = [];
  for (state of STATES) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    const row = page.getByTestId("your-order");
    for (const language of ["en", "zh"] as const) {
      await speak(page, language);
      await expect(row.getByTestId("your-order-state")).toHaveText(state[language]);
      const yours = language === "en" ? "Your order" : "你的訂單";
      await expect(row.getByTestId("your-order-number")).toHaveText(state.order.number === null ? yours : new RegExp(`^#\\d{4} · ${yours}$`));
      // The link's name still says the number and the state.
      await expect(row).toHaveAccessibleName(new RegExp(`${state[language]}.*${state.order.number === null ? yours : "#\\d{4}"}`));
      for (const width of [320, 360, 390]) {
        await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
        await page.waitForTimeout(500);
        const { wrong, lines, height, sideways } = await read(page);
        const where = `${state.name}, ${width}px, ${language}`;
        found.push(`${where}: ${lines} line(s), ${height}px`);
        expect.soft(wrong, where).toEqual([]);
        expect.soft(sideways, `${where}: the page scrolls sideways`).toBeLessThanOrEqual(1);
        expect.soft(lines, where).toBeLessThanOrEqual(2);
        // One compact row, and no smaller than a finger needs.
        expect.soft(height, where).toBeGreaterThanOrEqual(44);
        expect.soft(height, where).toBeLessThanOrEqual(110);
        if (process.env.DAN_PICTURES && state.name === LONGEST) await page.screenshot({ path: `${process.env.DAN_PICTURES}/line-${state.name}-${width}-${language}.png` });
      }
    }
    await speak(page, "en");
  }
  console.log(found.join("\n"));
});

// (The row alone: at this size a shop's name with one very long word makes the page itself wider than the phone.)
test("with the browser's text at twice its size, the line is whole at 320 wide", async ({ page }) => {
  let state = STATES[0];
  await page.setViewportSize({ width: 320, height: 568 });
  await menu(page, () => state.order);
  for (state of STATES) {
    for (const language of ["en", "zh"] as const) {
      await page.reload();
      await speak(page, language);
      await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
      await expect(page.getByTestId("your-order-state")).toHaveText(state[language]);
      await page.waitForTimeout(500);
      expect.soft((await read(page)).wrong, `${state.name}, ${language}`).toEqual([]);
      if (process.env.DAN_PICTURES && state.name === LONGEST) {
        await page.getByTestId("your-order").scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${process.env.DAN_PICTURES}/line-200-percent-320-${language}.png` });
      }
    }
  }
});
