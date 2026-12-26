import { expect, test, type Page } from "@playwright/test";
import { payingWith, toCheck, toPay } from "./checkout";
import { cloud } from "./cloud-shop";

/**
 * The demo shops, from the cloud like any shop (DAN-110): Takoyaki Party at
 * `/demo`, Pearl Party at `/pearl-party` and The Oak Room at
 * `/the-oak-room`, three of the demos a Dan cloud makes when it starts
 * (DAN-105). The
 * site knows a shop is a demo only from the cloud's answer. Orders are real
 * orders in the demo, followed live, and the cloud moves them on by itself
 * with no dashboard open: preparing 10 seconds after they are placed, ready
 * at 30 (the cloud's src/sync.rs, checked every 5 seconds). A card is never
 * charged: the pretend wallet comes up before the order is sent, and Stripe
 * is never loaded.
 *
 * What has to run: MongoDB and a Dan cloud on :2290 with its ordering site
 * at http://localhost:3001 (DAN_ORDER_SITE), started on a database where the
 * demos were made fresh; and this site on :3001 against that cloud
 * (playwright.config.ts). The stand-in Stripe is not needed. See the README,
 * Tests.
 *
 *   DAN_E2E_CLOUD=http://localhost:2290 npx playwright test e2e/demo.spec.ts
 */
