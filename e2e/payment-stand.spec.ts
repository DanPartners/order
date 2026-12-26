import { expect, test, type APIRequestContext, type Page, type Route } from "@playwright/test";
import { toPay } from "./checkout";
import { cardPaid, cloud, cloudShopOn, cloudShopSkip, makeCloudShop, owner, standInStripe, stripeHas, STRIPE_STUB, type CloudShop } from "./cloud-shop";
import { spills } from "./spills";

/**
 * An order's own page asks how the payment stands before it asks for money
 * (DAN-262), on a shop of the spec's own in a local Dan cloud
 * (e2e/cloud-shop.ts). Stripe.js is stood in for: what it answers is
 * `window.stubIntent`; what the cloud's own question to Stripe is answered is
 * `stripeHas`, and the cloud's answer is never made up. The page's clock is
 * moved, and held still where a test says what has not happened yet: only the
 * cloud's 5 seconds between questions is waited for. No real payment.
 * `DAN_PICTURES=<folder>` also saves pictures.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.setTimeout(90_000);

const WORKING = {
  en: "Your bank is still working on this payment. Do not pay again: this page changes by itself when it is done.",
  zh: "銀行仍在處理這筆付款。請勿再次付款，完成後這一頁會自動更新。",
};
const CHECKING = { en: "We are checking your payment. Do not pay again.", zh: "正在核對你的付款，請勿重複付款。" };
const REFUSED = { en: "The payment did not go through. Nothing was charged. Try again.", zh: "付款未能完成，沒有扣款。請再試一次。" };
const UNSURE = {
  en: "We are checking whether this payment went through. Do not pay again: this page updates by itself.",
  zh: "正在確認這次付款是否成功。請勿再次付款，這一頁會自動更新。",
};
const refusal = { status: "requires_payment_method", last_payment_error: { type: "card_error", message: "Your card was declined." } };

let shop: CloudShop;
/** A shop of the spec's own, with a phone number. */
async function openShop(request: APIRequestContext) {
  shop = await makeCloudShop(request, "stand");
  await owner(request, shop.token, "mutation($p: ShopPatch!) { updateShop(patch: $p) { __typename } }", { p: { phone: "020 7946 0018" } });
}
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  await openShop(request);
  await request.dispose();
});

let placedSoFar = 0;
/** A card order that waits to be paid, placed as the site places it. */
async function place(request: APIRequestContext): Promise<string> {
  const n = ++placedSoFar;
  // The cloud keeps at most 30 orders of a shop waiting to be paid: before that another shop is opened.
  if (n % 25 === 0) await openShop(request);
  const placed = await request.post(`${cloud}/graphql?shop=${shop.address}`, {
    // An address of its own for each: the cloud takes only so many orders from one.
    headers: { origin: "http://localhost:3001", "do-connecting-ip": `10.114.${Math.floor(Math.random() * 250)}.${n}` },
    data: {
      query: "mutation($i: PlaceOrderInput!) { placeOrder(input: $i) { token } }",
      variables: { i: { customerName: "Mei Chan", phone: `07700 9${String(Date.now() + n).slice(-5)}`, notes: "", lines: [{ number: 81, qty: 1 }], payWith: "card", allergensConfirmed: true, table: null } },
    },
  });
  const answer = (await placed.json()) as { data?: { placeOrder: { token: string } }; errors?: unknown };
  expect(answer.errors, JSON.stringify(answer.errors)).toBeUndefined();
  return answer.data!.placeOrder.token;
}

type Stub = { opened: unknown[]; asked: string[]; confirms: string[]; made: unknown[]; updates: unknown[]; decline: string | null; declineType: string | null; hold: boolean; reject: boolean };
const seen = (page: Page) => page.evaluate(() => (window as unknown as { stubStripe?: Stub }).stubStripe ?? { opened: [], asked: [], confirms: [], made: [], updates: [], decline: null, declineType: null, hold: false, reject: false });
const asked = async (page: Page) => (await seen(page)).asked.length;
/** What Stripe answers from now on, and after a reload where `keep` is given. */
const stripeSays = (page: Page, intent: unknown) => page.evaluate((said) => void ((window as unknown as { stubIntent: unknown }).stubIntent = said), intent);

