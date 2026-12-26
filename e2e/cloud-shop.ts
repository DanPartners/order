import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type APIRequestContext, type Page } from "@playwright/test";

/*
 * A shop of its own in a local Dan cloud, for these specs (DAN-95). There is
 * no shop server any more (DAN-94): the owner's own calls go to the cloud.
 * Each spec makes its own shop, as Dan would: an invite from the cloud's
 * command, then joining, then the owner's calls. It gets a few items from
 * Golden Dragon's menu, takes collection orders paid in person or by card,
 * and has Stripe connected through the stand-in (e2e/fake-stripe.mjs) with
 * Dan's deal accepted. Never the real Stripe.
 *
 * What has to run: MongoDB; a Dan cloud on :2290 with its ordering site at
 * http://localhost:3001 (DAN_ORDER_SITE) and its Stripe keys pointed at the
 * stand-in (DAN_STRIPE_API_BASE=http://127.0.0.1:9130, with any sk_, pk_ and
 * whsec_ values); the stand-in (node e2e/fake-stripe.mjs 9130); and this site
 * on :3001 against that cloud, as a production build (playwright.config.ts
 * builds and starts it when nothing answers there). See the README, Tests.
 *
 *   DAN_E2E_CLOUD=http://localhost:2290 DAN_E2E_CLOUD_BIN=…/dan-cloud DAN_E2E_CLOUD_MONGODB_URI=… \
 *   DAN_E2E_CLOUD_DATABASE=… DAN_E2E_FAKE_STRIPE=http://127.0.0.1:9130 \
 *   DAN_E2E_STRIPE_WEBHOOK_SECRET=<the cloud's whsec_> npx playwright test
 */
export const cloud = process.env.DAN_E2E_CLOUD ?? "";
const cloudBin = process.env.DAN_E2E_CLOUD_BIN ?? "";
export const fakeStripe = process.env.DAN_E2E_FAKE_STRIPE ?? "";
export const webhookSecret = process.env.DAN_E2E_STRIPE_WEBHOOK_SECRET ?? "";
/** The stand-in Square (e2e/fake-square.mjs), where the test cloud has one: only e2e/square.spec.ts needs it. */
export const fakeSquare = process.env.DAN_E2E_FAKE_SQUARE ?? "";
export const squareSkip = "Needs a local Dan cloud with the stand-in Square too: see the README, Tests.";
/** The stand-in Resend (e2e/fake-resend.mjs), where the test cloud has one: only e2e/confirmation-email.spec.ts needs it. */
export const fakeResend = process.env.DAN_E2E_FAKE_RESEND ?? "";
export const resendSkip = "Needs a local Dan cloud with the stand-in Resend too: see the README, Tests.";
export const cloudShopOn = Boolean(cloud && cloudBin && fakeStripe && webhookSecret);
export const cloudShopSkip = "Needs a local Dan cloud with the stand-in Stripe: see e2e/cloud-shop.ts.";

const TERMS_VERSION = "e2e-1";
const TERMS_TEXT = `Dan terms for shops (end-to-end tests)
Version ${TERMS_VERSION}

A stand-in for Dan's terms, published only on a local test cloud.
You are the seller and the merchant of record for every order. Card payments go to your Stripe account.
`;

export type CloudShop = { address: string; name: string; token: string; account: string };

/** The cloud's own command, as Dan runs it, on the test database (a shop's plan, say: DAN-67). */
export function cloudCommand(args: string[]): string {
  return execFileSync(cloudBin, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      DAN_MONGODB_URI: process.env.DAN_E2E_CLOUD_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
      DAN_DATABASE: process.env.DAN_E2E_CLOUD_DATABASE ?? "dan_cloud",
      DAN_DASHBOARD_ORIGINS: "http://localhost:3000",
    },
  });
}

