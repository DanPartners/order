import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { cloud, cloudCommand, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, type CloudShop } from "./cloud-shop";

/**
 * Book a table (DAN-157), against a real Dan cloud, each test on a shop of its
 * own (e2e/cloud-shop.ts) that Dan moves to Dan Pro, with table service on,
 * tables with seats and Take bookings online on. A guest books from the
 * shop's home, gets the booking with a link to its page, and cancels it there.
 * Two guests after the last table at the same time: one gets it, the other is
 * told the time has just gone and is shown the times again.
 *
 * DAN_PICTURES=<folder> also saves pictures of each step there.
 */
test.skip(!cloudShopOn, cloudShopSkip);
// A running cloud takes up to a minute and a half to put a shop on Dan Pro.
test.describe.configure({ timeout: 180_000 });

const pictures = process.env.DAN_PICTURES ?? "";

async function picture(page: Page, name: string) {
  if (!pictures) return;
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${pictures}/${name}.png` });
}

/** Every day, starts from 12:00 to 21:00 (London), the spec's defaults otherwise. */
const RULES = {
  online: true,
  hours: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, from: "12:00", to: "21:00" })),
  closed: [],
  minutes: 90,
  every: 15,
  daysAhead: 30,
  noticeMinutes: 60,
  largestParty: 8,
};

const SETTINGS = "mutation($i: BookingSettingsInput!) { setBookingSettings(input: $i) { online } }";

/**
 * A Dan Pro shop with table service on and these tables, taking bookings online. A running cloud takes up the
 * new plan within a minute and a half: until then the settings are refused (`feature_locked`), so they are tried again.
 */
async function bookingShop(request: APIRequestContext, label: string, tables: { id: string; name: string; seats: number }[]): Promise<CloudShop> {
  const shop = await makeCloudShop(request, label);
  await owner(request, shop.token, "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", {
    s: { ...serving("collection"), table: true },
  });
  await owner(request, shop.token, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id } } }", {
    p: { areas: [], tables: tables.map((table) => ({ ...table, areaId: null })), withSeats: true },
  });
  cloudCommand(["shop", "plan", shop.address, "pro"]);
  await expect(async () => {
    const answer = await request.post(`${cloud}/graphql`, { headers: { authorization: `Bearer ${shop.token}` }, data: { query: SETTINGS, variables: { i: RULES } } });
    expect(((await answer.json()) as { errors?: unknown[] }).errors).toBeUndefined();
  }).toPass({ timeout: 90_000, intervals: [3_000] });
  return shop;
}

/** Tomorrow in London, YYYY-MM-DD: its 19:00 is always still to come. */
function tomorrow(): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());
  const next = new Date(`${today}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

/** The Book a table page, with nothing kept from before. */
async function openBooking(page: Page, shop: CloudShop) {
  await page.goto(`/${shop.address}/book`);
  await expect(page.getByTestId("book-form")).toBeVisible();
}

/** Two people, tomorrow at 19:00, and the guest's details. */
async function fillBooking(page: Page, guest: { name: string; phone: string; email: string }) {
  await page.getByTestId("book-party").selectOption("2");
  await page.getByTestId("book-day").selectOption(tomorrow());
  await page.getByTestId("book-time").filter({ hasText: /^19:00$/ }).click();
  await expect(page.getByTestId("book-time").filter({ hasText: /^19:00$/ })).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("book-name").fill(guest.name);
  await page.getByTestId("book-phone").fill(guest.phone);
  await page.getByTestId("book-email").fill(guest.email);
}

test("a guest books a table and cancels it from the booking page", async ({ page, request }) => {
  const shop = await bookingShop(request, "book", [
    { id: "t1", name: "1", seats: 2 },
    { id: "t2", name: "2", seats: 4 },
  ]);

  // Book a table, in the hero beside the address and phone.
  await page.goto(`/${shop.address}`);
  await expect(page.getByTestId("book-table")).toBeVisible();
  await picture(page, "book-hero");
  await page.getByTestId("book-table").click();
  await expect(page).toHaveURL(new RegExp(`/${shop.address}/book$`));
  await expect(page.getByTestId("book-form")).toBeVisible();
  await expect(page.getByTestId("book-party").locator("option")).toHaveCount(8);
  await expect(page.getByTestId("book-privacy")).toContainText(`${shop.name} uses your details to manage your booking. Dan emails you the confirmation. How your details are used`);
  await expect(page.getByTestId("book-privacy").getByRole("link")).toHaveAttribute("href", "https://www.dan.partners/privacy/#order");

  await fillBooking(page, { name: "Ada Lovelace", phone: "07700 900123", email: "ada@e2e.example" });
  await page.getByTestId("book-note").fill("A high chair, please");
  await picture(page, "book-form");
  await page.getByTestId("book-submit").click();

  // Booked at once: the booking, the shop, and the email on its way. The guest never sees the table.
  const booked = page.getByTestId("booked");
  await expect(booked).toBeVisible();
  await expect(page.getByTestId("booked-number")).toHaveText(/^Booking \d{4}$/);
  await expect(booked).toContainText("Tomorrow, 19:00");
  await expect(booked).toContainText("2 people");
  await expect(booked).toContainText(shop.name);
  await expect(booked).toContainText("Your email is on its way to ada@e2e.example.");
  await picture(page, "book-booked");

  // The booking's own page: not to be found by search engines, and Cancel booking until the start.
  await page.getByTestId("booked-link").click();
  await expect(page).toHaveURL(new RegExp(`/${shop.address}/booking/[0-9a-f]{64}$`));
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  const status = page.getByTestId("booking-status");
  await expect(status).toHaveAttribute("data-state", "booked");
  await expect(status).toContainText("Booked. See you then!");
  await expect(status).toContainText("Tomorrow, 19:00");
  await picture(page, "booking-page");
  await page.getByTestId("booking-cancel").click();
  await expect(page.getByTestId("booking-cancel-sure")).toBeVisible();
  await page.getByTestId("booking-cancel-yes").click();
  await expect(status).toHaveAttribute("data-state", "cancelled");
  await expect(status).toContainText("Cancelled. You cancelled this booking.");
  await expect(page.getByTestId("booking-cancel")).toHaveCount(0);
  await picture(page, "booking-cancelled");

  // Opened again later, it still says so.
  await page.reload();
  await expect(page.getByTestId("booking-status")).toHaveAttribute("data-state", "cancelled");
});

test("a time that has just gone says so and shows the times again", async ({ browser, request }) => {
  // One table: whoever books 19:00 first has it.
  const shop = await bookingShop(request, "last", [{ id: "t1", name: "1", seats: 2 }]);
  const first = await (await browser.newContext()).newPage();
  const second = await (await browser.newContext()).newPage();
  await openBooking(first, shop);
  await openBooking(second, shop);
  await fillBooking(first, { name: "Ada Lovelace", phone: "07700 900123", email: "ada@e2e.example" });
  await fillBooking(second, { name: "Grace Hopper", phone: "07700 900456", email: "grace@e2e.example" });

  await first.getByTestId("book-submit").click();
  await expect(first.getByTestId("booked")).toBeVisible();

  await second.getByTestId("book-submit").click();
  await expect(second.getByTestId("book-error")).toHaveText("That time has just gone. Pick another.");
  // The day's times again, without 19:00 (the table is held 19:00 to 20:30), and nothing picked.
  await expect(second.getByTestId("book-time").filter({ hasText: /^12:00$/ })).toBeVisible();
  await expect(second.getByTestId("book-time").filter({ hasText: /^19:00$/ })).toHaveCount(0);
  await expect(second.getByTestId("book-time").and(second.locator('[aria-pressed="true"]'))).toHaveCount(0);
  // What the guest typed stays.
  await expect(second.getByTestId("book-name")).toHaveValue("Grace Hopper");
  await picture(second, "book-slot-taken");

  // Another time books.
  await second.getByTestId("book-time").filter({ hasText: /^17:00$/ }).click();
  await second.getByTestId("book-submit").click();
  await expect(second.getByTestId("booked")).toContainText("Tomorrow, 17:00");
});