/** The order's page on a phone, with Stripe answering `intent` from the first question, after a reload too. */
async function open(page: Page, token: string, intent?: unknown) {
  await standInStripe(page);
  if (intent !== undefined) await page.addInitScript((said) => void ((window as unknown as { stubIntent: unknown }).stubIntent = said), intent);
  await page.clock.install();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/${shop.address}/order/${token}`);
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
}

const speak = (page: Page, language: "en" | "zh") => page.getByRole("button", { name: language === "en" ? "EN" : "中文", exact: true }).click();

/** Nothing on the page asks for money or takes it. */
async function noWayToPay(page: Page) {
  await expect(page.getByTestId("card-payment")).toHaveCount(0);
  await expect(page.getByTestId("pay-button")).toHaveCount(0);
  await expect(page.getByTestId("stub-card-form")).toHaveCount(0);
  // "Pay another way" asks for no money (DAN-211, text 05).
  await expect(page.getByRole("button", { name: /^(Pay(?! another way)|付款)/ })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /^(Pay|付款)$/ })).toHaveCount(0);
}

/** The form is not there to be used: no way to pay is on the page but what takes no press. */
async function noWayToPayButTheWords(page: Page) {
  await expect(page.getByTestId("stub-card-form")).toHaveCount(0);
  for (const button of await page.getByTestId("pay-button").all()) await expect(button).toBeDisabled();
}

/** Pictures of the page as it is, on two phones and in both languages, where asked for: nothing runs out. */
async function looked(page: Page, state: string) {
  for (const [width, height] of [[390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    for (const language of ["zh", "en"] as const) {
      await speak(page, language);
      await page.clock.runFor(1_000);
      await expect.poll(() => spills(page), { message: `${state}, ${width}px wide, in ${language}`, timeout: 6_000 }).toEqual([]);
      if (process.env.DAN_PICTURES) await page.screenshot({ path: `${process.env.DAN_PICTURES}/${state}-${width}-${language}.png` });
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
}

/** Puts the page in the background, or brings it back, as another app or tab does. */
const view = (page: Page, state: "hidden" | "visible") =>
  page.evaluate((to) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => to });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);

test("the bank still working: no form and the words, asked again every 10 seconds, then paid", async ({ page, request }) => {
  await open(page, await place(request), { status: "processing" });
  const words = page.getByTestId("payment-working");
  await expect(words).toHaveText(WORKING.en);
  await noWayToPay(page);
  await looked(page, "bank-working");
  await speak(page, "zh");
  await expect(words).toHaveText(WORKING.zh);
  await speak(page, "en");

  const before = await asked(page);
  await page.clock.runFor(10_000);
  await expect.poll(() => asked(page)).toBe(before + 1);
  await expect(words).toBeVisible();
  // In the background nothing is asked. Back again, once, at once.
  await view(page, "hidden");
  await page.clock.runFor(35_000);
  expect(await asked(page)).toBe(before + 1);
  await view(page, "visible");
  await expect.poll(() => asked(page)).toBe(before + 2);

  await stripeSays(page, { status: "succeeded" });
  await page.clock.runFor(10_000);
  await expect(page.getByTestId("payment-checking")).toHaveText(CHECKING.en);
  await noWayToPay(page);
  // Paid: Stripe is not asked on a timer any more.
  const after = await asked(page);
  await page.clock.runFor(30_000);
  expect(await asked(page)).toBe(after);
});

test("the bank still working, then refusing: the form comes back under the words for a refused payment", async ({ page, request }) => {
  await open(page, await place(request), { status: "processing" });
  await expect(page.getByTestId("payment-working")).toBeVisible();
  await noWayToPay(page);
  await stripeSays(page, refusal);
  await page.clock.runFor(10_000);
  await expect(page.getByTestId("payment-refused")).toHaveText(REFUSED.en);
  await expect(page.getByTestId("pay-button")).toBeEnabled();
  await expect(page.getByTestId("payment-working")).toHaveCount(0);
});

test("paid, and the shop's word is late: no form and the words, and the order appears with no reload", async ({ page, request }) => {
  // The live channel says nothing, so the order comes by asking (DAN-259).
  await page.routeWebSocket(/\/graphql\/ws/, () => undefined);
  const token = await place(request);
  await open(page, token, { status: "succeeded" });
  const words = page.getByTestId("payment-checking");
  await expect(words).toHaveText(CHECKING.en);
  await noWayToPay(page);
  await looked(page, "checking");
  await speak(page, "zh");
  await expect(words).toHaveText(CHECKING.zh);
  await speak(page, "en");
  await cardPaid(request, shop);
  await page.clock.runFor(7_000);
  await expect(page.getByTestId("order-status")).toHaveAttribute("data-status", "new", { timeout: 15_000 });
  await expect(page.getByTestId("order-number")).toHaveText(/#\d+/);
  await expect(words).toHaveCount(0);
});

/** When the page asked the shop for the order, on its own clock. */
const askedShop = (page: Page) => page.evaluate(() => (window as unknown as { askedShop: number[] }).askedShop);

test("paid, with the live channel open and Stripe's notice late: the shop is asked every 6 seconds until it has the order", async ({ page, request }) => {
  await page.addInitScript(() => {
    const times: number[] = [];
    const real = window.fetch;
    Object.assign(window, {
      askedShop: times,
      fetch: (input: RequestInfo | URL, init?: RequestInit) => {
        if (typeof init?.body === "string" && init.body.includes("query Order(")) times.push(performance.now());
        return real(input, init);
      },
    });
  });
  await open(page, await place(request), { status: "succeeded" });
  await expect(page.getByTestId("payment-checking")).toHaveText(CHECKING.en);
  const first = (await askedShop(page)).length;
  const moved = async () => {
    await page.clock.runFor(1_000);
    return (await askedShop(page)).length;
  };
  await expect.poll(moved, { intervals: [300], timeout: 30_000 }).toBeGreaterThanOrEqual(first + 3);
  const times = (await askedShop(page)).slice(first);
  // Every 6 seconds: not the 10 of a live channel that is not open.
  for (let i = 1; i < times.length; i++) {
    expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(5_900);
    expect(times[i] - times[i - 1]).toBeLessThan(9_000);
  }
  await noWayToPay(page);
  await cardPaid(request, shop);
  await expect(page.getByTestId("order-status")).toHaveAttribute("data-status", "new", { timeout: 15_000 });
  await expect(page.getByTestId("payment-checking")).toHaveCount(0);
});

test("refused or given up at the bank: the words above the form, and there after a reload, on a second phone too", async ({ page, request, browser }) => {
  const token = await place(request);
  await open(page, token, refusal);
  const words = page.getByTestId("payment-refused");
  await expect(words).toHaveText(REFUSED.en);
  await expect(page.getByTestId("pay-button")).toBeEnabled();
  const above = async () => {
    const [said, form] = [(await words.boundingBox())!, (await page.getByTestId("card-payment").boundingBox())!];
    return form.y - (said.y + said.height);
  };
  await expect.poll(above).toBeGreaterThanOrEqual(0);
  await looked(page, "refused");
  await speak(page, "zh");
  await expect(words).toHaveText(REFUSED.zh);
  await speak(page, "en");
  await page.reload();
  await expect(words).toHaveText(REFUSED.en);

  const second = await (await browser.newContext({ baseURL: new URL(page.url()).origin })).newPage();
  await open(second, token, refusal);
  await expect(second.getByTestId("payment-refused")).toHaveText(REFUSED.en);
  await second.context().close();
});

test("nobody has tried yet, or there is more to do: the form, and no words", async ({ page, request }) => {
  const token = await place(request);
  await open(page, token);
  await expect(page.getByTestId("pay-button")).toBeEnabled();
  await expect.poll(() => asked(page)).toBe(1);
  await expect(page.getByTestId("payment-refused")).toHaveCount(0);
  // Not in a loop.
  await page.clock.runFor(60_000);
  expect(await asked(page)).toBe(1);
  // Back from another app: asked again, and the form that stands keeps what is typed.
  const number = page.getByLabel("Stand-in card number");
  await number.fill("4242");
  await stripeSays(page, { status: "requires_action" });
  await view(page, "hidden");
  await view(page, "visible");
  await expect.poll(() => asked(page)).toBe(2);
  await expect(number).toHaveValue("4242");
  await expect(page.getByTestId("payment-refused")).toHaveCount(0);
  // Back again, and the bank has it now: the form goes.
  await stripeSays(page, { status: "processing" });
  await view(page, "hidden");
  await view(page, "visible");
  await expect(page.getByTestId("payment-working")).toBeVisible();
  await noWayToPay(page);
});

test("Stripe does not answer the question: the form is drawn as before, after 8 seconds or at its error", async ({ page, request }) => {
  const stripe = await silentStripe(page);
  await page.addInitScript(() => void ((window as unknown as { stubIntent: unknown }).stubIntent = "never"));
  await openBare(page, await place(request), { still: true });
  await expect.poll(() => stripe.held.length).toBe(1);
  await stripe.come();
  await expect.poll(() => asked(page)).toBe(1);
  await noWayToPay(page);
  await page.clock.runFor(7_000);
  await expect(page.getByTestId("card-payment")).toHaveCount(0);
  await page.clock.runFor(1_500);
  // Let go: the form is drawn through waits of the page's own.
  await page.clock.resume();
  await expect(page.getByTestId("pay-button")).toBeEnabled();
  await expect(page.getByTestId("payment-refused")).toHaveCount(0);

  await page.unroute("https://js.stripe.com/**");
  await standInStripe(page);
  await page.addInitScript(() => void ((window as unknown as { stubIntent: unknown }).stubIntent = "error"));
  // At its error: the form comes with less than the 8 seconds gone on the page's own clock, however slow the machine is.
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);
  await page.reload();
  const button = page.getByTestId("pay-button");
  let moved = 0;
  await expect
    .poll(
      async () => {
        if (moved < 6_000) {
          await page.clock.runFor(500);
          moved += 500;
        }
        return (await button.count()) > 0 && (await button.isEnabled());
      },
      { timeout: 30_000, intervals: [500] },
    )
    .toBe(true);
});

/** The page open with its question held, past the 8 seconds: the form is there, with part of a card typed. */
async function formWhileWaiting(page: Page, token: string) {
  await open(page, token, "held");
  await expect.poll(() => asked(page)).toBe(1);
  await page.clock.runFor(9_000);
  await expect(page.getByTestId("pay-button")).toBeEnabled();
  await page.getByLabel("Stand-in card number").fill("4242");
  await page.clock.runFor(3_000);
}

for (const { name, status, shows, words } of [
  { name: "still with the bank", status: "processing", shows: "payment-working", words: WORKING.en },
  { name: "made", status: "succeeded", shows: "payment-checking", words: CHECKING.en },
]) {
  test(`an answer that comes after 12 seconds is heard, ${name}: the form gives way, a card half typed too`, async ({ page, request }) => {
    await formWhileWaiting(page, await place(request));
    await answers(page, { status });
    await expect(page.getByTestId(shows)).toHaveText(words);
    await noWayToPay(page);
  });
}

test("a late answer that says nothing of money leaves the form and what is typed, and one to an older question is not heard", async ({ page, request }) => {
  const token = await place(request);
  await formWhileWaiting(page, token);
  await answers(page, refusal);
  await page.clock.runFor(1_000);
  await expect(page.getByLabel("Stand-in card number")).toHaveValue("4242");
  await expect(page.getByTestId("payment-refused")).toHaveCount(0);

  // Asked again on return, and answered: what the first question says after that is old.
  await page.reload();
  await expect.poll(() => asked(page)).toBe(1);
  await page.clock.runFor(9_000);
  await expect(page.getByTestId("pay-button")).toBeEnabled();
  await stripeSays(page, { status: "requires_action" });
  await view(page, "hidden");
  await view(page, "visible");
  await expect.poll(() => asked(page)).toBe(2);
  await page.clock.runFor(1_000);
  await answers(page, { status: "processing" });
  await page.clock.runFor(1_000);
  await expect(page.getByTestId("payment-working")).toHaveCount(0);
  await expect(page.getByTestId("pay-button")).toBeEnabled();
});

/** Pay, with the card not filled in: Stripe says so, and tries nothing. */
async function payUnfinished(page: Page) {
  await tries(page, { decline: "Your card number is incomplete.", declineType: "validation_error" });
  await page.getByTestId("pay-button").click();
  await expect(page.getByTestId("card-payment").getByText("Your card number is incomplete.")).toBeVisible();
}

for (const { name, status, shows, words } of [
  { name: "still with the bank", status: "processing", shows: "payment-working", words: WORKING.en },
  { name: "made", status: "succeeded", shows: "payment-checking", words: CHECKING.en },
]) {
  test(`Pay pressed on a card half typed, before a late answer says the payment is ${name}: the form still gives way`, async ({ page, request }) => {
    await formWhileWaiting(page, await place(request));
    await payUnfinished(page);
    await answers(page, { status });
    await expect(page.getByTestId(shows)).toHaveText(words);
    await noWayToPay(page);
  });

  test(`Pay pressed on a card half typed, before an answer in good time says the payment is ${name}: the form still gives way`, async ({ page, request }) => {
    await open(page, await place(request));
    await expect(page.getByTestId("pay-button")).toBeEnabled();
    await stripeSays(page, "held");
    const before = await asked(page);
    await view(page, "hidden");
    await view(page, "visible");
    await expect.poll(() => asked(page)).toBe(before + 1);
    await payUnfinished(page);
    await answers(page, { status });
    await expect(page.getByTestId(shows)).toHaveText(words);
    await noWayToPay(page);
  });
}

test("a line slower than the next question is still heard, while no later question has been answered", async ({ page, request }) => {
  await open(page, await place(request), { status: "processing" });
  await expect(page.getByTestId("payment-working")).toBeVisible();
  await stripeSays(page, "held");
  const before = await asked(page);
  await page.clock.runFor(10_000);
  await expect.poll(() => asked(page)).toBe(before + 1);
  await page.evaluate(() => {
    const stub = (window as unknown as { stubStripe: { answer: unknown; earlier: unknown } }).stubStripe;
    stub.earlier = stub.answer;
  });
  // Given up on after 8 seconds, and asked again 10 seconds later.
  await page.clock.runFor(18_500);
  await expect.poll(() => asked(page)).toBe(before + 2);
  await page.evaluate((said) => (window as unknown as { stubStripe: { earlier: (intent: unknown) => void } }).stubStripe.earlier(said), refusal);
  await expect(page.getByTestId("payment-refused")).toHaveText(REFUSED.en);
  await expect(page.getByTestId("pay-button")).toBeEnabled();
});

test("after a fault of the line, an answer that takes more than 8 seconds is still heard", async ({ page, request }) => {
  await open(page, await place(request));
  await expect(page.getByTestId("pay-button")).toBeEnabled();
  await stripeSays(page, "held");
  await tries(page, { decline: "stood in for", declineType: "api_error" });
  await page.getByTestId("pay-button").click();
  await expect(page.getByTestId("payment-unsure")).toBeVisible();
  await page.clock.runFor(9_000);
  await answers(page, { status: "requires_payment_method" });
  await expect(page.getByTestId("payment-refused")).toHaveText(REFUSED.en);
  await expect(page.getByTestId("pay-button")).toBeEnabled();
});

test("ten questions are put to one Stripe, which the form uses too", async ({ page, request }) => {
  await open(page, await place(request), { status: "processing" });
  await expect(page.getByTestId("payment-working")).toBeVisible();
  for (let n = 2; n <= 10; n++) {
    await page.clock.runFor(10_000);
    await expect.poll(() => asked(page)).toBe(n);
  }
  await stripeSays(page, refusal);
  await page.clock.runFor(10_000);
  await expect(page.getByTestId("pay-button")).toBeEnabled();
  expect((await seen(page)).opened).toHaveLength(1);
});

test("Pay pressed on a payment the bank already has: Stripe's sentence is not shown, and the page asks again", async ({ page, request }) => {
  await open(page, await place(request));
  await expect(page.getByTestId("pay-button")).toBeEnabled();
  await page.evaluate(() => {
    const stub = (window as unknown as { stubStripe: { decline: string; declineType: string } }).stubStripe;
    stub.decline = "You cannot confirm this PaymentIntent because it has a status of processing.";
    stub.declineType = "invalid_request_error";
  });
  // A card's refusal keeps Stripe's own words.
  await stripeSays(page, { status: "processing" });
  await page.getByTestId("pay-button").click();
  await expect(page.getByTestId("payment-working")).toHaveText(WORKING.en);
  await expect(page.getByText("PaymentIntent")).toHaveCount(0);
  await noWayToPay(page);
});

test("a card's own refusal is said in Stripe's words, any other fault in the page's", async ({ page, request }) => {
  await open(page, await place(request));
  const pay = page.getByTestId("pay-button");
  await expect(pay).toBeEnabled();
  const decline = (words: string, type: string) =>
    page.evaluate(([said, kind]) => Object.assign((window as unknown as { stubStripe: object }).stubStripe, { decline: said, declineType: kind }), [words, type]);
  await decline("Your card was declined.", "card_error");
  await pay.click();
  await expect(page.getByRole("alert").filter({ hasText: "Your card was declined." })).toBeVisible();
  await decline("Something only Stripe's makers would say.", "api_error");
  await stripeSays(page, "error");
  await pay.click();
  await expect(page.getByTestId("payment-unsure")).toHaveText(UNSURE.en);
  await expect(page.getByText("Something only Stripe")).toHaveCount(0);
});

/** Sets how the stand-in takes the next tries. */
const tries = (page: Page, how: Partial<Stub>) => page.evaluate((said) => void Object.assign((window as unknown as { stubStripe: object }).stubStripe, said), how);
const release = (page: Page) => page.evaluate(() => (window as unknown as { stubStripe: { release: () => void } }).stubStripe.release());
/** The question that was held is answered now. */
const answers = (page: Page, intent: unknown) =>
  page.evaluate((said) => (window as unknown as { stubStripe: { answer: (intent: unknown) => void } }).stubStripe.answer(said), intent);
/** Nowhere does the page say that no money moved. */
const nothingSaidCharged = (page: Page) => expect(page.getByText(/Nothing was charged|沒有扣款/)).toHaveCount(0);

for (const way of ["the Pay button", "the wallet"]) {
  test(`an older refusal does not stand over a payment started with ${way}`, async ({ page, request }) => {
    if (way === "the wallet") await page.addInitScript(() => void ((window as unknown as { stubWallet: boolean }).stubWallet = true));
    await open(page, await place(request), refusal);
    await expect(page.getByTestId("payment-refused")).toBeVisible();
    await expect(page.getByTestId("pay-button")).toBeEnabled();
    await tries(page, { hold: true });
    if (way === "the wallet") await page.getByTestId("wallet-buttons").getByRole("button").click();
    else await page.getByTestId("pay-button").click();
    await expect.poll(async () => (await seen(page)).confirms.length).toBe(1);
    await expect(page.getByTestId("payment-refused")).toHaveCount(0);
    await nothingSaidCharged(page);
    // Back from the bank's own app while it turns: the old refusal Stripe still has is not said again.
    const before = await asked(page);
    await view(page, "hidden");
    await view(page, "visible");
    await expect.poll(() => asked(page)).toBe(before + 1);
    await page.clock.runFor(1_000);
    await expect(page.getByTestId("payment-refused")).toHaveCount(0);
    await stripeSays(page, { status: "succeeded" });
    await release(page);
    await expect(page.getByTestId("payment-checking")).toHaveText(CHECKING.en);
    await noWayToPay(page);
  });
}

test("a question put while a payment was on its way, answered after it, does not bring the old refusal back", async ({ page, request }) => {
  await open(page, await place(request), refusal);
  await expect(page.getByTestId("pay-button")).toBeEnabled();
  await tries(page, { hold: true });
  await page.getByTestId("pay-button").click();
  await expect.poll(async () => (await seen(page)).confirms.length).toBe(1);
  // Asked as the customer comes back from the bank's own check, and still out when the payment goes through.
  await stripeSays(page, "held");
  const before = await asked(page);
  await view(page, "hidden");
  await view(page, "visible");
  await expect.poll(() => asked(page)).toBe(before + 1);
  await stripeSays(page, "error");
  await release(page);
  // It answers with the payment as it was before this try.
  await answers(page, refusal);
  await expect.poll(() => asked(page), { message: "asked again after the try" }).toBe(before + 2);
  await page.clock.runFor(1_000);
  await expect(page.getByTestId("payment-refused")).toHaveCount(0);
  await nothingSaidCharged(page);
});

test("Pay meets a fault of the line and Stripe cannot be asked: being checked, no form, asked every 10 seconds and on return", async ({ page, request }) => {
  await open(page, await place(request), refusal);
  await expect(page.getByTestId("pay-button")).toBeEnabled();
  await stripeSays(page, "error");
  // Nor can the cloud ask Stripe.
  await stripeHas(request, shop, "down");
  await tries(page, { decline: "An error occurred with our connection to Stripe.", declineType: "api_connection_error" });
  const before = await asked(page);
  await page.getByTestId("pay-button").click();
  const words = page.getByTestId("payment-unsure");
  await expect(words).toHaveText(UNSURE.en);
  await expect.poll(() => asked(page), { message: "asked at once" }).toBe(before + 1);
  await noWayToPay(page);
  await nothingSaidCharged(page);
  await looked(page, "fix1-unsure");
  await speak(page, "zh");
  await expect(words).toHaveText(UNSURE.zh);
  await speak(page, "en");
  const then = await asked(page);
  await page.clock.runFor(10_000);
  await expect.poll(() => asked(page)).toBe(then + 1);
  await view(page, "hidden");
  await page.clock.runFor(35_000);
  expect(await asked(page)).toBe(then + 1);
  await view(page, "visible");
  await expect.poll(() => asked(page)).toBe(then + 2);
  await expect(words).toBeVisible();
  await noWayToPay(page);
  await nothingSaidCharged(page);
});

const ANSWERS = [
  { name: "still with the bank", answer: { status: "processing" }, shows: "payment-working", form: false },
  { name: "made", answer: { status: "succeeded" }, shows: "payment-checking", form: false },
  { name: "still to be paid", answer: { status: "requires_payment_method" }, shows: "payment-refused", form: true },
  { name: "anything else", answer: { status: "requires_action" }, shows: null, form: true },
];

for (const { name, answer, shows, form } of ANSWERS) {
  test(`after a fault of the line Stripe answers: ${name}`, async ({ page, request }) => {
    await open(page, await place(request), refusal);
    await expect(page.getByTestId("pay-button")).toBeEnabled();
    await stripeSays(page, "error");
    await tries(page, { decline: "stood in for", declineType: "api_error" });
    await page.getByTestId("pay-button").click();
    await expect(page.getByTestId("payment-unsure")).toBeVisible();
    await stripeSays(page, answer);
    await page.clock.runFor(10_000);
    if (shows) await expect(page.getByTestId(shows)).toBeVisible();
    await expect(page.getByTestId("payment-unsure")).toHaveCount(0);
    if (form) await expect(page.getByTestId("pay-button")).toBeEnabled();
    else await noWayToPay(page);
    if (!shows) await expect(page.getByTestId("payment-refused")).toHaveCount(0);
  });
}

for (const way of ["the Pay button", "the wallet"]) {
  test(`Stripe's call itself failing, from ${way}: the payment is being checked`, async ({ page, request }) => {
    if (way === "the wallet") await page.addInitScript(() => void ((window as unknown as { stubWallet: boolean }).stubWallet = true));
    await open(page, await place(request));
    await expect(page.getByTestId("pay-button")).toBeEnabled();
    await stripeSays(page, "error");
    await tries(page, { reject: true });
    if (way === "the wallet") await page.getByTestId("wallet-buttons").getByRole("button").click();
    else await page.getByTestId("pay-button").click();
    await expect(page.getByTestId("payment-unsure")).toHaveText(UNSURE.en);
    await noWayToPay(page);
  });
}