test.describe("the demo shops", () => {
  test.skip(!cloud, "Set DAN_E2E_CLOUD to a local Dan cloud that has made its demo shops.");
  // The cloud moves an order to ready about 30 seconds after it is placed.
  test.setTimeout(120_000);

  const cloudOrigin = () => new URL(cloud).origin;

  /** A phone number of the test's own: the cloud takes 3 orders a phone in 10 minutes. */
  const phone = () => `07700 9${String(Math.floor(Math.random() * 100_000)).padStart(5, "0")}`;

  /**
   * A demo shop's menu, with nothing kept from before. The page calls the cloud
   * as a caller of its own: the cloud takes 30 orders from one address at a
   * demo shop in 10 minutes (5 at any other shop), and a local cloud reads the
   * address from do-connecting-ip (its default, DAN-158).
   */
  async function fresh(page: Page, shop: "demo" | "pearl-party" | "the-oak-room", name: string) {
    const caller = `10.110.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
    await page.route(`${cloudOrigin()}/graphql**`, (route) => route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } }));
    await page.goto(`/${shop}`);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await expect(page.getByTestId("shop-hero")).toContainText(name);
    await expect(page.getByTestId("demo-ribbon")).toBeVisible();
    // The strip opens its own space once the shop has loaded and the page moves down with it: a tap waits until it stands
    // still, or the tool scrolls the page to reach a button that is still moving, and the strip with it out of sight.
    await expect(page.locator(".ss-collapse[data-moving]")).toHaveCount(0);
  }

  /**
   * Every request that goes anywhere but the site and the cloud, and every one
   * to Stripe. A demo never loads Stripe.js, so neither list may have anything.
   */
  function watchRequests(page: Page, site: string) {
    const outside: string[] = [];
    const stripe: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.hostname === "stripe.com" || url.hostname.endsWith(".stripe.com") || url.hostname.endsWith("stripe.network")) stripe.push(request.url());
      if (url.protocol.startsWith("http") && url.origin !== site && url.origin !== cloudOrigin()) outside.push(request.url());
    });
    return { outside, stripe };
  }

  /** Nothing went to Stripe, nothing left for anywhere else, and the page has no Stripe in it. */
  async function noStripe(page: Page, seen: { outside: string[]; stripe: string[] }) {
    expect(seen.stripe).toEqual([]);
    expect(seen.outside).toEqual([]);
    expect(await page.evaluate(() => "Stripe" in window)).toBe(false);
    await expect(page.locator('script[src*="stripe"]')).toHaveCount(0);
  }

  /** The bill: on a phone it peeks, and a tap brings it up; beside the menu it is up already. */
  async function openBill(page: Page) {
    await page.getByTestId("basket-bar").click();
    await expect(page.getByTestId("checkout-step")).toBeVisible();
  }

  /** Sends a card order on a demo: the pretend wallet comes up first, and the order goes once it is confirmed. */
  async function payWithWallet(page: Page) {
    await expect(payingWith(page, "card")).toHaveCount(1);
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("wallet-sheet")).toBeVisible();
    await page.getByTestId("wallet-confirm").click();
    await expect(stamped(page, "paid")).toBeVisible();
  }

  /** The order went through: the bill's stamp says how, and once the bill has lifted off it, the order's own page does (paid, or still to pay). */
  const stamped = (page: Page, kind: "paid" | "sent") =>
    page.locator(`[data-testid="bill-stamp"][data-kind="${kind}"], [data-testid="order-status"][data-payment="${kind === "paid" ? "paid" : "due"}"]`).first();

  test("Takoyaki Party: the wallet before sending, paid at once, and the cloud moves the order to Ready", async ({ page, baseURL }) => {
    const seen = watchRequests(page, new URL(baseURL!).origin);
    await fresh(page, "demo", "Takoyaki Party");
    // The card carries a mark; what the allergens are is on the item's sheet (DAN-114, back with DAN-188).
    await expect(page.getByTestId("allergens-1")).toHaveText("Allergens");
    await expect(page.getByTestId("menu-search-open")).toBeVisible();
    // The photos are the demo's own, served by the cloud like any shop's.
    const photo = new RegExp(`^${cloudOrigin()}/shops/demo/images/[0-9a-f]{64}/thumb\\.jpg$`);
    await expect(page.getByTestId("photo-1")).toHaveAttribute("src", photo);

    // 8 pieces of the classic, two of them: £8.50 each.
    await page.getByTestId("choose-1").click();
    const sheet = page.getByTestId("dish-chooser");
    await expect(sheet.getByRole("img", { name: "Original Osaka" })).toHaveAttribute("src", /\/shops\/demo\/images\/[0-9a-f]{64}\/large\.jpg$/);
    await expect(sheet.getByTestId("chooser-allergens")).toContainText("Cereals containing gluten");
    await sheet.getByTestId("choice-eight").check();
    // The price is said once, on the button: for one, then for two.
    await expect(sheet.getByTestId("chooser-add-price")).toHaveText("£8.50");
    await sheet.getByRole("button", { name: "Add", exact: true }).click();
    await expect(sheet.getByTestId("chooser-qty")).toHaveText("2");
    await expect(sheet.getByTestId("chooser-add-price")).toHaveText("£17.00");
    await sheet.getByTestId("chooser-add").click();
    await expect(sheet).toBeHidden();
    await expect(page.getByTestId("in-order-1")).toHaveText("2 in your order");

    await openBill(page);
    await expect(page.getByTestId("checkout-total")).toHaveText("£17.00");
    await expect(page.getByTestId("checkout-line")).toHaveCount(1);
    await toPay(page);
    // The one way to pay a stall takes.
    await expect(payingWith(page, "card")).toHaveCount(1);
    await expect(page.getByTestId("checkout-step")).toContainText("nothing is charged");

    // The bill's one button says what it does and for how much (DAN-114).
    await expect(page.getByTestId("send-order")).toContainText("Pay £17.00");
    // Cancelled in the wallet: it goes back down, nothing is sent, and the bill is still there to pay.
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("wallet-sheet")).toBeVisible();
    await page.getByTestId("wallet-sheet").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByTestId("wallet-sheet")).toHaveCount(0);
    await expect(page.getByTestId("send-order")).toHaveAttribute("data-state", "idle");
    await expect(page.getByTestId("bill-stamp")).toHaveCount(0);
    await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "pay");
    await expect(page).not.toHaveURL(/\/order\//);

    // Confirmed: sent, and paid at once.
    await payWithWallet(page);
    const status = page.getByTestId("order-status");
    await expect(status).toBeVisible({ timeout: 10_000 });
    await expect(page).toHaveURL(/\/demo\/order\/[0-9a-f]{32}$/);
    await expect(page.getByTestId("order-number")).toHaveText(/^#\d+$/);
    const number = await page.getByTestId("order-number").textContent();
    await expect(page.getByTestId("order-status")).toHaveAttribute("data-payment", "paid");
    const note = page.getByTestId("demo-note");
    // Said for both cases: an open dashboard, anybody's, stops the order moving by itself (DAN-211, text 26).
    await expect(note).toContainText("If nobody has the demo’s dashboard open, it moves on by itself within about a minute. If somebody has, it waits to be moved by hand.");
    const size = page.viewportSize()!;
    for (const [button, words] of [["中文", "沒有人開啟示範管理介面時，訂單約一分鐘內會自動推進；有人開啟時，則要在管理介面親手推進。"], ["EN", "it waits to be moved by hand."]]) {
      await page.getByRole("button", { name: button, exact: true }).click();
      await expect(note).toContainText(words);
      if (process.env.DAN_PICTURES) {
        await page.setViewportSize({ width: 320, height: 568 });
        await note.scrollIntoViewIfNeeded();
        await page.waitForTimeout(500);
        await page.screenshot({ path: `${process.env.DAN_PICTURES}/demo-note-320-${button === "EN" ? "en" : "zh"}.png` });
        await page.setViewportSize(size);
      }
    }
    // Seen from the shop's side: the demo's board on its dashboard, as its visitor, in a new tab (DAN-111).
    const dashboard = page.getByTestId("demo-dashboard");
    await expect(dashboard).toHaveAccessibleName("Open the shop’s dashboard (opens in a new tab)");
    await expect(dashboard).toHaveAttribute("href", /^https?:\/\/[^/]+\/shop\/orders\?demo=demo$/);
    await expect(dashboard).toHaveAttribute("target", "_blank");
    await expect(dashboard).toHaveAttribute("rel", "noopener noreferrer");

    // Followed live as the cloud moves it on.
    await expect(status).toHaveAttribute("data-status", "preparing", { timeout: 25_000 });
    await expect(page.getByTestId("order-stations")).toHaveAttribute("data-station", "1");
    await expect(status).toHaveAttribute("data-status", "ready", { timeout: 45_000 });
    await expect(page.getByTestId("order-stations")).toHaveAttribute("data-station", "2");
    await expect(page.getByTestId("order-ready")).toContainText(number!);
    await expect(page).toHaveTitle(new RegExp(`Ready · ${number}`));

    // The menu finds the order again.
    await page.getByRole("link", { name: /Takoyaki Party/ }).click();
    await expect(page.getByTestId("your-order")).toHaveAttribute("data-status", "ready");
    await noStripe(page, seen);
  });

  test("pays at the counter: told to go there, stamped PAID once the shop marks it paid, and starts again from the ribbon (DAN-118)", async ({ page }) => {
    // Pearl Party takes payment by card or at the counter; Takoyaki Party, a stall, by card only.
    await fresh(page, "pearl-party", "Pearl Party");
    await page.getByTestId("choose-3").click();
    await page.getByTestId("chooser-add").click();
    await openBill(page);
    await toPay(page, { payWith: "at_shop", name: "Sam", phone: phone() });
    await expect(page.getByTestId("checkout-step")).toContainText("Pay at the counter");
    await page.getByTestId("send-order").click();
    await expect(page.getByTestId("wallet-sheet")).toHaveCount(0);
    await expect(stamped(page, "sent")).toBeVisible();
    await expect(page.getByTestId("order-status")).toHaveAttribute("data-payment", "due", { timeout: 10_000 });
    await expect(page.getByTestId("order-number")).toHaveText(/^#\d+$/);

    // Sent, and what to do now: pay at the counter, on the order's own card (DAN-219). Nothing says it is paid yet.
    await expect(page.getByTestId("pay-at-counter")).toContainText("Pay at the counter");
    await expect(page.getByTestId("order-message")).toHaveText("Sent. The shop starts it once you have paid.");
    await expect(page.getByTestId("order-status")).toHaveAttribute("data-status", "new");
    await expect(page.getByTestId("bill-payment")).toHaveCount(0);
    await expect(page.getByTestId("order-payment")).toHaveCount(0);

    // With no dashboard open the demo is the shop: it marks the order paid about 10 seconds in,
    // and the page shows it as a card payment is shown: paid, with the payment on the bill.
    await expect(page.getByTestId("order-status")).toHaveAttribute("data-payment", "paid", { timeout: 30_000 });
    await expect(page.getByTestId("pay-at-counter")).toHaveCount(0);
    await expect(page.getByTestId("bill-payment")).toContainText("Paid at the shop");
    // Paid, it leaves New at the next pass.
    await expect(page.getByTestId("order-status")).toHaveAttribute("data-status", "preparing", { timeout: 15_000 });

    await page.getByTestId("demo-start-again").click();
    await expect(page.getByTestId("shop-hero")).toBeVisible();
    await expect(page.getByTestId("your-order")).toHaveCount(0);
    await expect(page.getByTestId("basket-bar")).toHaveCount(0);
  });

  test("The Oak Room: a visitor is seated at a free demo table, with no table link to pass on (RK, 17 Dec 2026)", async ({ page }) => {
    await fresh(page, "the-oak-room", "The Oak Room");
    // A demo has no card to scan. Not at a table yet: the menu offers one.
    await expect(page.getByTestId("table-name")).toHaveCount(0);
    const offer = page.getByTestId("demo-table");
    await expect(offer).toContainText("We seat you at a free demo table. No card is charged.");
    const sit = page.getByTestId("demo-table-sit");
    await expect(sit).toHaveText("Try ordering at a table");

    // Too many phones on one Wi-Fi (DAN-260): said as such, and the button is there to try again.
    const limited = (route: import("@playwright/test").Route) =>
      (route.request().postData() ?? "").includes("joinDemoTable")
        ? route.fulfill({ status: 429, headers: { "access-control-allow-origin": "*" }, json: { data: null, errors: [{ message: "", extensions: { code: "rate_limited" } }] } })
        : route.fallback();
    await page.route("**/graphql**", limited);
    await sit.click();
    await expect(page.getByTestId("demo-table-problem")).toHaveText("Too many phones on this Wi-Fi just now. Try again in a few minutes, or use mobile data.");
    await page.unroute("**/graphql**", limited);

    // Seated by the cloud at a table nobody is at: the table's name is up and the offer has gone.
    await sit.click();
    await expect(page.getByTestId("table-name")).toHaveText(/^Table \S+/);
    await expect(page.getByTestId("ordering-for")).toHaveText(/Eat in · Table /);
    await expect(offer).toHaveCount(0);
    // The address carries no table and no key, and the seat is kept for the tab.
    expect(new URL(page.url()).search).toBe("");
    const table = await page.getByTestId("table-name").textContent();
    await page.reload();
    await expect(page.getByTestId("table-name")).toHaveText(table!);

    // Another visitor is given a table of their own.
    const other = await page.context().browser()!.newContext();
    try {
      const second = await other.newPage();
      await fresh(second, "the-oak-room", "The Oak Room");
      await second.getByTestId("demo-table-sit").click();
      await expect(second.getByTestId("table-name")).toHaveText(/^Table \S+/);
      await expect(second.getByTestId("table-name")).not.toHaveText(table!);
    } finally {
      await other.close();
    }

    // The cloud closes a demo's table once nothing was done at it for 15 minutes, too long to wait for here: the phone
    // is told as it is then, with the seat gone and the notice kept. No card to scan, so the line points at the button.
    await page.evaluate(() => {
      sessionStorage.removeItem("dan.customer.seat:the-oak-room");
      sessionStorage.setItem("dan.customer.table-notice:the-oak-room", "closed");
    });
    await page.reload();
    await expect(page.getByTestId("table-notice")).toContainText("This demo table has closed. You can sit at another one below.");
    await expect(page.getByTestId("table-notice")).not.toContainText("Scan the code");
    // The button is there to sit again. Not pressed: this test keeps to two of the demo's eight tables on each project.
    await expect(page.getByTestId("demo-table-sit")).toBeVisible();
  });

  test("on a phone the bill peeks, comes up with a tap, and goes down with the back button", async ({ page, viewport }) => {
    test.skip((viewport?.width ?? 0) >= 1024, "Beside the menu the bill is always up.");
    await fresh(page, "demo", "Takoyaki Party");
    await page.getByTestId("choose-5").click();
    await page.getByTestId("chooser-add").click();
    const bill = page.getByTestId("bill");
    await expect(bill).toHaveAttribute("data-bill-state", "peek");
    await openBill(page);
    await expect(bill).toHaveAttribute("data-bill-state", "open");
    await page.goBack();
    await expect(bill).toHaveAttribute("data-bill-state", "peek");
    // A line taken off the bill fades; the last one taken off sends the bill away.
    await openBill(page);
    await page.getByRole("button", { name: "Remove one: 5" }).click();
    await expect(bill).toHaveAttribute("data-bill-state", "away");
  });

  test("on a phone the bill stays up on all three steps, and the browser's back goes from paying to the ways to pay, the order, then the menu (DAN-165, DAN-218)", async ({ page }) => {
    // A phone's size on any project, so the bill is a sheet over the menu and not beside it.
    await page.setViewportSize({ width: 390, height: 844 });
    await fresh(page, "pearl-party", "Pearl Party");
    await page.getByTestId("choose-3").click();
    await page.getByTestId("chooser-add").click();
    await openBill(page);
    const bill = page.getByTestId("bill");
    const shown = page.getByTestId("checkout-step");
    await expect(shown).toHaveAttribute("data-step", "order");
    await expect(page.getByTestId("checkout-progress")).toHaveText("Step 1 of 3");
    await expect(bill).toHaveAttribute("data-bill-state", "open");
    await toPay(page, { payWith: "card" });
    await expect(page.getByTestId("checkout-progress")).toHaveText("Step 3 of 3");
    await expect(bill).toHaveAttribute("data-bill-state", "open");
    await page.goBack();
    await expect(shown).toHaveAttribute("data-step", "check");
    await expect(page.getByTestId("checkout-progress")).toHaveText("Step 2 of 3");
    await expect(page.getByTestId("allergen-confirm")).toBeChecked();
    // Forward again, the way chosen is chosen still.
    await page.goForward();
    await expect(payingWith(page, "card")).toHaveCount(1);
    await page.goBack();
    await page.goBack();
    await expect(shown).toHaveAttribute("data-step", "order");
    await expect(bill).toHaveAttribute("data-bill-state", "open");
    await page.goBack();
    await expect(bill).toHaveAttribute("data-bill-state", "peek");
    await expect(page.getByTestId("shop-hero")).toBeVisible();
    // A name from the longer checkout before (DAN-76), as a page left open since then has: the bill comes up, at the step that asks it now.
    await page.evaluate(() => {
      window.location.hash = "details";
    });
    await expect(bill).toHaveAttribute("data-bill-state", "open");
    await expect(shown).toHaveAttribute("data-step", "pay");
    await expect(page).toHaveURL(/#pay$/);
    // Loaded again, what was ticked and chosen is gone: it starts where there is something to do.
    await page.reload();
    await expect(shown).toHaveAttribute("data-step", "check");
    await expect(page).toHaveURL(/#check$/);
  });

  test("Pearl Party: a drink's size, sugar, ice and toppings on the bill, paid with the wallet, its own order", async ({ page, baseURL }) => {
    const seen = watchRequests(page, new URL(baseURL!).origin);
    await fresh(page, "pearl-party", "Pearl Party");
    await expect(page.getByTestId("photo-1")).toHaveAttribute("src", new RegExp(`^${cloudOrigin()}/shops/pearl-party/images/[0-9a-f]{64}/thumb\\.jpg$`));
    await expect(page.getByTestId("allergens-8")).toHaveText("Allergens");

    // A Large Taro Milk Tea, half sugar, less ice, with pearls and egg pudding: £4.90 + £0.80 + £0.60 + £0.70.
    await page.getByTestId("choose-3").click();
    const sheet = page.getByTestId("dish-chooser");
    await expect(sheet.getByRole("img", { name: "Taro Milk Tea" })).toBeVisible();
    await expect(sheet.getByTestId("chooser-allergens")).toContainText("Milk");
    // The price on the button is drawn as wide as it is: measured before the sheet was open, it was drawn 0 wide.
    const buttonPrice = sheet.getByTestId("chooser-add-price");
    await expect(buttonPrice).toHaveText("£4.90");
    await expect.poll(async () => (await buttonPrice.boundingBox())?.width ?? 0).toBeGreaterThan(20);
    await expect(sheet.getByTestId("choice-regular")).toBeChecked();
    await expect(sheet.getByTestId("choice-sugar-100")).toBeChecked();
    await expect(sheet.getByTestId("choice-ice-normal")).toBeChecked();
    await sheet.getByTestId("choice-large").check();
    await sheet.getByTestId("choice-sugar-50").check();
    await sheet.getByTestId("choice-ice-less").check();
    await sheet.getByTestId("choice-pearls").check();
    await sheet.getByTestId("choice-pudding").check();
    await expect(sheet.getByTestId("choice-allergens-pudding")).toContainText("Eggs");
    await expect(buttonPrice).toHaveText("£7.00");
    await sheet.getByTestId("chooser-add").click();
    await expect(sheet).toBeHidden();

    // The cheese foam drink does not offer cheese foam again; as it comes, £5.20.
    await page.getByTestId("choose-10").click();
    await expect(sheet.getByTestId("choice-pearls")).toBeVisible();
    await expect(sheet.getByTestId("choice-cheese-foam")).toHaveCount(0);
    await sheet.getByTestId("chooser-add").click();
    await expect(sheet).toBeHidden();

    await openBill(page);
    await expect(page.getByTestId("checkout-total")).toHaveText("£12.20");
    const lines = page.getByTestId("checkout-line");
    await expect(lines).toHaveCount(2);
    for (const named of ["Large", "50% sugar", "Less ice", "Pearls", "Egg pudding"]) await expect(lines.first()).toContainText(named);
    await toPay(page, { payWith: "card" });
    await payWithWallet(page);

    const status = page.getByTestId("order-status");
    await expect(status).toBeVisible({ timeout: 10_000 });
    await expect(page).toHaveURL(/\/pearl-party\/order\/[0-9a-f]{32}$/);
    await expect(page.getByTestId("order-status")).toHaveAttribute("data-payment", "paid");
    await expect(status).toHaveAttribute("data-status", "preparing", { timeout: 25_000 });

    // Takoyaki Party, in the same browser, knows nothing of Pearl Party's order.
    await page.goto("/demo");
    await expect(page.getByTestId("shop-hero")).toContainText("Takoyaki Party");
    await expect(page.getByTestId("your-order")).toHaveCount(0);
    await noStripe(page, seen);
  });

  test("a card order goes to the kitchen without your details, which are added after; paying at the counter needs them first (DAN-117, DAN-165)", async ({ page }) => {
    // Pearl Party takes payment by card or at the counter; Takoyaki Party, a stall, by card only.
    await fresh(page, "pearl-party", "Pearl Party");
    await page.getByTestId("choose-3").click();
    await page.getByTestId("chooser-add").click();
    await openBill(page);
    await toCheck(page);
    await expect(page.getByTestId("pay-card")).toBeVisible();
    await expect(page.getByTestId("pay-at_shop")).toBeVisible();
    // A note for the shop, over the ways to pay: a line to tap, which opens its field, ready to type in.
    await expect(page.getByLabel("Note for the shop")).toHaveCount(0);
    await page.getByTestId("add-note").click();
    const note = page.getByLabel("Note for the shop");
    await expect(note).toBeFocused();
    await page.keyboard.type("Less sweet please");

    // Paying at the counter: the details are a must, asked for with it before the order goes.
    await page.getByTestId("pay-at_shop").click();
    await expect(page.getByTestId("checkout-details")).toBeVisible();
    await expect(page.getByTestId("details-later")).toHaveCount(0);
    let asked = 0;
    page.on("request", (request) => {
      if ((request.postData() ?? "").includes("placeOrder")) asked += 1;
    });
    await page.getByTestId("send-order").click();
    await expect(page.getByText("Enter your name.")).toBeInViewport();
    await expect(page.getByTestId("checkout-step")).toHaveAttribute("data-step", "pay");
    expect(asked).toBe(0);

    // By card, chosen after all, they are not asked for: the page says they can be added after.
    await page.getByTestId("checkout-back").click();
    await expect(note).toHaveValue("Less sweet please");
    await page.getByTestId("pay-card").click();
    await expect(page.getByTestId("checkout-details")).toHaveCount(0);
    await expect(page.getByTestId("details-later")).toHaveText("No name or phone needed now. You can add them on your order page after sending.");

    // Paid with the wallet: sent with the note, with no name or phone, and paid.
    await page.screenshot({ path: test.info().outputPath("pay-details-later.png") });
    const sent = page.waitForRequest((request) => request.url().includes("/graphql") && (request.postData() ?? "").includes("placeOrder"));
    await payWithWallet(page);
    const input = (JSON.parse((await sent).postData()!) as { variables: { input: { customerName: string; phone: string; payWith: string; notes: string } } }).variables.input;
    expect(input).toMatchObject({ customerName: "", phone: "", payWith: "card", notes: "Less sweet please" });
    const status = page.getByTestId("order-status");
    await expect(status).toBeVisible({ timeout: 10_000 });
    await expect(status).toHaveAttribute("data-payment", "paid");

    // On the order page: the name and phone are added, and shown with Change details.
    const mine = page.getByTestId("my-details");
    await expect(mine).toHaveAttribute("data-given", "no", { timeout: 10_000 });
    await mine.getByLabel("Name").fill("Mei");
    await mine.getByLabel("Phone number").fill(phone());
    await mine.getByTestId("my-details-save").click();
    await expect(mine).toHaveAttribute("data-given", "yes");
    await expect(mine.getByTestId("my-details-shown")).toContainText("Mei");
    await expect(mine.getByTestId("my-details-change")).toHaveText("Change details");
  });

  test("an allergen that comes with something added after the tick asks for it again, and paying waits for it (DAN-218)", async ({ page }) => {
    // Beside the menu, where the order can change with the bill on the screen.
    await page.setViewportSize({ width: 1280, height: 900 });
    await fresh(page, "pearl-party", "Pearl Party");
    const sheet = page.getByTestId("dish-chooser");
    const add = async (pudding: boolean) => {
      await page.getByTestId("choose-3").click();
      if (pudding) await sheet.getByTestId("choice-pudding").check();
      await sheet.getByTestId("chooser-add").click();
      await expect(sheet).toBeHidden();
    };
    // Taro Milk Tea: milk, and no eggs.
    await add(false);
    await page.getByTestId("checkout-next").click();
    const check = page.getByTestId("allergen-check");
    const tick = page.getByTestId("allergen-confirm");
    const shown = page.getByTestId("checkout-step");
    await expect(check).toContainText("Milk");
    await expect(check).not.toContainText("Eggs");
    await tick.check();
    // More of the same is nothing new to read.
    await add(false);
    await expect(tick).toBeChecked();
    await page.getByTestId("pay-card").click();
    await expect(shown).toHaveAttribute("data-step", "pay");

    // One with egg pudding, from the menu beside: back to the check, where the tick is asked for again, and why.
    await add(true);
    await expect(shown).toHaveAttribute("data-step", "check");
    await expect(check).toContainText("Eggs");
    await expect(tick).not.toBeChecked();
    await expect(page.getByTestId("confirm-problem")).toHaveText("Your order has changed. Read this and tick it again.");
    await page.getByTestId("pay-card").click();
    await expect(shown).toHaveAttribute("data-step", "check");
    await expect(page.getByTestId("confirm-problem")).toBeInViewport();
    await expect(page.getByTestId("confirm-problem")).toHaveAttribute("role", "alert");
    await tick.check();
    await expect(page.getByTestId("confirm-problem")).toHaveCount(0);
    await page.getByTestId("pay-card").click();
    await expect(shown).toHaveAttribute("data-step", "pay");
  });

  // The strip said 'Demo shop: no car…' on a phone: that orders are deleted could not be read (DAN-230).
  // Each on a phone set to the language, so the switch is at rest in the picture and nothing has to be tapped (DAN-230).
  for (const [language, locale, sentence, again] of [
    ["English", "en-GB", "Demo shop: no card is charged, and orders are deleted after 2 hours.", "Start again"],
    ["Chinese", "zh-HK", "示範店：不會扣款，訂單會在 2 小時後刪除。", "重新開始"],
  ]) {
    test.describe(`on a phone set to ${language}`, () => {
      test.use({ locale });

      for (const width of [320, 390]) {
        test(`the whole strip can be read at ${width} wide in ${language}, and Start again is easy to hit (DAN-230)`, async ({ page }) => {
          await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
          await fresh(page, "pearl-party", "Pearl Party");
          const ribbon = page.getByTestId("demo-ribbon");
          // The strip has finished opening.
          await expect(page.locator(".ss-collapse[data-open]:not([data-moving])").filter({ has: ribbon })).toBeVisible();
          const words = ribbon.getByText(sentence, { exact: true });
          await expect(words).toBeVisible();
          expect(await words.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
          // Not a narrow column of words either: three lines at the most.
          expect(await words.evaluate((element) => Math.round(element.getBoundingClientRect().height / parseFloat(getComputedStyle(element).lineHeight)))).toBeLessThanOrEqual(3);
          // The words on each line as it is drawn, and how wide each line is.
          const lines = await words.evaluate((element) => {
            const text = element.firstChild!;
            const range = document.createRange();
            const found = new Map<number, { words: string; left: number; right: number }>();
            for (let at = 0; at < text.textContent!.length; at++) {
              range.setStart(text, at);
              range.setEnd(text, at + 1);
              const box = range.getBoundingClientRect();
              if (box.width === 0) continue;
              const top = Math.round(box.top);
              const line = found.get(top) ?? { words: "", left: box.left, right: box.right };
              found.set(top, { words: line.words + text.textContent![at], left: Math.min(line.left, box.left), right: Math.max(line.right, box.right) });
            }
            return [...found.values()].map((line) => ({ words: line.words.trim(), width: line.right - line.left }));
          });
          // English in even lines: no word left alone under two full ones, as "hours." was at 390.
          if (language === "English") {
            const widths = lines.map((line) => line.width);
            expect(Math.min(...widths) / Math.max(...widths), `line widths ${widths.map(Math.round)}`).toBeGreaterThan(0.6);
          }
          // Chinese is left to break where it falls: made even, 訂單 was cut in two at 390. Two lines, and the word stands
          // whole on one of them: where else they break is the font's to say.
          if (language === "Chinese" && width === 390) {
            const read = lines.map((line) => line.words);
            expect(read, "the lines of the Chinese strip").toHaveLength(2);
            expect(read.some((line) => line.includes("訂單")), `訂單 whole on one line: ${read.join(" / ")}`).toBe(true);
          }
          // Nothing scrolls sideways. (The row of category tabs below scrolls within itself.)
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
          // 44px of it take a tap: looked for from the middle of what can be hit, not from the words.
          const tall = await ribbon.getByRole("button", { name: again }).evaluate((element) => {
            const box = element.getBoundingClientRect();
            const x = box.left + box.width / 2;
            let hit = 0;
            for (let y = Math.max(0, box.top - 30); y < box.bottom + 30; y += 0.5) if (document.elementFromPoint(x, y) === element) hit += 0.5;
            return hit;
          });
          expect(tall).toBeGreaterThanOrEqual(44);
          await page.screenshot({ path: `${process.env.DAN_PICTURES ?? test.info().outputDir}/strip-${width}-${language === "English" ? "en" : "zh"}.png` });
        });
      }
    });
  }

  // The tests above start in their language, so this one taps the switch (DAN-230).
  test.describe("on a phone set to English that taps the switch", () => {
    test.use({ locale: "en-GB", viewport: { width: 390, height: 844 } });

    test("the strip's sentence and button follow 中文 and EN, whole (DAN-230)", async ({ page }) => {
      await fresh(page, "pearl-party", "Pearl Party");
      const ribbon = page.getByTestId("demo-ribbon");
      const strip = async (sentence: string, again: string) => {
        for (const words of [ribbon.getByText(sentence, { exact: true }), ribbon.getByRole("button", { name: again, exact: true })]) {
          await expect(words).toBeVisible();
          // Nothing of it is cut off. (Polled: a word that has just changed is still easing to its place.)
          await expect.poll(() => words.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
          await expect(words).toBeInViewport({ ratio: 1 });
        }
      };
      const english = ["Demo shop: no card is charged, and orders are deleted after 2 hours.", "Start again"] as const;
      await strip(...english);
      await page.getByRole("button", { name: "中文", exact: true }).click();
      await strip("示範店：不會扣款，訂單會在 2 小時後刪除。", "重新開始");
      await page.getByRole("button", { name: "EN", exact: true }).click();
      await strip(...english);
    });
  });

  test("a demo table's old link still reaches Takoyaki Party", async ({ page }) => {
    await page.goto("/?table=5");
    await expect(page).toHaveURL(/\/demo$/);
    await expect(page.getByTestId("shop-hero")).toContainText("Takoyaki Party");
  });
});
