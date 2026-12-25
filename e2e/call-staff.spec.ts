import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { toPay } from "./checkout";
import { cloud, cloudCommand, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, standInStripe, type CloudShop } from "./cloud-shop";
import { spills } from "./spills";

/**
 * A call to staff that nobody answers (DAN-211, text 54), on a shop of its own
 * on Dan Pro: a guest at a table calls, the page's clock is moved on, and the
 * owner marks the calls as seen as the floor plan does. The floor plan itself
 * is walked from the dashboard's e2e/table-calls.spec.ts.
 *
 * With DAN_PICTURES=<folder>, the calls with the line are saved at 390 and 320
 * wide and on a computer, on the menu and the order page, in both languages.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.setTimeout(240_000);

const LINE = "Nobody has come yet? Please ask a member of staff.";
const LINE_ZH = "還沒有人來？請直接叫店員。";
const TABLE = "tcalls0000000001";
/** A table for each test of the open sheet: no other test has called from it, so no call keeps the button on show. */
const OWN = { en: "tcalls0000000002", zh: "tcalls0000000003" };
/** And for each test of one call switched off, which ends with a call sent. */
const ONE = { en: "tcalls0000000004", zh: "tcalls0000000005" };

let shop: CloudShop;
let code: string;
const codes: Record<string, string> = {};
const call = <T>(request: APIRequestContext, query: string, variables: Record<string, unknown> = {}) => owner<T>(request, shop.token, query, variables);

test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  shop = await makeCloudShop(request, "calls");
  await call(request, "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", { s: serving("table") });
  const tables = [TABLE, OWN.en, OWN.zh, ONE.en, ONE.zh].map((id, at) => ({ id, name: String(at + 1), areaId: null }));
  await call(request, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { __typename } }", { p: { areas: [], tables } });
  const { tableCodes } = await call<{ tableCodes: { tableId: string; code: string }[] }>(request, "{ tableCodes { tableId code } }");
  for (const table of tableCodes) codes[table.tableId] = table.code;
  code = codes[TABLE];
  cloudCommand(["shop", "plan", shop.address, "pro"]);
  await request.dispose();
});