test("a payment made here: the form gives way to the checking words", async ({ page, request }) => {
  await open(page, await place(request));
  await expect(page.getByTestId("pay-button")).toBeEnabled();
  await stripeSays(page, { status: "succeeded" });
  await page.getByTestId("pay-button").click();
  await expect(page.getByTestId("payment-checking")).toHaveText(CHECKING.en);
  await noWayToPay(page);
  expect((await seen(page)).confirms).toHaveLength(1);
});

const FAILED = { en: "The payment form did not load. Check your connection and try again.", zh: "付款表格未能載入。請檢查網絡，然後再試一次。" };

/** Stripe's script as a bad line leaves it: every request for it waits, until the test lets one through. */
async function silentStripe(page: Page) {
  const held: Route[] = [];
  await page.route("https://js.stripe.com/**", (route) => void held.push(route));
  return {
    held,
    come: (at = held.length - 1) => held[at].fulfill({ contentType: "application/javascript", body: STRIPE_STUB }),
  };
}

/**
 * The order's page where Stripe is the test's own to answer for: not waited for to have loaded, as a script may never.
 * `still`: the page's clock is held from the start, and moves only as the test moves it.
 */
async function openBare(page: Page, token: string, { still = false } = {}) {
  await page.clock.install();
  if (still) await page.clock.pauseAt(Date.now() + 1_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/${shop.address}/order/${token}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("order-status")).toBeVisible({ timeout: 15_000 });
}

