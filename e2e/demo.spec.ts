import { expect, test, type Page } from "@playwright/test";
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

  /** On through the bill's steps to paying: the allergen check ticked, the way to pay chosen where there is a choice (DAN-165), and the details given on the way. */
  async function onToPay(page: Page, name: string, phone: string, payWith: "card" | "at_shop" = "card") {
    const shown = page.getByTestId("checkout-step");
    for (let pressed = 0; pressed < 8; pressed++) {
      const step = await shown.getAttribute("data-step");
      if (step === "pay") break;
      if (step === "check-allergens") await page.getByTestId("allergen-confirm").check();
      if (step === "method") {
        await page.getByTestId(`pay-${payWith}`).check();
        if (await page.getByLabel("Name").count()) {
          await page.getByLabel("Name").fill(name);
          await page.getByLabel("Phone number").fill(phone);
        }
      }
      if (step === "details") {
        await page.getByLabel("Name").fill(name);
        await page.getByLabel("Phone number").fill(phone);
      }
      await page.getByTestId("checkout-next").click();
      await expect(shown).not.toHaveAttribute("data-step", step ?? "");
    }
    await expect(shown).toHaveAttribute("data-step", "pay");
  }

  /** Sends a card order on a demo: the pretend wallet comes up first, and the order goes once it is confirmed. */
  async function payWithWallet(page: Page) {
    await expect(page.getByTestId("paying-by")).toHaveAttribute("data-pay", "card");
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
    await expect(sheet.getByTestId("chooser-allergens")).toContainText("Gluten");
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
    await onToPay(page, "Mei", phone());
    await expect(page.getByTestId("paying-by")).toHaveAttribute("data-pay", "card");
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
    await expect(page.getByTestId("demo-note")).toContainText("moves on by itself");
    // Seen from the shop's side: the demo's board on its dashboard, as its visitor, in a new tab (DAN-111).
    const dashboard = page.getByTestId("demo-dashboard");
    await expect(dashboard).toHaveAccessibleName("Open the shop's dashboard (opens in a new tab)");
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
    await onToPay(page, "Sam", phone(), "at_shop");
    await expect(page.getByTestId("paying-by")).toHaveAttribute("data-pay", "at_shop");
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

  test("on a phone the bill stays up at every step, how to pay included (DAN-165)", async ({ page }) => {
    // A phone's size on any project, so the bill is a sheet over the menu and not beside it.
    await page.setViewportSize({ width: 390, height: 844 });
    await fresh(page, "pearl-party", "Pearl Party");
    await page.getByTestId("choose-3").click();
    await page.getByTestId("chooser-add").click();
    await openBill(page);
    const bill = page.getByTestId("bill");
    const shown = page.getByTestId("checkout-step");
    const seen: string[] = [];
    for (let pressed = 0; pressed < 8; pressed++) {
      const step = (await shown.getAttribute("data-step")) ?? "";
      seen.push(step);
      await expect(bill, step).toHaveAttribute("data-bill-state", "open");
      if (step === "pay") break;
      if (step === "check-allergens") await page.getByTestId("allergen-confirm").check();
      if (step === "method") await page.getByTestId("pay-card").check();
      await page.getByTestId("checkout-next").click();
      await expect(shown).not.toHaveAttribute("data-step", step);
    }
    // Paid by card as it is placed: no details step, they are added on the order page after (DAN-165).
    expect(seen).toEqual(["order", "check-allergens", "method", "pay"]);
    await expect(page.getByTestId("paying-by")).toHaveAttribute("data-pay", "card");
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
    await onToPay(page, "Mei", phone());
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
    // On to how to pay, which comes before any details.
    const shown = page.getByTestId("checkout-step");
    for (let pressed = 0; pressed < 6 && (await shown.getAttribute("data-step")) !== "method"; pressed++) {
      const step = await shown.getAttribute("data-step");
      expect(step).not.toBe("details");
      if (step === "check-allergens") await page.getByTestId("allergen-confirm").check();
      await page.getByTestId("checkout-next").click();
      await expect(shown).not.toHaveAttribute("data-step", step ?? "");
    }
    await expect(shown).toHaveAttribute("data-step", "method");
    await expect(page.getByTestId("pay-card")).toBeVisible();
    await expect(page.getByTestId("pay-at_shop")).toBeVisible();

    // Paying at the counter: the details are a must, on the same step, before the order goes.
    await page.getByTestId("pay-at_shop").check();
    await expect(page.getByLabel("Name")).toBeVisible();
    await expect(page.getByTestId("skip-details")).toHaveCount(0);
    await expect(page.getByLabel("Note for the shop")).toBeVisible();
    await page.getByTestId("checkout-next").click();
    await expect(page.getByText("Enter your name.")).toBeVisible();
    await expect(shown).toHaveAttribute("data-step", "method");

    // Pay by card: no name or phone. The last step says they can be added after. The note stays on how to pay.
    await page.getByTestId("pay-card").check();
    await expect(page.getByLabel("Name")).toHaveCount(0);
    await page.getByLabel("Note for the shop").fill("Less sweet please");
    await page.getByTestId("checkout-next").click();
    await expect(shown).toHaveAttribute("data-step", "pay");
    await expect(page.getByTestId("paying-by")).toHaveAttribute("data-pay", "card");
    await expect(page.getByTestId("details-later")).toHaveText("No name or phone needed now. You can add them on your order page after sending.");
    await expect(page.getByLabel("Note for the shop")).toHaveCount(0);

    // Changed to pay at the counter on the last step: the details are asked for before the order can go.
    await page.getByTestId("change-pay").click();
    await expect(shown).toHaveAttribute("data-step", "method");
    await page.getByTestId("pay-at_shop").check();
    await expect(page.getByLabel("Name")).toBeVisible();
    await page.getByTestId("checkout-next").click();
    await expect(shown).toHaveAttribute("data-step", "method");
    // An address naming the last step still stops where the details are asked.
    await page.evaluate(() => {
      window.location.hash = "pay";
    });
    await expect(shown).toHaveAttribute("data-step", "method");

    // By card again, a note for the shop, and paid with the wallet: sent with no name or phone, and paid.
    await page.getByTestId("pay-card").check();
    await page.getByLabel("Note for the shop").fill("Less sweet please");
    await page.getByTestId("checkout-next").click();
    await expect(shown).toHaveAttribute("data-step", "pay");
    await page.screenshot({ path: test.info().outputPath("pay-step-details-later.png") });
    const sent = page.waitForRequest((request) => request.url().includes("/graphql") && (request.postData() ?? "").includes("placeOrder"));
    await payWithWallet(page);
    const input = (JSON.parse((await sent).postData()!) as { variables: { input: { customerName: string; phone: string; payWith: string; notes: string } } }).variables.input;
    expect(input).toMatchObject({ customerName: "", phone: "", payWith: "card", notes: "Less sweet please" });
    const status = page.getByTestId("order-status");
    await expect(status).toBeVisible({ timeout: 10_000 });
    await expect(status).toHaveAttribute("data-payment", "paid");

    // On the order page: the name and phone are added, and shown with Change.
    const mine = page.getByTestId("my-details");
    await expect(mine).toHaveAttribute("data-given", "no", { timeout: 10_000 });
    await mine.getByLabel("Name").fill("Mei");
    await mine.getByLabel("Phone number").fill(phone());
    await mine.getByTestId("my-details-save").click();
    await expect(mine).toHaveAttribute("data-given", "yes");
    await expect(mine.getByTestId("my-details-shown")).toContainText("Mei");
    await expect(mine.getByTestId("my-details-change")).toHaveText("Change");
  });

  test("beside the bill on a computer, the pay card's title keeps one line next to Change, which is the size of Back (DAN-189)", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await fresh(page, "pearl-party", "Pearl Party");
    await page.getByTestId("choose-3").click();
    await page.getByTestId("chooser-add").click();
    await expect(page.getByTestId("checkout-step")).toBeVisible();
    await onToPay(page, "", "", "card");
    // A second action is one size wherever it is: the way back above, and Change in the card.
    const size = (id: string) => page.getByTestId(id).evaluate((element) => getComputedStyle(element).fontSize);
    expect(await size("change-pay")).toBe(await size("checkout-back"));
    // The tag leaves the title its line. Wider, it pushed "Pay now by card" onto two in the bill's 328px.
    const lines = await page.getByTestId("paying-by-title").evaluate((element) => Math.round(element.getBoundingClientRect().height / parseFloat(getComputedStyle(element).lineHeight)));
    expect(lines).toBe(1);
    // Still a thumb's height.
    expect((await page.getByTestId("change-pay").boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });

  test("a demo table's old link still reaches Takoyaki Party", async ({ page }) => {
    await page.goto("/?table=5");
    await expect(page).toHaveURL(/\/demo$/);
    await expect(page.getByTestId("shop-hero")).toContainText("Takoyaki Party");
  });
});