/** Publishes the stand-in terms once, so a deal can be accepted and cards go on (DAN-70). */
function ensureTerms(): string {
  // A file of its own each time: two workers can publish at the same moment.
  const file = path.join(os.tmpdir(), `dan-e2e-terms-${process.pid}-${crypto.randomUUID()}.md`);
  fs.writeFileSync(file, TERMS_TEXT);
  try {
    cloudCommand(["terms", "publish", "--version", TERMS_VERSION, "--file", file]);
  } catch (error) {
    // Published before, or by another worker just now (the cloud then answers with an error of its own):
    // all that matters is that these are the terms in force.
    if (!cloudCommand(["terms", "show"]).startsWith(`Terms ${TERMS_VERSION} `)) throw error;
  } finally {
    fs.rmSync(file, { force: true });
  }
  return TERMS_VERSION;
}

/**
 * A made-up caller address for one call the cloud counts by address, such as joining: it lets 20 new shops an hour
 * join from one address, and a whole run makes more. The cloud takes the caller's address from do-connecting-ip
 * (DAN_CLIENT_IP_HEADER's default, DAN-158), so a run never meets a limit meant for one person at one address.
 * On the live cloud App Platform sets that header and a caller cannot.
 */
const ownerAddress = () => `10.${crypto.randomInt(1, 255)}.${crypto.randomInt(1, 255)}.${crypto.randomInt(1, 255)}`;