/** A mark the page loses when it is loaded again. */
const mark = (page: Page) => page.evaluate(() => void ((window as unknown as { sameLoad: boolean }).sameLoad = true));
const marked = (page: Page) => page.evaluate(() => Boolean((window as unknown as { sameLoad?: boolean }).sameLoad));
const loading = (page: Page) => page.getByText("Loading the payment form…");
const scripts = (page: Page) => page.evaluate(() => [...document.querySelectorAll('script[src^="https://js.stripe.com/"]')].map((tag) => (tag as HTMLScriptElement).src));

test("the form that never comes: the words after 15 seconds, and Try again loads the page again, which asks before any form", async ({ page, request }) => {
  const stripe = await silentStripe(page);
  await openBare(page, await place(request), { still: true });
  await expect.poll(() => stripe.held.length).toBe(1);
  await page.clock.runFor(14_000);
  const words = page.getByTestId("stripe-failed");
  await expect(words).toHaveCount(0);
  await page.clock.runFor(1_500);
  await expect(words).toContainText(FAILED.en);
  await expect(page.getByTestId("card-payment")).toHaveCount(0);
  await page.clock.resume();
  await looked(page, "fix1-form-failed");
  await speak(page, "zh");
  await expect(words).toContainText(FAILED.zh);
  await speak(page, "en");
  expect(await scripts(page)).toHaveLength(1);
  await page.addInitScript(() => void ((window as unknown as { stubIntent: unknown }).stubIntent = { status: "processing" }));
  await mark(page);
  await words.getByRole("button", { name: "Try again" }).click();
  await expect.poll(() => stripe.held.length, { message: "the page is loaded again, and its script asked for" }).toBe(2);
  expect(await marked(page)).toBe(false);
  expect(stripe.held[1].request().url()).not.toContain("again");
  await expect(page.getByTestId("card-payment")).toHaveCount(0);
  await stripe.come(1);
  await expect(page.getByTestId("payment-working")).toHaveText(WORKING.en);
  await noWayToPay(page);
  expect(await asked(page)).toBe(1);
});