/** The phone's own address: the cloud counts joins and calls by it. */
async function ownAddress(page: Page) {
  const caller = `10.115.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  await page.route(`${cloud}/graphql**`, (route) => route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } }));
}

const line = (page: Page) => page.getByTestId("call-unanswered");
const said = (page: Page, kind: string) => page.locator(`[data-testid="call-staff-call"][data-kind="${kind}"]`);
const speak = (page: Page, language: "en" | "zh") => page.getByRole("button", { name: language === "en" ? "EN" : "中文", exact: true }).click();
const seen = (request: APIRequestContext) => call(request, "mutation($t: String!) { seeTableCalls(tableId: $t) { __typename } }", { t: TABLE });

/** Scrolled to its end, nothing at the foot of the page is under the docked calls. */
async function footClear(page: Page, state: string) {
  for (const [width, height] of [[320, 568], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const language of ["zh", "en"] as const) {
      await speak(page, language);
      const covered = () =>
        page.evaluate(() => {
          window.scrollTo(0, document.documentElement.scrollHeight);
          const dock = document.querySelector(".call-dock")!.getBoundingClientRect();
          const found: string[] = [];
          const walker = document.createTreeWalker(document.querySelector(".site-footer")!, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const words = (node.textContent ?? "").trim();
            if (!words || node.parentElement!.closest(".sr-only")) continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            for (const rect of range.getClientRects()) if (rect.bottom > dock.top + 1 && rect.top < dock.bottom - 1 && rect.left < dock.right - 1 && rect.right > dock.left + 1) found.push(words);
          }
          return found;
        });
      await expect.poll(covered, { message: `${state}, ${width}px wide, in ${language}` }).toEqual([]);
      if (process.env.DAN_PICTURES) {
        await page.waitForTimeout(700);
        await page.screenshot({ path: `${process.env.DAN_PICTURES}/${state}-foot-${width}-${language}.png` });
      }
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollTo(0, 0));
}

async function ask(page: Page, kind: string) {
  await page.getByTestId("call-staff-open").click();
  await page.locator(`[data-testid="call-choice"][data-kind="${kind}"]`).click();
  // The sheet has slid away before anything else is pressed.
  await expect(page.getByTestId("call-sheet")).toHaveCount(0);
  await expect(said(page, kind)).toHaveAttribute("data-seen", "false");
}

/** The calls and the line as they stand: nothing runs out of its box or off the page, and the line can be read. */
async function looked(page: Page, name: string) {
  for (const [width, height] of [[320, 568], [390, 844], [1280, 800]]) {
    await page.setViewportSize({ width, height });
    for (const language of ["zh", "en"] as const) {
      await speak(page, language);
      await page.evaluate(() => document.fonts.ready);
      await expect(line(page)).toHaveText(language === "en" ? LINE : LINE_ZH);
      await expect(line(page)).toBeInViewport({ ratio: 1 });
      await expect.poll(() => spills(page), { message: `${name}, ${width}px wide, in ${language}`, timeout: 6_000 }).toEqual([]);
      if (process.env.DAN_PICTURES) {
        await page.waitForTimeout(700);
        await page.screenshot({ path: `${process.env.DAN_PICTURES}/${name}-${width}-${language}.png` });
      }
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
}

test("a guest whose call nobody has answered after five minutes is told to ask a member of staff (DAN-211, text 54)", async ({ page, request }) => {
  await standInStripe(page);
  await ownAddress(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  await page.goto(`/${shop.address}/t/${code}`);
  await expect(page.getByTestId("ordering-for")).toHaveText(/Eat in · Table 1/);
  // A running cloud takes the plan up within a minute.
  await expect(async () => {
    await page.reload();
    await expect(page.getByTestId("call-staff-open")).toBeVisible({ timeout: 4_000 });
  }).toPass({ timeout: 90_000, intervals: [5_000] });

  await ask(page, "water");
  await page.clock.fastForward("04:00");
  await expect(said(page, "water")).toBeVisible();
  await expect(line(page)).toHaveCount(0);
  // It comes by itself on the open page, once, under the calls, in a region of its own that a screen reader was already told of.
  await page.clock.fastForward("01:05");
  await expect(line(page)).toHaveText(LINE);
  await expect(page.getByTestId("call-unanswered-region")).toHaveAttribute("role", "status");
  await expect(page.getByTestId("call-unanswered-region")).toHaveText(LINE);
  const calls = (await page.getByTestId("call-staff-calls").boundingBox())!;
  expect((await line(page).boundingBox())!.y).toBeGreaterThanOrEqual(calls.y + calls.height - 1);
  await speak(page, "zh");
  await expect(line(page)).toHaveText(LINE_ZH);
  await speak(page, "en");

  // A second call: still one line, not one for each call, and the first is still the one call of its kind. (The page's clock
  // is five minutes ahead, so this one is late at once too: calls.test.ts has a new call beside an old one.)
  await ask(page, "napkins");
  await expect(line(page)).toHaveCount(1);
  await page.getByTestId("call-staff-open").click();
  await expect(page.locator('[data-testid="call-choice"][data-kind="water"]')).toBeDisabled();
  await expect(page.getByTestId("call-sheet")).not.toContainText(LINE);
  await page.getByTestId("call-sheet-close").click();
  await expect(page.getByTestId("call-sheet")).toHaveCount(0);

  await looked(page, "calls");
  // With a dish on the bill, the calls stand above the bill's edge; then on the order's page, where the shop's frame docks them.
  await speak(page, "en");
  await page.getByRole("button", { name: /^Add: 81 / }).click();
  await expect(page.getByTestId("basket-bar")).toBeVisible();
  await looked(page, "calls-with-bill");
  await footClear(page, "menu");

  // The order sent: its page has the calls docked too, with the line.
  await speak(page, "en");
  await page.getByTestId("basket-bar").click();
  await toPay(page, { payWith: "at_shop" });
  await page.getByTestId("send-order").click();
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("call-staff")).toHaveAttribute("data-dock", "bottom");
  await looked(page, "order-page");
  await footClear(page, "order-page");

  // There at once on a page opened later.
  await page.reload();
  await expect(line(page)).toBeVisible({ timeout: 10_000 });

  // Staff press Seen: the line goes, and the calls say they were seen.
  await seen(request);
  await expect(said(page, "water")).toHaveAttribute("data-seen", "true", { timeout: 10_000 });
  await expect(line(page)).toHaveCount(0);
  await expect(page.getByTestId("call-unanswered-region")).toHaveText("");
});

const OFF = "The shop is not taking calls from tables right now. Ask a member of staff.";
const OFF_ZH = "店舖暫時不接受客人呼叫。請直接問店員。";
const HINT = "Staff see it on their screen. You can keep ordering.";
const HINT_ZH = "店員會在螢幕上看到。你可以繼續點餐。";
/** The owner's switch for calls from tables, as the dashboard's Settings sets it. */
const calling = (request: APIRequestContext, on: boolean) =>
  call(request, "mutation($on: Boolean!) { setTableCalls(on: $on, kinds: [water, cutlery, napkins, come_over, bill]) { on } }", { on });

for (const language of ["en", "zh"] as const) {
  test(`an open sheet of Call staff stays when the owner switches calls off, says so, and never opens by itself (DAN-211, text 26) (${language})`, async ({ page, request }) => {
    const [off, hint] = language === "en" ? [OFF, HINT] : [OFF_ZH, HINT_ZH];
    await standInStripe(page);
    await ownAddress(page);
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto(`/${shop.address}/t/${codes[OWN[language]]}`);
    await expect(page.getByTestId("ordering-for")).toBeVisible();
    await speak(page, language);
    await expect(async () => {
      await page.reload();
      await expect(page.getByTestId("call-staff-open")).toBeVisible({ timeout: 4_000 });
    }).toPass({ timeout: 90_000, intervals: [5_000] });
    const open = page.getByTestId("call-staff-open");
    const sheet = page.getByTestId("call-sheet");
    try {
      // Nothing on show: the button and the sheet have nothing else to stand on once calls are off.
      await expect(page.getByTestId("call-staff-call")).toHaveCount(0);
      await open.click();
      await expect(sheet).toContainText(hint);
      await calling(request, false);
      await expect(sheet).toContainText(off, { timeout: 10_000 });
      await expect(sheet).not.toContainText(hint);
      await expect(sheet.getByRole("button")).toHaveCount(1);
      await expect(sheet.getByTestId("call-sheet-close")).toBeVisible();
      // The choice that had the keyboard is gone: it is on the cross, not on the page behind the sheet.
      await expect(sheet.getByTestId("call-sheet-close")).toBeFocused();
      await expect.poll(() => spills(page)).toEqual([]);
      if (process.env.DAN_PICTURES) {
        await page.waitForTimeout(700);
        await page.screenshot({ path: `${process.env.DAN_PICTURES}/sheet-calls-off-320-${language}.png` });
      }
      await page.getByTestId("call-sheet-close").click();
      await expect(sheet).toHaveCount(0);
      await expect(open).toHaveCount(0);
      // Switched on again: the button is back, and the sheet the guest closed stays closed.
      await calling(request, true);
      await expect(open).toBeVisible({ timeout: 10_000 });
      await expect(sheet).toHaveCount(0);

      // A tap on its way as calls are switched off: the sheet stays, and the sentence is said once.
      let release = () => {};
      const held = new Promise<void>((done) => (release = done));
      await page.route(`${cloud}/graphql**`, async (route) => {
        if ((route.request().postData() ?? "").includes("callStaff")) await held;
        await route.fallback();
      });
      await open.click();
      await sheet.locator('[data-testid="call-choice"][data-kind="napkins"]').click();
      await calling(request, false);
      await expect(sheet).toContainText(off, { timeout: 10_000 });
      const refused = page.waitForResponse((answer) => (answer.request().postData() ?? "").includes("callStaff"));
      release();
      await refused;
      await page.waitForTimeout(500);
      await expect(sheet.getByText(off)).toHaveCount(1);
      await expect(sheet.getByTestId("call-failed")).toHaveCount(0);
      // Back on with the sheet still open: the choices return, with no refusal left over from before.
      await calling(request, true);
      await expect(sheet).toContainText(hint, { timeout: 10_000 });
      await expect(sheet.locator('[data-testid="call-choice"][data-kind="napkins"]')).toBeEnabled();
      await expect(sheet.getByTestId("call-failed")).toHaveCount(0);

      // With a call on show as calls go off: the same sentence, and once closed only the call is left.
      await sheet.locator('[data-testid="call-choice"][data-kind="water"]').click();
      await expect(sheet).toHaveCount(0);
      await open.click();
      await calling(request, false);
      await expect(sheet).toContainText(off, { timeout: 10_000 });
      await page.getByTestId("call-sheet-close").click();
      await expect(sheet).toHaveCount(0);
      await expect(page.getByTestId("call-staff-call")).toHaveCount(1);
      await expect(open).toHaveCount(0);
    } finally {
      await calling(request, true);
    }
  });
}

const THIS_OFF = { en: "The shop does not take this call now. Choose another, or ask a member of staff.", zh: "店舖暫時不接受這項呼叫。請選其他項目，或直接問店員。" };

for (const language of ["en", "zh"] as const) {
  test(`a tap on a call the shop has just switched off: the guest is told to choose another, and can (DAN-211, text 26) (${language})`, async ({ page, request }) => {
    await standInStripe(page);
    await ownAddress(page);
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    await page.route(`${cloud}/graphql**`, async (route) => {
      if ((route.request().postData() ?? "").includes('"kind":"water"')) await held;
      await route.fallback();
    });
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto(`/${shop.address}/t/${codes[ONE[language]]}`);
    await expect(page.getByTestId("ordering-for")).toBeVisible();
    await speak(page, language);
    await expect(async () => {
      await page.reload();
      await expect(page.getByTestId("call-staff-open")).toBeVisible({ timeout: 4_000 });
    }).toPass({ timeout: 90_000, intervals: [5_000] });
    const sheet = page.getByTestId("call-sheet");
    const choice = (kind: string) => sheet.locator(`[data-testid="call-choice"][data-kind="${kind}"]`);
    try {
      await page.getByTestId("call-staff-open").click();
      await choice("water").click();
      // The owner switches off water alone, while the tap is on its way.
      await call(request, "mutation { setTableCalls(on: true, kinds: [cutlery, napkins, come_over, bill]) { on } }");
      await expect(choice("water")).toHaveCount(0, { timeout: 10_000 });
      release();
      await expect(sheet.getByTestId("call-failed")).toHaveText(THIS_OFF[language]);
      await expect(sheet).toContainText(language === "en" ? HINT : HINT_ZH);
      await expect.poll(() => spills(page)).toEqual([]);
      if (process.env.DAN_PICTURES) {
        for (const [width, height] of [[320, 568], [390, 844]]) {
          await page.setViewportSize({ width, height });
          await page.waitForTimeout(700);
          await page.screenshot({ path: `${process.env.DAN_PICTURES}/this-call-${width}-${language}.png` });
        }
      }
      // Another can be tapped, and goes.
      await choice("napkins").click();
      await expect(sheet).toHaveCount(0);
      await expect(said(page, "napkins")).toHaveAttribute("data-seen", "false");
    } finally {
      await calling(request, true);
    }
  });
}