/** One call to the cloud's one GraphQL address, as the owner when a token is given. */
export async function owner<T>(request: APIRequestContext, token: string | null, query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const answer = await request.post(`${cloud}/graphql`, {
    headers: { "do-connecting-ip": ownerAddress(), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    data: { query, variables },
  });
  const body = (await answer.json()) as { data?: T; errors?: { message: string }[] };
  expect(body.errors, `${query.slice(0, 60)}: ${JSON.stringify(body.errors)}`).toBeUndefined();
  return body.data!;
}

const ITEMS = [
  { number: 1, nameEn: "Crispy aromatic duck (quarter)", nameZh: "香酥鴨（四分一）", pricePence: 1180, allergens: ["gluten", "soya", "sesame"], category: "Appetisers" },
  { number: 2, nameEn: "Mini vegetable spring rolls", nameZh: "迷你菜春卷", pricePence: 420, allergens: ["gluten", "soya"], category: "Appetisers" },
  { number: 81, nameEn: "Egg fried rice", nameZh: "蛋炒飯", pricePence: 390, allergens: ["eggs", "soya", "gluten"], category: "Rice" },
];
const CATEGORIES: Record<string, string> = { Appetisers: "小食", Rice: "飯" };
const way = (inPerson: boolean, card: boolean) => ({ inPerson, card, bankTransfer: false });

/** The ordering settings for one way of service (DAN-89), paid in person or by card. */
export const serving = (service: "collection" | "table") => ({
  till: true, table: service === "table", collection: service === "collection", delivery: false, uberDirect: false, payInPerson: true, stripe: true, bankTransfer: false,
  payments: { table: way(true, true), collection: way(true, true), delivery: way(false, true) },
});

/** Who runs a shop of these specs (DAN-312). A shop today has not always said. */
export const SOLE_TRADER = { kind: "sole_trader", legalName: "Mei Chan", businessAddress: "12 High Street, Reading, RG1 2AB", email: "hello@mei.example", allowed: true };

/** What a customer reads beside the button that places the order at a shop run by `SOLE_TRADER`. */
export const buyingFrom = (shop: CloudShop) => `You are buying from ${SOLE_TRADER.legalName}, trading as ${shop.name}.`;

/**
 * A new shop in the test cloud: its items, who runs it (nobody has said where `business` is null), collection paid in
 * person or by card, Stripe on through the stand-in.
 */
export async function makeCloudShop(request: APIRequestContext, label: string, business: Record<string, unknown> | null = SOLE_TRADER): Promise<CloudShop> {
  const termsVersion = ensureTerms();
  const stamp = `${Date.now().toString(36)}${crypto.randomBytes(2).toString("hex")}`;
  const email = `${label}-${stamp}@e2e.example`;
  const invite = cloudCommand(["waitlist", "invite", email]).match(/\/join#([0-9a-f]{64})/)![1];
  const address = `${label}-${stamp}`;
  const name = `${label} ${stamp}`;
  const { join } = await owner<{ join: { token: string } }>(request, null, "mutation($i: JoinInput!) { join(input: $i) { token } }", {
    i: { invite, ownerName: "Mei Chan", password: "three small words", shopName: name, addressName: address, termsVersion },
  });
  const token = join.token;
  if (business) await owner(request, token, "mutation($b: BusinessInput!) { saveBusiness(input: $b) { __typename } }", { b: business });
  await owner(request, token, "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", { s: serving("collection") });
  const categories: Record<string, string> = {};
  for (const [nameEn, nameZh] of Object.entries(CATEGORIES)) {
    categories[nameEn] = (await owner<{ createCategory: { id: string } }>(request, token, "mutation($c: CategoryInput!) { createCategory(input: $c) { id } }", { c: { nameEn, nameZh } })).createCategory.id;
  }
  for (const { category, ...item } of ITEMS) {
    await owner(request, token, "mutation($i: NewItem!) { createItem(input: $i) { id } }", { i: { ...item, categoryId: categories[category] } });
  }
  const link = await owner<{ connectStripe: string }>(request, token, 'mutation { connectStripe(returnTo: "http://localhost:3000/shop/settings/integrations") }');
  const account = new URL(link.connectStripe).searchParams.get("account") ?? "";
  const { payments } = await owner<{ payments: { accountReady: boolean; deal: Record<string, number> } }>(
    request, token, "{ payments { accountReady deal { freeCardOrders percentBp fixedPence capPence offerOrdersPerMonth offerMonths } } }",
  );
  expect(payments.accountReady, "the stand-in Stripe account is ready").toBe(true);
  await owner(request, token, "mutation($v: String!, $d: DealInput!, $n: String!) { acceptTerms(termsVersion: $v, deal: $d, name: $n) { cardPayments } }", { v: termsVersion, d: payments.deal, n: "Mei Chan" });
  return { address, name, token, account };
}

/** A shop that sells only goods: item 201, a linen apron, and no food. It asks nothing about allergens (DAN-309). */
export async function makeGoodsShop(request: APIRequestContext, label: string): Promise<CloudShop> {
  const shop = await makeCloudShop(request, label);
  await owner(request, shop.token, "mutation { setShopType(type: retail) }");
  const { catalog } = await owner<{ catalog: { items: { id: string }[] } }>(request, shop.token, "{ catalog { items { id } } }");
  for (const { id } of catalog.items) await owner(request, shop.token, "mutation($id: ID!) { deleteItem(id: $id) }", { id });
  const { createCategory } = await owner<{ createCategory: { id: string } }>(
    request, shop.token, "mutation($c: CategoryInput!) { createCategory(input: $c) { id } }", { c: { nameEn: "For the kitchen", nameZh: "廚房用品" } },
  );
  await owner(request, shop.token, "mutation($i: NewItem!) { createItem(input: $i) { id } }", {
    i: { number: 201, nameEn: "Linen apron", nameZh: "亞麻圍裙", pricePence: 2400, allergens: [], categoryId: createCategory.id },
  });
  return shop;
}

/** The emails that went to an address (the stand-in Resend), once there are this many: the cloud posts them in the background. */
export async function emailsTo(request: APIRequestContext, address: string, count = 1): Promise<{ from: string; to: string[]; subject: string; html: string; text: string }[]> {
  let emails: { from: string; to: string[]; subject: string; html: string; text: string }[] = [];
  await expect(async () => {
    emails = await (await request.get(`${fakeResend}/__emails?to=${encodeURIComponent(address)}`)).json();
    expect(emails.length, `emails to ${address}`).toBe(count);
  }).toPass({ timeout: 30_000 });
  return emails;
}

/** An item's id, by its number. */
export async function itemId(request: APIRequestContext, shop: CloudShop, number: number): Promise<string> {
  const { catalog } = await owner<{ catalog: { items: { id: string; number: number }[] } }>(request, shop.token, "{ catalog { items { id number } } }");
  return catalog.items.find((item) => item.number === number)!.id;
}

type Intent = { id: string; account: string | null; amount: string; pending: string | null };

/**
 * Tells the cloud the shop's latest card payment succeeded, as Stripe does: its own notice, signed with the
 * webhook secret the test cloud was given. Only that shop's Stripe account is looked at: other specs, and the
 * dashboard's suite, make payments on the same stand-in at the same time.
 */
export async function cardPaid(request: APIRequestContext, shop: CloudShop) {
  let intent: Intent | undefined;
  await expect(async () => {
    const state = (await (await request.get(`${fakeStripe}/__state`)).json()) as { intents: Intent[] };
    intent = state.intents.filter((entry) => entry.account === shop.account).at(-1);
    expect(intent, "a payment on the shop's own Stripe account").toBeDefined();
  }).toPass({ timeout: 10_000 });
  const amount = Number(intent!.amount);
  const body = JSON.stringify({
    type: "payment_intent.succeeded",
    account: intent!.account,
    data: { object: { id: intent!.id, client_secret: "x", status: "succeeded", amount, amount_received: amount, currency: "gbp", metadata: { pending_id: intent!.pending } } },
  });
  const at = Math.floor(Date.now() / 1000);
  const signature = crypto.createHmac("sha256", webhookSecret).update(`${at}.${body}`).digest("hex");
  const noticed = await request.post(`${cloud}/webhooks/stripe`, { headers: { "stripe-signature": `t=${at},v1=${signature}`, "content-type": "application/json" }, data: body });
  expect(noticed.status()).toBe(200);
}

/**
 * What the stand-in Stripe says of the shop's latest payment when the cloud asks: with the bank, not answering, or (no
 * word) waiting as before, with nothing paid. The page's own question to Stripe.js is stood in for apart from this.
 */
export async function stripeHas(request: APIRequestContext, shop: CloudShop, as: "processing" | "down" | "") {
  const state = (await (await request.get(`${fakeStripe}/__state`)).json()) as { intents: { id: string; account: string | null }[] };
  const intent = state.intents.filter((entry) => entry.account === shop.account).at(-1)!;
  await request.post(`${fakeStripe}/__intent?id=${intent.id}&as=${as}`);
}

/**
 * Stands in for Stripe.js on a page. The checkout of a shop that takes cards asks Stripe what it accepts as the
 * customer comes to pay online (DAN-242, DAN-286), so a spec that pays there never reaches the real Stripe.
 */
export const standInStripe = (page: Page) =>
  page.route("https://js.stripe.com/**", (route) => route.fulfill({ contentType: "application/javascript", body: STRIPE_STUB }));

/**
 * The line drops as an order is answered (DAN-257): the order reaches the cloud, and the page never hears so. The
 * first `times` tries go that way, the ones after them as usual. `caller` is the page's own address, as each spec
 * gives it one. Gives what each try sent.
 */
export async function loseAnswers(page: Page, caller: string, times = 1) {
  const sent: { sendKey?: string; tableCart?: { version: number; sendKey: string } }[] = [];
  await page.route(`${cloud}/graphql**`, async (route) => {
    const asked = route.request().postData() ?? "";
    if (!asked.includes("placeOrder")) return route.fallback();
    sent.push((JSON.parse(asked) as { variables: { input: (typeof sent)[number] } }).variables.input);
    if (sent.length > times) return route.fallback();
    const answer = await route.fetch({ headers: { ...route.request().headers(), origin: new URL(page.url()).origin, "do-connecting-ip": caller } });
    expect(await answer.json(), "the shop took the order").toMatchObject({ data: { placeOrder: { token: expect.any(String) } } });
    await route.abort("connectionreset");
  });
  return sent;
}

/** Waits until Stripe (`STRIPE_STUB`) is on the page: it is asked for once the customer comes to pay online, and not before (DAN-286). */
export const stripeThere = (page: Page) => page.waitForFunction(() => "stubStripe" in window);

/** Waits until the page has asked Stripe (`STRIPE_STUB`) for a payment, so that the shop's latest payment is this order's. */
export const cardAsked = (page: Page, times = 1) =>
  expect.poll(() => page.evaluate(() => (window as unknown as { stubStripe?: { confirms: unknown[] } }).stubStripe?.confirms.length ?? 0), { timeout: 10_000 }).toBe(times);

/**
 * Stripe makes (or fails) the shop's latest refund, which it held as pending
 * (DAN-131): the stand-in agrees, and the cloud gets Stripe's own notice,
 * signed as Stripe signs it. Only that shop's Stripe account is looked at.
 */
export async function refundSettled(request: APIRequestContext, shop: CloudShop, status: "succeeded" | "failed") {
  type Refund = { id: string; account: string | null; amount: number; paymentIntent: string | null };
  let refund: Refund | undefined;
  await expect(async () => {
    const state = (await (await request.get(`${fakeStripe}/__state`)).json()) as { refunds: Refund[] };
    refund = state.refunds.filter((entry) => entry.account === shop.account).at(-1);
    expect(refund, "a refund on the shop's own Stripe account").toBeDefined();
  }).toPass({ timeout: 30_000 });
  await request.post(`${fakeStripe}/__refunds/settle?id=${refund!.id}&status=${status}`);
  const body = JSON.stringify({
    type: "refund.updated",
    account: refund!.account,
    data: { object: { id: refund!.id, status, amount: refund!.amount, payment_intent: refund!.paymentIntent } },
  });
  const at = Math.floor(Date.now() / 1000);
  const signature = crypto.createHmac("sha256", webhookSecret).update(`${at}.${body}`).digest("hex");
  const noticed = await request.post(`${cloud}/webhooks/stripe`, { headers: { "stripe-signature": `t=${at},v1=${signature}`, "content-type": "application/json" }, data: body });
  expect(noticed.status()).toBe(200);
}

/**
 * Stripe.js, stood in for: a payment form that is only a box with a tab for
 * each way to pay, and a payment that succeeds. As Stripe's own does
 * (looked at on 23 December 2026, DAN-242), it says how it is once it is on
 * the page, folds to its tabs when told to, and says when a tab is opened
 * and when a card is typed.
 *
 * What was asked of it is kept in `window.stubStripe`: `made` (each form's
 * options), `updates`, `submits` and `confirms` (each payment's order, by its
 * client secret). A test that wants a payment refused sets
 * `window.stubStripe.decline` to Stripe's words for it. One that wants the
 * bank to take its time sets `window.stubStripe.hold`: the payment is answered
 * once the test calls `window.stubStripe.release()`. One that wants the call
 * itself to fail sets `window.stubStripe.reject`. One that wants a phone
 * with a wallet sets `window.stubWallet` before the page loads (`true` is
 * Google Pay, "applePay" Apple Pay): the wallet's button is there, and its sheet
 * is agreed to as soon as the page lets it open, or, with
 * `window.stubStripe.sheet` set to "held", once the test calls
 * `window.stubStripe.agree()`. One that wants Stripe to look at what is typed
 * sets `window.stubStripe.checks`: an empty card number is refused.
 * One that wants Stripe's form not to load sets `window.stubBroken`: Stripe says
 * so and destroys it, after which it cannot be put on a page.
 * How the payment stands, when the page asks (`retrievePaymentIntent`, DAN-262),
 * is `window.stubIntent`: a payment intent's `status` and `last_payment_error`,
 * "error" (Stripe answers with one), "never" (it does not answer) or "held" (it
 * answers once the test calls `window.stubStripe.answer(intent)`). Unless set,
 * nobody has tried to pay. Each question's secret is kept in `asked`. One that
 * wants Stripe's form never to come sets `window.stubSilent`: it is put on the
 * page once the test calls `window.stubStripe.arrive()`.
 */
export const STRIPE_STUB = `
window.stubStripe = window.stubStripe || { opened: [], made: [], updates: [], submits: 0, confirms: [], wallet: [], asked: [], decline: null, declineType: null, hold: false, reject: false, sheet: null, checks: false };
window.Stripe = function (key, options) {
  var seen = window.stubStripe;
  seen.opened.push({ key: key, options: options || null });
  return {
    _registerWrapper: function () {},
    elements: function (asked) {
      seen.made.push(asked);
      var card = null;
      return {
        update: function (change) { seen.updates.push(change); },
        submit: function () {
          seen.submits += 1;
          return Promise.resolve(seen.checks && card && !card.value ? { error: { type: "validation_error", message: "Your card number is incomplete." } } : {});
        },
        create: function (type) {
          var heard = {};
          var form = null;
          var folded = false;
          var tell = function (event, detail) { (heard[event] || []).slice().forEach(function (callback) { callback(detail || {}); }); };
          var fold = function (to) {
            folded = to;
            if (form) form.setAttribute("data-folded", String(to));
            tell("change", { collapsed: to, value: { type: "card" } });
          };
          var remove = function () { if (form) form.remove(); form = null; };
          var dead = false;
          return {
            on: function (event, callback) { (heard[event] = heard[event] || []).push(callback); },
            off: function (event, callback) { heard[event] = (heard[event] || []).filter(function (other) { return other !== callback; }); },
            unmount: remove,
            destroy: remove,
            collapse: function () { if (form && !folded) setTimeout(function () { fold(true); }, 5); },
            mount: function (element) {
              if (dead) throw new Error("This Element has already been destroyed. Please create a new one.");
              if (window.stubBroken) {
                setTimeout(function () { dead = true; tell("loaderror", { error: { message: "stood in for" } }); }, 10);
                return;
              }
              // Stripe's form that says nothing at all (DAN-262): until the test calls seen.arrive().
              if (window.stubSilent && type === "payment") {
                var self = this;
                seen.arrive = function () { window.stubSilent = false; self.mount(element); };
                return;
              }
              form = document.createElement("div");
              if (type === "payment") {
                form.setAttribute("data-testid", "stub-card-form");
                ["Card", "Pay By Bank App"].forEach(function (name) {
                  var tab = document.createElement("button");
                  tab.type = "button";
                  tab.textContent = name;
                  tab.onclick = function () { tell("focus"); fold(false); };
                  form.appendChild(tab);
                });
                var number = document.createElement("input");
                number.setAttribute("aria-label", "Stand-in card number");
                card = number;
                number.oninput = function () { tell("change", { empty: number.value === "", complete: number.value.length >= 16, collapsed: folded, value: { type: "card" } }); };
                form.appendChild(number);
              }
              var has = type === "expressCheckout" && window.stubWallet;
              if (has) {
                var pay = document.createElement("button");
                pay.type = "button";
                pay.textContent = "Stand-in wallet";
                pay.onclick = function () {
                  var sheet = {
                    reject: function () { seen.wallet.push("rejected"); },
                    resolve: function () {
                      seen.wallet.push("opened");
                      seen.agree = function () { tell("confirm", { paymentFailed: function () { seen.wallet.push("failed"); } }); };
                      if (seen.sheet !== "held") seen.agree();
                    },
                  };
                  // As Stripe: where the page does not listen for the press, the sheet opens by itself.
                  if ((heard.click || []).length) tell("click", sheet);
                  else sheet.resolve();
                };
                form.appendChild(pay);
              }
              element.appendChild(form);
              // Stripe's "ready" names the wallets the browser has: none, unless the test asks for one.
              setTimeout(function () { if (!form) return; tell("ready", { availablePaymentMethods: !has ? undefined : has === "applePay" ? { applePay: true, googlePay: false } : { applePay: false, googlePay: true } }); if (type === "payment") fold(false); }, 10);
            },
          };
        },
      };
    },
    confirmPayment: function (asked) {
      seen.confirms.push(asked.clientSecret || null);
      var answer = function () { if (seen.reject) throw new Error("stood in for"); return seen.decline ? { error: { type: seen.declineType || "card_error", message: seen.decline } } : { paymentIntent: { status: "succeeded" } }; };
      if (seen.hold) return new Promise(function (done, fail) { seen.release = function () { try { done(answer()); } catch (error) { fail(error); } }; });
      return new Promise(function (done) { done(answer()); });
    },
    // How the payment stands (DAN-262): nobody has tried, unless the test sets window.stubIntent.
    retrievePaymentIntent: function (secret) {
      seen.asked.push(secret);
      var intent = window.stubIntent || { status: "requires_payment_method" };
      if (intent === "never") return new Promise(function () {});
      if (intent === "held") return new Promise(function (done) { seen.answer = function (said) { done({ paymentIntent: said }); }; });
      if (intent === "error") return Promise.resolve({ error: { type: "api_error", message: "stood in for" } });
      return Promise.resolve({ paymentIntent: intent });
    },
  };
};
window.Stripe.version = 3;
`;

/**
 * Puts a shop on Square (DAN-243), as its owner does on the dashboard: Square as the POS, Dan allowed on the
 * stand-in's page, and the High Street location. The seller's id there.
 */
export async function onSquare(request: APIRequestContext, shop: CloudShop): Promise<string> {
  await owner(request, shop.token, 'mutation { setTill(till: "square") { till } }');
  const { connectSquare } = await owner<{ connectSquare: string }>(request, shop.token, 'mutation { connectSquare(returnTo: "http://localhost:3000/shop/settings/integrations/square") }');
  const merchant = `ML_${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
  const asked = await (await request.get(`${connectSquare}&seller=${merchant}`)).text();
  const allow = /id="allow" href="([^"]+)"/.exec(asked)![1].replaceAll("&amp;", "&");
  const back = (await request.get(allow, { maxRedirects: 0 })).headers().location;
  const key = new URL(back).searchParams.get("squareKey");
  await owner(request, shop.token, "mutation($k: String!) { finishSquare(key: $k) { squareConnected } }", { k: key });
  const { setSquareLocation } = await owner<{ setSquareLocation: { squareReady: boolean } }>(
    request, shop.token, "mutation($l: String!) { setSquareLocation(locationId: $l) { squareReady } }", { l: `L1_${merchant}` },
  );
  expect(setSquareLocation.squareReady, "the shop takes cards on the stand-in Square").toBe(true);
  return merchant;
}

/**
 * Square's Web Payments SDK, stood in for: a card form that is only a box, and Google Pay on a phone that has it.
 * `window.squareAnswers` is what the next taps give, one each; then a card that is charged. What the form was told
 * about the payment is kept in `window.squareTold`. `window.squareTyped()` types a card number in it, as Square says so.
 */
export const SQUARE_STUB = `
window.squareAnswers = [];
window.squareTold = [];
window.squareForms = 0;
window.squareTyped = function () {};
window.Square = {
  payments: function (applicationId, locationId) {
    var next = function (details) {
      window.squareTold.push({ applicationId: applicationId, locationId: locationId, details: details || null });
      return Promise.resolve(window.squareAnswers.shift() || { status: "OK", token: "cnon:ok" });
    };
    var box = function (words, id) {
      return function (target) {
        var part = document.createElement(id === "stub-google-pay" ? "button" : "div");
        part.type = "button";
        part.textContent = words;
        part.setAttribute("data-testid", id);
        target.appendChild(part);
        this.gone = function () { part.remove(); };
        return Promise.resolve();
      };
    };
    var destroy = function () { if (this.gone) this.gone(); return Promise.resolve(true); };
    return {
      paymentRequest: function (request) { window.squareRequest = request; return request; },
      applePay: function () { return Promise.reject(new Error("Not on this browser.")); },
      googlePay: function () { return Promise.resolve({ attach: box("Google Pay", "stub-google-pay"), tokenize: function () { return next(); }, destroy: destroy }); },
      card: function () { window.squareForms += 1; return Promise.resolve({ attach: box("Test card form", "stub-square-card"), tokenize: next, destroy: destroy, addEventListener: function (event, callback) { if (event === "cardBrandChanged") window.squareTyped = callback; } }); },
    };
  },
};
`;