test("the 15 seconds count once on the order's page: a script that comes late does not start them anew", async ({ page, request }) => {
  const stripe = await silentStripe(page);
  await page.addInitScript(() => void Object.assign(window as object, { stubSilent: true, stubIntent: "never" }));
  await openBare(page, await place(request));
  await expect.poll(() => stripe.held.length).toBe(1);
  await page.clock.runFor(10_000);
  await stripe.come(0);
  await expect.poll(() => asked(page)).toBe(1);
  const words = page.getByTestId("stripe-failed");
  await expect(words).toHaveCount(0);
  // 16 seconds from the start, 6 from the script: the question is not yet given up, nor the form ready.
  await page.clock.runFor(6_000);
  await expect(words).toContainText(FAILED.en);
  // The form is drawn when the question is given up, and shown when it comes: the words go.
  await page.clock.runFor(3_000);
  await expect(page.getByTestId("card-payment")).toBeVisible();
  await expect(words).toContainText(FAILED.en);
  await page.evaluate(() => (window as unknown as { stubStripe: { arrive: () => void } }).stubStripe.arrive());
  await expect(page.getByTestId("pay-button")).toBeEnabled();
  await expect(words).toHaveCount(0);
});

test("a page opened out of sight counts its 15 seconds from when it is first looked at", async ({ page, request }) => {
  const stripe = await silentStripe(page);
  await page.addInitScript(() => Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }));
  await openBare(page, await place(request), { still: true });
  await page.clock.runFor(30_000);
  const words = page.getByTestId("stripe-failed");
  await expect(words).toHaveCount(0);
  await expect(loading(page)).toBeVisible();
  expect(stripe.held).toHaveLength(0);
  await view(page, "visible");
  await expect.poll(() => stripe.held.length).toBe(1);
  await page.clock.runFor(14_000);
  await expect(words).toHaveCount(0);
  await page.clock.runFor(1_500);
  await expect(words).toContainText(FAILED.en);
});

test("the form that comes after all is shown and the words go, unless the payment is made by then", async ({ page, request }) => {
  const stripe = await silentStripe(page);
  await openBare(page, await place(request));
  await expect.poll(() => stripe.held.length).toBe(1);
  await page.clock.runFor(16_000);
  await expect(page.getByTestId("stripe-failed")).toBeVisible();
  await stripe.come(0);
  await expect(page.getByTestId("pay-button")).toBeEnabled({ timeout: 10_000 });
  await expect(page.getByTestId("stripe-failed")).toHaveCount(0);

  // Paid meanwhile: the question is asked once the script is there, and no form is drawn.
  await page.addInitScript(() => void ((window as unknown as { stubIntent: unknown }).stubIntent = { status: "succeeded" }));
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect.poll(() => stripe.held.length).toBe(2);
  await page.clock.runFor(16_000);
  await expect(page.getByTestId("stripe-failed")).toBeVisible();
  await stripe.come(1);
  await expect(page.getByTestId("payment-checking")).toHaveText(CHECKING.en);
  await noWayToPay(page);
  await expect(page.getByTestId("stripe-failed")).toHaveCount(0);
});

test("a blocked line is told on the order's page at once, and Try again brings the form", async ({ page, request }) => {
  let up = false;
  await page.route("https://js.stripe.com/**", (route) => (up ? route.fulfill({ contentType: "application/javascript", body: STRIPE_STUB }) : route.abort()));
  await openBare(page, await place(request));
  // No time is moved: nothing here waits for the 15 seconds.
  await expect(page.getByTestId("stripe-failed")).toContainText(FAILED.en, { timeout: 10_000 });
  await noWayToPayButTheWords(page);
  up = true;
  await page.getByTestId("stripe-failed").getByRole("button").click();
  await expect(page.getByTestId("pay-button")).toBeEnabled({ timeout: 10_000 });
  await expect(page.getByTestId("stripe-failed")).toHaveCount(0);
});

test("Stripe's script fails while the bank has the payment: no form, and Try again asks how it stands first", async ({ page, request }) => {
  let up = false;
  await page.route("https://js.stripe.com/**", (route) => (up ? route.fulfill({ contentType: "application/javascript", body: STRIPE_STUB }) : route.abort()));
  await page.addInitScript(() => void ((window as unknown as { stubIntent: unknown }).stubIntent = { status: "processing" }));
  await openBare(page, await place(request));
  const words = page.getByTestId("stripe-failed");
  await expect(words).toContainText(FAILED.en, { timeout: 10_000 });
  await expect(page.getByTestId("card-payment")).toHaveCount(0);
  await expect(page.getByTestId("pay-button")).toHaveCount(0);
  // Pressed with the line still blocked: said again, and still no form.
  await words.getByRole("button", { name: "Try again" }).click();
  await expect(words).toContainText(FAILED.en, { timeout: 10_000 });
  await expect(page.getByTestId("card-payment")).toHaveCount(0);

  // Whether a form was ever there, however briefly.
  await page.evaluate(() => {
    const seen = window as unknown as { sawForm: boolean };
    seen.sawForm = false;
    new MutationObserver(() => void (seen.sawForm ||= Boolean(document.querySelector('[data-testid="card-payment"]')))).observe(document.body, { childList: true, subtree: true });
  });
  up = true;
  await words.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("payment-working")).toHaveText(WORKING.en, { timeout: 10_000 });
  await noWayToPay(page);
  expect(await asked(page)).toBe(1);
  expect(await page.evaluate(() => (window as unknown as { sawForm: boolean }).sawForm)).toBe(false);
});

test("Stripe's script there and its form silent: the words after 15 seconds, the form if it comes, or anew by Try again", async ({ page, request }) => {
  await page.addInitScript(() => void ((window as unknown as { stubSilent: boolean }).stubSilent = true));
  await open(page, await place(request));
  await expect(page.getByTestId("card-payment")).toBeVisible();
  await page.clock.runFor(16_000);
  const words = page.getByTestId("stripe-failed");
  await expect(words).toContainText(FAILED.en);
  await noWayToPayButTheWords(page);
  await page.evaluate(() => (window as unknown as { stubStripe: { arrive: () => void } }).stubStripe.arrive());
  await expect(page.getByTestId("stub-card-form")).toBeVisible();
  await expect(words).toHaveCount(0);
  await expect(page.getByTestId("pay-button")).toBeEnabled();

  await page.reload();
  await expect(page.getByTestId("card-payment")).toBeVisible();
  await page.clock.runFor(16_000);
  await expect(words).toBeVisible();
  await page.evaluate(() => void ((window as unknown as { stubSilent: boolean }).stubSilent = false));
  await words.getByRole("button").click();
  await expect(page.getByTestId("stub-card-form")).toBeVisible();
  await expect(words).toHaveCount(0);
});

/** Step 3 of the checkout, with one egg fried rice to pay by card. */
async function lastStep(page: Page) {
  const caller = `10.115.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  await page.route(`${cloud}/graphql**`, (route) => route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } }));
  await page.clock.install();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/${shop.address}`);
  await page.getByRole("button", { name: /^Add: 81 / }).click();
  await page.getByTestId("basket-bar").click();
  await toPay(page);
}

