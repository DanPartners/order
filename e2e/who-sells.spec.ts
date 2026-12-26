import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { toPay } from "./checkout";
import { cloud, cloudShopOn, cloudShopSkip, makeCloudShop, owner, SOLE_TRADER, standInStripe, type CloudShop } from "./cloud-shop";
import { spills } from "./spills";

/**
 * Who sells (DAN-312), against a real Dan cloud with Stripe stood in for: the
 * business behind the shop, as its owner gave it, at the foot of every page,
 * above the button that places the order and on the order's bill; only the
 * parts that are filled in; and a shop whose owner has not said yet.
 * DAN_PICTURES=<folder> also saves pictures there.
 */
test.skip(!cloudShopOn, cloudShopSkip);
test.describe.configure({ timeout: Number(process.env.T ?? 90_000) });

const SHOP_PHONE = "0118 496 0123";
/** A company with everything the law wants shown, and names as long as real ones are. */
const COMPANY = {
  kind: "company", legalName: "Harbour Kitchen & Provisions (Reading) Limited", companyNumber: "1234567", registeredIn: "england_and_wales",
  registeredOffice: "Unit 4, 128 Northumberland Avenue, Reading, RG2 7PW", businessAddress: "12 High Street, Reading, RG1 2AB",
  email: "orders@harbour-kitchen.example", vatNumber: "123 4567 82", allowed: true,
};

const pictures = process.env.DAN_PICTURES ?? "";
async function picture(page: Page, name: string) {
  if (!pictures) return;
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${pictures}/${name}.png` });
}

/** A phone of its own, on an address of its own, 320 wide. */
async function phone(page: Page) {
  const caller = `10.132.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  await page.route(`${cloud}/graphql**`, (route) => route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": caller } }));
  await standInStripe(page);
  await page.setViewportSize({ width: 320, height: 568 });
}
const speak = (page: Page, language: "en" | "zh") => page.getByRole("button", { name: language === "en" ? "EN" : "中文", exact: true }).first().click();
const nothingSpills = (page: Page, where: string) => expect.poll(() => spills(page), { message: `${where}, 320px wide`, timeout: 6_000 }).toEqual([]);

/** Egg fried rice to collect, up to the step that places the order, to pay at the counter. */
async function rice(page: Page) {
  await page.getByRole("button", { name: /^(Add: |加入.*)81 / }).first().click();
  await page.getByTestId("basket-bar").click();
  await toPay(page, { payWith: "at_shop" });
}

test("a company is named in full at the foot of every page, above the button, and on the order's bill", async ({ page, request }) => {
  const shop = await makeCloudShop(request, "sells", COMPANY);
  await owner(request, shop.token, "mutation($p: ShopPatch!) { updateShop(patch: $p) { __typename } }", { p: { phone: SHOP_PHONE } });
  const IN = {
    en: {
      foot:
        `Sold by ${COMPANY.legalName}, trading as ${shop.name}. Registered in England and Wales, company no. 01234567. Registered office: ${COMPANY.registeredOffice}. ` +
        `Business address: ${COMPANY.businessAddress}. VAT number: GB123456782. ${COMPANY.email} ${SHOP_PHONE}`,
      buying: `You are buying from ${COMPANY.legalName}, trading as ${shop.name}. Placing this order means you agree to pay £3.90.`,
    },
    zh: {
      foot:
        `由 ${COMPANY.legalName}（以 ${shop.name} 名義營業）銷售。於英格蘭及威爾斯註冊，公司編號 01234567。註冊辦事處：${COMPANY.registeredOffice}。` +
        `營業地址：${COMPANY.businessAddress}。增值稅號碼：GB123456782。${COMPANY.email} ${SHOP_PHONE}`,
      buying: `你正向 ${COMPANY.legalName}（以 ${shop.name} 名義營業）購買。落單即表示你同意支付 £3.90。`,
    },
  };
  await phone(page);
  const foot = page.getByTestId("foot-seller");
  for (const language of ["en", "zh"] as const) {
    await page.goto(`/${shop.address}`);
    await speak(page, language);
    await expect(foot).toHaveText(IN[language].foot);
    await expect(foot.getByRole("link", { name: COMPANY.email })).toHaveAttribute("href", `mailto:${COMPANY.email}`);
    await expect(foot.getByRole("link", { name: SHOP_PHONE })).toHaveAttribute("href", "tel:01184960123");
    await foot.scrollIntoViewIfNeeded();
    await nothingSpills(page, `the foot, in ${language}`);
    await picture(page, `sells-foot-${language}`);

    await rice(page);
    const seller = page.getByTestId("summary-seller");
    await expect(seller).toHaveText(IN[language].buying);
    await seller.scrollIntoViewIfNeeded();
    await nothingSpills(page, `the last step, in ${language}`);
    await picture(page, `sells-step-${language}`);

    await page.getByRole("textbox", { name: /^(Name|姓名)/ }).fill("Ann Lee");
    await page.getByRole("textbox", { name: /^(Phone number|電話號碼)/ }).fill(`07700 900${200 + Math.floor(Math.random() * 700)}`);
    await page.getByTestId("send-order").click();
    const bill = page.getByTestId("bill-seller");
    await expect(bill).toHaveText(IN[language].foot, { timeout: 20_000 });
    await expect(page.getByTestId("bill-not-proof")).toHaveText(language === "en" ? "Not paid yet. Pay at the counter." : "尚未付款。請到櫃檯付款。");
    await expect(foot).toHaveText(IN[language].foot);
    await bill.scrollIntoViewIfNeeded();
    await nothingSpills(page, `the order's bill, in ${language}`);
    await picture(page, `sells-bill-${language}`);
  }
});

test("only what is filled in is said: a sole trader has no company number, and a shop with no phone gives none", async ({ page, request }) => {
  const shop = await makeCloudShop(request, "trader", SOLE_TRADER);
  await phone(page);
  await page.goto(`/${shop.address}`);
  await expect(page.getByTestId("foot-seller")).toHaveText(`Sold by Mei Chan, trading as ${shop.name}. Business address: 12 High Street, Reading, RG1 2AB. hello@mei.example`);
});

test("a shop whose owner has not said who runs it is named by its own name, and a demo names nobody", async ({ page, request }) => {
  const shop = await makeCloudShop(request, "unsaid", null);
  await phone(page);
  await page.goto(`/${shop.address}`);
  await expect(page.getByTestId("foot-company")).toBeVisible();
  await expect(page.getByTestId("foot-seller")).toHaveCount(0);
  await rice(page);
  await expect(page.getByTestId("summary-seller")).toHaveText(`You are buying from ${shop.name}. Placing this order means you agree to pay £3.90.`);
});

test("the owner's new address is on the next page a customer opens", async ({ page, request }) => {
  const shop = await makeCloudShop(request, "moved", SOLE_TRADER);
  await phone(page);
  await page.goto(`/${shop.address}`);
  await expect(page.getByTestId("foot-seller")).toContainText("12 High Street");
  await saves(request, shop, { ...SOLE_TRADER, businessAddress: "3 Station Road, Reading, RG1 1LX", allowed: false });
  await page.reload();
  await expect(page.getByTestId("foot-seller")).toContainText("3 Station Road, Reading, RG1 1LX", { timeout: 15_000 });
});

const saves = (request: APIRequestContext, shop: CloudShop, business: Record<string, unknown>) =>
  owner(request, shop.token, "mutation($b: BusinessInput!) { saveBusiness(input: $b) { __typename } }", { b: business });