test("step 3 on a silent line: the words after 15 seconds, and Try again waits anew for the same request", async ({ page }) => {
  const stripe = await silentStripe(page);
  await lastStep(page);
  await expect.poll(() => stripe.held.length).toBe(1);
  const words = page.getByTestId("stripe-failed");
  await page.clock.runFor(16_000);
  await expect(words).toContainText(FAILED.en);
  await expect(page.getByTestId("send-order")).toBeDisabled();
  await words.getByRole("button").click();
  await expect(words).toHaveCount(0);
  await expect(loading(page)).toBeVisible();
  expect(await scripts(page)).toHaveLength(1);
  expect(stripe.held).toHaveLength(1);
  await page.clock.runFor(16_000);
  await expect(words).toContainText(FAILED.en);
  await words.getByRole("button").click();
  await stripe.come(0);
  await expect(page.getByTestId("stub-card-form")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("send-order")).toBeEnabled();
  expect(stripe.held).toHaveLength(1);
});

test("step 3, a request the browser gives up: said to have failed, and the next Try again asks anew", async ({ page }) => {
  const stripe = await silentStripe(page);
  await lastStep(page);
  await expect.poll(() => stripe.held.length).toBe(1);
  await page.clock.runFor(16_000);
  const words = page.getByTestId("stripe-failed");
  await words.getByRole("button").click();
  await expect(words).toHaveCount(0);
  // Stripe's loader asks once more by itself before it says the script failed.
  await stripe.held[0].abort();
  await expect.poll(() => stripe.held.length).toBe(2);
  await stripe.held[1].abort();
  await expect(words).toContainText(FAILED.en);
  await words.getByRole("button").click();
  await expect.poll(() => stripe.held.length).toBe(3);
  expect(stripe.held[2].request().url()).not.toContain("again");
  await stripe.come(2);
  await expect(page.getByTestId("stub-card-form")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("send-order")).toBeEnabled();
});

test("step 3, the 15 seconds count once: a script that comes late does not start them anew", async ({ page }) => {
  const stripe = await silentStripe(page);
  await page.addInitScript(() => void ((window as unknown as { stubSilent: boolean }).stubSilent = true));
  await lastStep(page);
  await expect.poll(() => stripe.held.length).toBe(1);
  await page.clock.runFor(10_000);
  await stripe.come(0);
  const words = page.getByTestId("stripe-failed");
  await expect(words).toHaveCount(0);
  await page.clock.runFor(6_000);
  await expect(words).toContainText(FAILED.en);
  await page.evaluate(() => (window as unknown as { stubStripe: { arrive: () => void } }).stubStripe.arrive());
  await expect(page.getByTestId("stub-card-form")).toBeVisible();
  await expect(words).toHaveCount(0);
});

for (const where of ["the order's page", "step 3"]) {
  test(`after a blocked line on ${where}, one Try again asks for Stripe's script once, under its own address`, async ({ page, request }) => {
    let up = false;
    const wanted: string[] = [];
    await page.route("https://js.stripe.com/**", (route) => {
      if (!up) return route.abort();
      wanted.push(route.request().url());
      return route.fulfill({ contentType: "application/javascript", body: STRIPE_STUB });
    });
    if (where === "step 3") await lastStep(page);
    else await openBare(page, await place(request));
    const words = page.getByTestId("stripe-failed");
    await expect(words).toContainText(FAILED.en, { timeout: 10_000 });
    up = true;
    await mark(page);
    await words.getByRole("button").click();
    await expect(page.getByTestId("stub-card-form")).toBeVisible({ timeout: 10_000 });
    expect(wanted).toHaveLength(1);
    expect(wanted[0]).not.toContain("again");
    expect(await marked(page), "nothing is loaded again").toBe(true);
  });
}

test("step 3, the form that comes after all is shown and the words go", async ({ page }) => {
  const stripe = await silentStripe(page);
  await lastStep(page);
  await expect.poll(() => stripe.held.length).toBe(1);
  await page.clock.runFor(16_000);
  await expect(page.getByTestId("stripe-failed")).toBeVisible();
  await stripe.come(0);
  await expect(page.getByTestId("stub-card-form")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("stripe-failed")).toHaveCount(0);
  await expect(page.getByTestId("send-order")).toBeEnabled();
});

test("step 3, Stripe's script there and its form silent: the words after 15 seconds, and the form if it comes", async ({ page }) => {
  await standInStripe(page);
  await page.addInitScript(() => void ((window as unknown as { stubSilent: boolean }).stubSilent = true));
  await lastStep(page);
  await page.clock.runFor(16_000);
  await expect(page.getByTestId("stripe-failed")).toContainText(FAILED.en);
  await expect(page.getByTestId("send-order")).toBeDisabled();
  await page.evaluate(() => (window as unknown as { stubStripe: { arrive: () => void } }).stubStripe.arrive());
  await expect(page.getByTestId("stub-card-form")).toBeVisible();
  await expect(page.getByTestId("stripe-failed")).toHaveCount(0);
  await expect(page.getByTestId("send-order")).toBeEnabled();
});

test("a card being typed stays when the language changes and when the shop is read again", async ({ page, request }) => {
  // The shop's menu is about to give way to the next, so the page reads the shop again in half a minute of its clock. The
  // second time it is read, its colour is as before; the third time it is another.
  let reads = 0;
  let colour: string | null = null;
  await page.route(`${cloud}/graphql**`, async (route) => {
    if (!(route.request().postData() ?? "").includes("serving {")) return route.fallback();
    const answer = await route.fetch({ headers: { ...route.request().headers(), origin: "http://localhost:3001" } });
    const body = (await answer.json()) as { data: { shop: { brand: { colour: string | null; logo: string | null } | null }; serving: object } };
    const now = await page.evaluate(() => Date.now());
    reads += 1;
    if (colour) body.data.shop.brand = { colour, logo: null };
    body.data.serving = { menus: [], nothing: false, next: null, changesAt: new Date(now + 30_000).toISOString() };
    await route.fulfill({ response: answer, json: body });
  });
  await open(page, await place(request));
  await expect(page.getByTestId("pay-button")).toBeEnabled();
  const number = page.getByLabel("Stand-in card number");
  await number.fill("4242 4242");
  const made = (await seen(page)).made.length;

  await speak(page, "zh");
  await expect(page.getByTestId("pay-button")).toContainText("立即支付");
  await expect.poll(async () => (await seen(page)).updates).toContainEqual({ locale: "zh-HK" });
  await expect(number).toHaveValue("4242 4242");

  const before = reads;
  await page.clock.runFor(32_000);
  await expect.poll(() => reads).toBeGreaterThan(before);
  await expect(number).toHaveValue("4242 4242");
  // The same colours in a new object: nothing is changed.
  expect((await seen(page)).updates).toHaveLength(1);

  colour = "#1f6f4a";
  const then = reads;
  await page.clock.runFor(32_000);
  await expect.poll(() => reads).toBeGreaterThan(then);
  await expect.poll(async () => JSON.stringify((await seen(page)).updates.at(-1))).toContain("#1f6f4a");
  await expect(number).toHaveValue("4242 4242");
  expect((await seen(page)).made).toHaveLength(made);
  // And it is still the form that pays.
  await speak(page, "en");
  await page.getByTestId("pay-button").click();
  await expect.poll(async () => (await seen(page)).confirms.length).toBe(1);
});

// This shop takes payment at the counter too, so the order can be given up for it (DAN-211, text 05).
const NO_CARD = {
  en: "Card payment is not available right now. Already paid? Do not pay again: this page changes by itself. Not paid? Pay another way, or call the shop.",
  zh: "現在未能用卡付款。如已付款，請勿再次付款，這一頁會自動更新。如未付款，請改用其他付款方式，或致電店舖。",
};
const NO_CARD_NO_PHONE = {
  en: "Card payment is not available right now. Already paid? Do not pay again: this page changes by itself. Not paid? Pay another way.",
  zh: "現在未能用卡付款。如已付款，請勿再次付款，這一頁會自動更新。如未付款，請改用其他付款方式。",
};

// The same, once the cloud has asked Stripe and the payment is neither with the bank nor made (`paymentAtBank` false).
const NOT_CHARGED = {
  en: "Card payment is not available right now. Nothing was charged. Pay another way, or call the shop.",
  zh: "現在未能用卡付款，沒有扣款。請改用其他付款方式，或致電店舖。",
};
const NOT_CHARGED_NO_PHONE = {
  en: "Card payment is not available right now. Nothing was charged. Pay another way.",
  zh: "現在未能用卡付款，沒有扣款。請改用其他付款方式。",
};
const AT_BANK = "Your bank is still working on this payment. It may still go through: wait a moment before you pay again.";

/**
 * The page's clock is moved a second at a time until `shows` is true. The page asks the cloud every 11 seconds of its
 * own clock, and the cloud asks Stripe at most every 5 seconds of the real one.
 */
const moveUntil = (page: Page, shows: () => Promise<boolean>, message: string) =>
  expect
    .poll(
      async () => {
        await page.clock.runFor(1_000);
        return shows();
      },
      { message, timeout: 30_000, intervals: [200] },
    )
    .toBe(true);
const reads = (page: Page, testid: string, words: string) => moveUntil(page, async () => (await page.getByTestId(testid).allTextContents())[0] === words, words);

/**
 * The shop as the cloud answers for one Stripe has paused: with no key to take
 * a card with. From now on unless `shopSays.paused` is turned off, and with no
 * number to call where asked. The menu is about to give way to the next every
 * half minute, so the page reads the shop again as its clock is moved.
 */
async function paused(page: Page, { phone = true, from = true } = {}) {
  const shopSays = { paused: from, reads: 0 };
  await page.route(`${cloud}/graphql**`, async (route) => {
    if (!(route.request().postData() ?? "").includes("serving {")) return route.fallback();
    const answer = await route.fetch({ headers: { ...route.request().headers(), origin: "http://localhost:3001" } });
    // Nothing to answer where the test ended while the shop was being read.
    const read = await Promise.all([answer.json(), page.evaluate(() => Date.now())]).catch(() => null);
    if (!read) return;
    const [body, now] = read as [{ data: { shop: { stripePublishableKey: string | null; stripeAccount: string | null; phone: string }; serving: object } }, number];
    shopSays.reads += 1;
    if (shopSays.paused) Object.assign(body.data.shop, { stripePublishableKey: null, stripeAccount: null });
    if (!phone) body.data.shop.phone = "";
    body.data.serving = { menus: [], nothing: false, next: null, changesAt: new Date(now + 30_000).toISOString() };
    await route.fulfill({ response: answer, json: body });
  });
  return shopSays;
}

for (const phone of [true, false]) {
  test(`a shop that cannot take a card, ${phone ? "with" : "without"} a phone number: the words, "Pay another way" in place of "Start a new order", and no form`, async ({ page, request }) => {
    const token = await place(request);
    await paused(page, { phone });
    await open(page, token);
    const words = page.getByTestId("payment-no_card");
    const said = phone ? NOT_CHARGED : NOT_CHARGED_NO_PHONE;
    await reads(page, "payment-no_card", said.en);
    await noWayToPay(page);
    // Asked again within 5 seconds, the cloud does not ask Stripe and says nothing: that wipes nothing.
    const next = page.waitForResponse((answer) => (answer.request().postData() ?? "").includes("query Order("));
    await view(page, "hidden");
    await view(page, "visible");
    expect(await (await next).json()).toMatchObject({ data: { order: { paymentAtBank: null } } });
    await page.clock.runFor(1_000);
    await expect(words).toHaveText(said.en);
    const again = page.getByTestId("pay-another-way");
    await expect(again).toHaveText("Pay another way");
    await expect(page.getByTestId("new-order")).toHaveCount(0);
    expect((await again.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await looked(page, phone ? "fix1-no-card" : "fix1-no-card-no-phone");
    // On the smallest phone the words and the button are both there without scrolling.
    await page.setViewportSize({ width: 320, height: 568 });
    for (const language of ["zh", "en"] as const) {
      await speak(page, language);
      await expect(words).toHaveText(said[language]);
      await expect(again).toHaveText(language === "en" ? "Pay another way" : "改用其他付款方式");
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect(words).toBeInViewport({ ratio: 1 });
      await expect(again).toBeInViewport({ ratio: 1 });
    }
    await again.click();
    // This phone never had the dishes: they go on the bill from the order, and it comes up on the ways to pay.
    await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "check", { timeout: 15_000 });
    await expect(page.getByTestId("checkout-total")).toHaveText("£3.90");
  });
}

test("Stripe pausing the shop while the page is open: the words take the form's place, and the form comes back", async ({ page, request }) => {
  const token = await place(request);
  const shopSays = await paused(page, { from: false });
  await open(page, token);
  await expect(page.getByTestId("pay-button")).toBeEnabled();
  shopSays.paused = true;
  await page.clock.runFor(32_000);
  await reads(page, "payment-no_card", NOT_CHARGED.en);
  await noWayToPay(page);
  shopSays.paused = false;
  // In steps: a request to the shop is given up after 15 seconds of the page's clock (DAN-211, text 70), which must not
  // run on while the answer is on its way.
  await expect
    .poll(
      async () => {
        await page.clock.runFor(1_000);
        return page.getByTestId("payment-no_card").count();
      },
      { timeout: 30_000, intervals: [200] },
    )
    .toBe(0);
  await expect(page.getByTestId("pay-button")).toBeEnabled();
});

test("a shop paused while the bank is working on the payment: the page still says so, and not that nothing was charged", async ({ page, request }) => {
  const token = await place(request);
  await stripeHas(request, shop, "processing");
  const shopSays = await paused(page, { from: false });
  await open(page, token, { status: "processing" });
  await expect(page.getByTestId("payment-working")).toBeVisible();
  shopSays.paused = true;
  const before = shopSays.reads;
  await page.clock.runFor(32_000);
  await expect.poll(() => shopSays.reads).toBeGreaterThan(before);
  await expect(page.getByTestId("payment-working")).toHaveText(WORKING.en);
  await expect(page.getByTestId("payment-no_card")).toHaveCount(0);
  await noWayToPay(page);
  // The bank says no: the page cannot hear it from Stripe any more, and hears it from the shop.
  await stripeHas(request, shop, "");
  await reads(page, "payment-no_card", NOT_CHARGED.en);
  await expect(page.getByTestId("payment-working")).toHaveCount(0);
  await expect(page.getByTestId("pay-another-way")).toBeVisible();
  await noWayToPay(page);
});

for (const phone of [true, false]) {
  test(`a shop that cannot take a card, ${phone ? "with" : "without"} a phone number, while the cloud cannot ask Stripe either: nothing is claimed, until it can ask`, async ({ page, request }) => {
    const [said, then] = phone ? [NO_CARD, NOT_CHARGED] : [NO_CARD_NO_PHONE, NOT_CHARGED_NO_PHONE];
    const token = await place(request);
    await stripeHas(request, shop, "down");
    await paused(page, { phone });
    await open(page, token);
    await expect(page.getByTestId("payment-no_card")).toHaveText(said.en);
    await page.clock.runFor(12_000);
    await expect(page.getByTestId("payment-no_card")).toHaveText(said.en);
    await nothingSaidCharged(page);
    await stripeHas(request, shop, "");
    await reads(page, "payment-no_card", then.en);
  });
}

test("a shop that cannot take a card while the bank has the payment, by the cloud's word: the words for the bank and no way to pay twice", async ({ page, request }) => {
  const token = await place(request);
  await stripeHas(request, shop, "processing");
  await paused(page);
  await open(page, token);
  await expect(page.getByTestId("payment-working")).toHaveText(WORKING.en);
  await noWayToPay(page);
  await expect(page.getByTestId("pay-another-way")).toHaveCount(0);
  await expect(page.getByTestId("new-order")).toHaveCount(0);
  await expect(page.getByTestId("payment-no_card")).toHaveCount(0);
  await nothingSaidCharged(page);
});

test("the cloud says the bank has it though Stripe told the page it was refused: no form until the cloud says no", async ({ page, request }) => {
  const token = await place(request);
  await stripeHas(request, shop, "processing");
  await open(page, token, refusal);
  await expect(page.getByTestId("payment-working")).toHaveText(WORKING.en);
  await noWayToPay(page);
  await nothingSaidCharged(page);
  await page.clock.runFor(12_000);
  await expect(page.getByTestId("payment-working")).toBeVisible();
  await stripeHas(request, shop, "");
  await moveUntil(page, () => page.getByTestId("payment-refused").isVisible(), "the form again, under the refusal");
  await expect(page.getByTestId("pay-button")).toBeEnabled();
  await expect(page.getByTestId("payment-working")).toHaveCount(0);
});

test("Stripe never answers the page and the cloud says the bank has it: no form", async ({ page, request }) => {
  const token = await place(request);
  await stripeHas(request, shop, "processing");
  await open(page, token, "never");
  await expect(page.getByTestId("payment-working")).toHaveText(WORKING.en);
  await page.clock.runFor(12_000);
  await expect(page.getByTestId("payment-working")).toBeVisible();
  await noWayToPay(page);
});

test("a fault of the line that Stripe never answers the page about: the form comes back once the cloud says no, and not at once", async ({ page, request }) => {
  const token = await place(request);
  await open(page, token, refusal);
  await expect(page.getByTestId("pay-button")).toBeEnabled();
  await stripeSays(page, "error");
  await tries(page, { decline: "An error occurred with our connection to Stripe.", declineType: "api_connection_error" });
  await page.getByTestId("pay-button").click();
  await expect(page.getByTestId("payment-unsure")).toHaveText(UNSURE.en);
  // A "no" from before the try says nothing of it.
  await page.clock.runFor(8_000);
  await expect(page.getByTestId("payment-unsure")).toBeVisible();
  await nothingSaidCharged(page);
  await moveUntil(page, () => page.getByTestId("payment-refused").isVisible(), "the form again, under the words");
  await expect(page.getByTestId("payment-refused")).toHaveText(REFUSED.en);
  await expect(page.getByTestId("pay-button")).toBeEnabled();
  await expect(page.getByTestId("payment-unsure")).toHaveCount(0);
});

test("giving the order up where the page said nothing was charged, and the bank has it after all: said so, until it says no", async ({ page, request }) => {
  const token = await place(request);
  await paused(page);
  await open(page, token);
  await reads(page, "payment-no_card", NOT_CHARGED.en);
  await stripeHas(request, shop, "processing");
  await page.getByTestId("pay-another-way").click();
  await expect(page.getByTestId("payment-working")).toHaveText(AT_BANK);
  await expect(page.getByTestId("pay-another-way")).toHaveCount(0);
  await nothingSaidCharged(page);
  await noWayToPay(page);
  await looked(page, "bank-after-all");
  await stripeHas(request, shop, "");
  await reads(page, "payment-no_card", NOT_CHARGED.en);
  await expect(page.getByTestId("pay-failed")).toHaveCount(0);
});

// The order of the cloud's answers in time (DAN-262): "Nothing was charged" is never said on an answer older than the
// customer's last try. The cloud asks Stripe at most every 5 seconds of the real clock, so each is waited out.
const GATE_MS = 5_500;

/** The next time the page asks for the order, the cloud's answer is kept from it until `release`. */
async function holdOrder(page: Page) {
  let release = () => {};
  const released = new Promise<void>((done) => (release = done));
  let heard: (word: boolean | null) => void = () => {};
  const word = new Promise<boolean | null>((done) => (heard = done));
  let armed = true;
  await page.route(`${cloud}/graphql**`, async (route) => {
    if (!armed || !(route.request().postData() ?? "").includes("query Order(")) return route.fallback();
    armed = false;
    const answer = await route.fetch({ headers: { ...route.request().headers(), origin: "http://localhost:3001" } });
    const body = (await answer.json()) as { data: { order: { paymentAtBank: boolean | null } } };
    heard(body.data.order.paymentAtBank);
    await released;
    await route.fulfill({ response: answer, json: body });
  });
  return { word, release };
}

/** The held answer reaches the page, and the page has had time to draw what it makes of it. */
async function lands(page: Page, release: () => void) {
  const answered = page.waitForResponse((response) => (response.request().postData() ?? "").includes("query Order("));
  release();
  await answered;
  await page.waitForTimeout(500);
}

const comesBack = async (page: Page) => {
  await view(page, "hidden");
  await view(page, "visible");
};

test("a \"no\" the page asked for before a fault, answered after it: still being checked", async ({ page, request }) => {
  const token = await place(request);
  // Nothing said of the bank as the page opens, so that the "no" to come is news to it.
  await stripeHas(request, shop, "down");
  await open(page, token, refusal);
  await expect(page.getByTestId("pay-button")).toBeEnabled();
  await page.waitForTimeout(GATE_MS);
  await stripeHas(request, shop, "");
  const held = await holdOrder(page);
  await comesBack(page);
  expect(await held.word).toBe(false);
  await stripeSays(page, "error");
  await tries(page, { decline: "An error occurred with our connection to Stripe.", declineType: "api_connection_error" });
  await page.getByTestId("pay-button").click();
  await expect(page.getByTestId("payment-unsure")).toHaveText(UNSURE.en);
  await lands(page, held.release);
  await expect(page.getByTestId("payment-unsure")).toBeVisible();
  await expect(page.getByTestId("pay-button")).toHaveCount(0);
  await nothingSaidCharged(page);
});

test("the cloud's \"no\", then Stripe says the bank has it, then the shop is paused: still the bank working", async ({ page, request }) => {
  const token = await place(request);
  const shopSays = await paused(page, { from: false });
  await open(page, token);
  await expect(page.getByTestId("pay-button")).toBeEnabled();
  await page.waitForTimeout(GATE_MS);
  const next = page.waitForResponse((response) => (response.request().postData() ?? "").includes("query Order("));
  await comesBack(page);
  expect(await (await next).json()).toMatchObject({ data: { order: { paymentAtBank: false } } });
  // From here the cloud cannot ask, so nothing newer than that "no" reaches the page.
  await stripeHas(request, shop, "down");
  await stripeSays(page, { status: "processing" });
  await comesBack(page);
  await expect(page.getByTestId("payment-working")).toHaveText(WORKING.en);
  shopSays.paused = true;
  await page.clock.runFor(32_000);
  await expect.poll(() => shopSays.reads).toBeGreaterThan(1);
  await page.clock.runFor(12_000);
  await expect(page.getByTestId("payment-working")).toHaveText(WORKING.en);
  await noWayToPay(page);
  await nothingSaidCharged(page);
});

test("the page's own question, answered \"no\" after a newer word that the bank has it: the newer word stands", async ({ page, request }) => {
  const token = await place(request);
  await stripeHas(request, shop, "down");
  await paused(page);
  await open(page, token);
  await expect(page.getByTestId("payment-no_card")).toBeVisible();
  await page.waitForTimeout(GATE_MS);
  await stripeHas(request, shop, "");
  const held = await holdOrder(page);
  await page.clock.runFor(12_000);
  expect(await held.word).toBe(false);
  await stripeHas(request, shop, "processing");
  await page.waitForTimeout(GATE_MS);
  await comesBack(page);
  await expect(page.getByTestId("payment-working")).toHaveText(WORKING.en);
  await lands(page, held.release);
  await expect(page.getByTestId("payment-working")).toHaveText(WORKING.en);
  await nothingSaidCharged(page);
});
