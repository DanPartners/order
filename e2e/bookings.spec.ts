import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { cloud, cloudCommand, cloudShopOn, cloudShopSkip, makeCloudShop, owner, serving, type CloudShop } from "./cloud-shop";
import { spills } from "./spills";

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
  closed: [] as string[],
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
async function bookingShop(request: APIRequestContext, label: string, tables: { id: string; name: string; seats: number }[], rules: typeof RULES = RULES): Promise<CloudShop> {
  const shop = await makeCloudShop(request, label);
  await owner(request, shop.token, "mutation($s: OrderingSettingsInput!) { updateOrderingSettings(settings: $s) { __typename } }", {
    s: { ...serving("collection"), table: true },
  });
  await owner(request, shop.token, "mutation($p: FloorPlanInput!) { saveFloorPlan(plan: $p) { tables { id } } }", {
    p: { areas: [], tables: tables.map((table) => ({ ...table, areaId: null })), withSeats: true },
  });
  cloudCommand(["shop", "plan", shop.address, "pro"]);
  await expect(async () => {
    const answer = await request.post(`${cloud}/graphql`, { headers: { authorization: `Bearer ${shop.token}` }, data: { query: SETTINGS, variables: { i: rules } } });
    expect(((await answer.json()) as { errors?: unknown[] }).errors).toBeUndefined();
  }).toPass({ timeout: 90_000, intervals: [3_000] });
  return shop;
}

const londonToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());

/** The day this many days after London's today, YYYY-MM-DD. */
const daysOn = (ahead: number) => new Date(Date.parse(`${londonToday()}T12:00:00Z`) + ahead * 86_400_000).toISOString().slice(0, 10);

/*
 * Tomorrow in London, worked out once as each test starts, so that a run across
 * midnight books and reads one day throughout: its 19:00 is always still to come.
 */
let next = "";
const tomorrow = () => next;
test.beforeEach(() => {
  next = daysOn(1);
});

/** What the page calls that day: Tomorrow, or Today once midnight has passed. */
const dayWord = () => (tomorrow() === londonToday() ? "Today" : "Tomorrow");

/** Every day the shop looks ahead to is closed: nothing at all is open. */
function nothingOpen(): typeof RULES {
  return { ...RULES, daysAhead: 7, closed: Array.from({ length: 9 }, (_, ahead) => daysOn(ahead)) };
}

/** One start a day can be filled with one booking: it holds its table past the last start. */
const SHORT = { ...RULES, hours: RULES.hours.map((period) => ({ ...period, from: "18:00", to: "19:00" })) };

/** Open the whole day, with no notice: a booking can be made for a few minutes from now at any hour. */
const ALL_DAY = { ...RULES, noticeMinutes: 0, hours: RULES.hours.map((period) => ({ ...period, from: "00:00", to: "23:45" })) };

/**
 * The first start at least ten minutes from now, so that its guest can still cancel. Staff can seat it at once: it is on
 * today, or, late in the evening, less than two hours ahead.
 */
const soonStart = () => new Date(Math.ceil((Date.now() + 600_000) / 900_000) * 900_000).toISOString();

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A booking made for tomorrow, as its guest reads it: "Tomorrow, Sat 26 Dec, 19:00" (DAN-211, text 53). */
function tomorrowAt(time: string): string {
  const date = new Date(`${tomorrow()}T12:00:00Z`);
  return `${dayWord()}, ${WEEKDAYS[date.getUTCDay()]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}, ${time}`;
}

/** A London time on a day, as the cloud takes it. */
function londonInstant(day: string, time: string): string {
  const asUtc = new Date(`${day}T${time}:00Z`);
  const shown = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(asUtc);
  return new Date(asUtc.getTime() - (shown === time ? 0 : 3_600_000)).toISOString();
}

/** Staff take a booking by telephone, as the dashboard does. */
async function staffBooks(request: APIRequestContext, shop: CloudShop, time: string, party: number, phone = "07700 900999"): Promise<string> {
  const { makeBooking } = await owner<{ makeBooking: { id: string } }>(request, shop.token, "mutation($i: BookingInput!) { makeBooking(input: $i) { id } }", {
    i: { name: "By telephone", phone, party, start: londonInstant(tomorrow(), time) },
  });
  return makeBooking.id;
}

/** A guest's booking for two, tomorrow at 19:00 where no start is given, made without the page: the link's code, and the id staff know it by. */
async function guestBooked(request: APIRequestContext, shop: CloudShop, name: string, phone: string, start = londonInstant(tomorrow(), "19:00")): Promise<{ token: string; id: string }> {
  const answer = await request.post(`${cloud}/graphql?shop=${shop.address}`, {
    headers: { origin: "http://localhost:3001", "do-connecting-ip": caller() },
    data: {
      query: "mutation($i: BookTableInput!) { bookTable(input: $i) { token } }",
      variables: { i: { party: 2, start, name, phone, email: "guest@e2e.example", note: null, locale: "en" } },
    },
  });
  const body = (await answer.json()) as { data?: { bookTable: { token: string } }; errors?: unknown };
  expect(body.errors, JSON.stringify(body.errors)).toBeUndefined();
  const { token } = body.data!.bookTable;
  const { bookings } = await owner<{ bookings: { id: string; name: string }[] }>(request, shop.token, "query($d: String!) { bookings(day: $d) { id name } }", {
    d: new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date(start)),
  });
  return { token, id: bookings.find((booking) => booking.name === name)!.id };
}

/** A made-up caller address: the cloud counts tries to book and to cancel by address. */
const caller = () => `10.${1 + Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`;

/** A page of its own address. */
async function ownAddress(page: Page): Promise<Page> {
  const from = caller();
  await page.route(`${cloud}/graphql**`, (route) => route.continue({ headers: { ...route.request().headers(), "do-connecting-ip": from } }));
  return page;
}

// Each test's page at an address of its own, so that no run meets the cloud's limit on tries from one.
test.beforeEach(async ({ page }) => {
  await ownAddress(page);
});

/** At both phones and in both languages: nothing spills, and a picture where DAN_PICTURES names a folder. Ends in English. */
async function look(page: Page, state: string) {
  const was = page.viewportSize()!;
  for (const [width, height] of [[390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    for (const language of ["zh-Hant", "en"]) {
      await page.locator(`[data-language="${language}"]`).click();
      await expect(page.locator(".ss-collapse[data-moving]")).toHaveCount(0);
      await expect.poll(() => spills(page), { message: `${state}, ${width}px wide, in ${language}`, timeout: 6_000 }).toEqual([]);
      await page.evaluate(() => window.scrollTo(0, 0));
      if (pictures) await page.screenshot({ path: `${pictures}/${state}-${width}-${language === "en" ? "en" : "zh"}.png`, fullPage: true, animations: "disabled" });
    }
  }
  await page.setViewportSize(was);
}

/** The foot of the form, above Book, at the small phone in both languages. Ends in English. */
async function lookAtFoot(page: Page, state: string) {
  const was = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: 568 });
  for (const language of ["zh-Hant", "en"]) {
    await page.locator(`[data-language="${language}"]`).click();
    await expect(page.locator(".ss-collapse[data-moving]")).toHaveCount(0);
    await page.getByTestId("book-submit").scrollIntoViewIfNeeded();
    await expect.poll(() => spills(page), { message: `${state}, 320px wide, in ${language}`, timeout: 6_000 }).toEqual([]);
    if (pictures) await page.screenshot({ path: `${pictures}/${state}-320-${language === "en" ? "en" : "zh"}.png`, animations: "disabled" });
  }
  await page.setViewportSize(was);
}

/** Cuts the answers to these calls while `on`: the page hears nothing, as on a bad line. */
async function badLine(page: Page, operation: string) {
  const line = { on: false, asked: 0 };
  await page.route(`${cloud}/graphql**`, (route) => {
    if (!(route.request().postData() ?? "").includes(`${operation}(`)) return route.fallback();
    line.asked += 1;
    return line.on ? route.abort("connectionreset") : route.fallback();
  });
  return line;
}

const comeBack = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
const backOnline = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("online")));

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
  // As many people as the biggest table seats, and no more (DAN-211, text 24).
  await expect(page.getByTestId("book-party").locator("option")).toHaveCount(4);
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
  await expect(booked).toContainText(tomorrowAt("19:00"));
  await expect(booked).toContainText("2 people");
  await expect(booked).toContainText(shop.name);
  await expect(booked).toContainText("Your email is on its way to ada@e2e.example.");
  await look(page, "booked-tomorrow");

  // The booking's own page: not to be found by search engines, and Cancel booking until the start.
  await page.getByTestId("booked-link").click();
  await expect(page).toHaveURL(new RegExp(`/${shop.address}/booking/[0-9a-f]{64}$`));
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  const status = page.getByTestId("booking-status");
  await expect(status).toHaveAttribute("data-state", "booked");
  await expect(status).toContainText("Booked. See you then!");
  await expect(status).toContainText(tomorrowAt("19:00"));
  await picture(page, "booking-page");
  await page.getByTestId("booking-cancel").click();
  await expect(page.getByTestId("booking-cancel-sure")).toBeVisible();
  await page.getByTestId("booking-cancel-yes").click();
  await expect(status).toHaveAttribute("data-state", "cancelled");
  await expect(status).toContainText("You cancelled this booking.");
  await expect(page.getByTestId("booking-cancel")).toHaveCount(0);
  await picture(page, "booking-cancelled");

  // Opened again later, it still says so.
  await page.reload();
  await expect(page.getByTestId("booking-status")).toHaveAttribute("data-state", "cancelled");
});

test("a time that has just gone says so and shows the times again", async ({ browser, request }) => {
  // One table: whoever books 19:00 first has it.
  const shop = await bookingShop(request, "last", [{ id: "t1", name: "1", seats: 2 }]);
  const first = await ownAddress(await (await browser.newContext()).newPage());
  const second = await ownAddress(await (await browser.newContext()).newPage());
  await openBooking(first, shop);
  await openBooking(second, shop);
  await fillBooking(first, { name: "Ada Lovelace", phone: "07700 900123", email: "ada@e2e.example" });
  await fillBooking(second, { name: "Grace Hopper", phone: "07700 900456", email: "grace@e2e.example" });

  await first.getByTestId("book-submit").click();
  await expect(first.getByTestId("booked")).toBeVisible();

  await second.getByTestId("book-submit").click();
  await expect(second.getByTestId("book-error")).toHaveText("That time has just gone. Choose another.");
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
  await expect(second.getByTestId("booked")).toContainText(tomorrowAt("17:00"));
});

test("a time the shop no longer offers is said so, and the times on offer now are shown (DAN-211, text 53)", async ({ page, request }) => {
  const shop = await bookingShop(request, "hours", [{ id: "t1", name: "1", seats: 2 }]);
  await openBooking(page, shop);
  await fillBooking(page, { name: "Ann Lee", phone: "07700 900123", email: "ann@e2e.example" });
  // The hours end earlier while the guest types.
  await owner(request, shop.token, SETTINGS, { i: { ...RULES, hours: RULES.hours.map((period) => ({ ...period, to: "17:00" })) } });
  await page.getByTestId("book-submit").click();

  const error = page.getByTestId("book-error");
  await expect(error).toHaveText("This time is no longer offered. Choose another.");
  await expect(page.getByTestId("book-time").filter({ hasText: /^17:00$/ })).toBeVisible();
  await expect(page.getByTestId("book-time").filter({ hasText: /^19:00$/ })).toHaveCount(0);
  await expect(page.getByTestId("book-day")).toHaveValue(tomorrow());
  await expect(page.getByTestId("book-name")).toHaveValue("Ann Lee");
  await lookAtFoot(page, "book-time-not-offered");
  await page.locator('[data-language="zh-Hant"]').click();
  await expect(error).toHaveText("此時段已不再提供，請另選時間。");
  await page.locator('[data-language="en"]').click();

  await page.getByTestId("book-time").filter({ hasText: /^17:00$/ }).click();
  await page.getByTestId("book-submit").click();
  await expect(page.getByTestId("booked")).toContainText(tomorrowAt("17:00"));
});

test("the day a guest picked fills up while they type: it stays, says Full, and no other day is taken", async ({ page, request }) => {
  const shop = await bookingShop(request, "fills", [{ id: "t1", name: "1", seats: 2 }], SHORT);
  await openBooking(page, shop);
  await page.getByTestId("book-day").selectOption(tomorrow());
  await page.getByTestId("book-time").filter({ hasText: /^18:00$/ }).click();
  await page.getByTestId("book-name").fill("Ann Lee");
  await page.getByTestId("book-phone").fill("07700 900123");
  await page.getByTestId("book-email").fill("ann@e2e.example");

  await staffBooks(request, shop, "18:00", 2);
  await page.getByTestId("book-submit").click();
  await expect(page.getByTestId("book-error")).toHaveText("That time has just gone. Choose another.");

  const day = page.getByTestId("book-day");
  await expect(page.getByTestId("book-day-full")).toHaveText(`${dayWord()} is now full. Choose another day.`);
  await expect(day).toHaveValue(tomorrow());
  await expect(day.locator("option:checked")).toHaveText(`${dayWord()} · Full`);
  await expect(page.getByTestId("book-time")).toHaveCount(0);
  await expect(page.getByTestId("book-form")).not.toContainText("Choose a time.");
  await expect(page.getByTestId("book-name")).toHaveValue("Ann Lee");
  await look(page, "form-full-day");

  // Pressed again, nothing is booked for another day.
  await page.getByTestId("book-submit").click();
  await expect(day).toHaveValue(tomorrow());
  await expect(page.getByTestId("booked")).toHaveCount(0);
  const { bookings } = await owner<{ bookings: { name: string }[] }>(request, shop.token, "query($d: String!) { bookings(day: $d, days: 7) { name } }", { d: tomorrow() });
  expect(bookings.map((booking) => booking.name)).toEqual(["By telephone"]);

  // Another day is the guest's to pick.
  const next = await day.locator("option:not(:disabled)").last().getAttribute("value");
  await day.selectOption(next!);
  await expect(page.getByTestId("book-day-full")).toHaveCount(0);
  await expect(page.getByTestId("book-time").first()).toBeVisible();
});

test("the picked day stays through another number of people, and a day the restaurant closes leaves the box empty", async ({ page, request }) => {
  const shop = await bookingShop(request, "stays", [
    { id: "t1", name: "1", seats: 2 },
    { id: "t2", name: "2", seats: 4 },
  ], SHORT);
  await staffBooks(request, shop, "18:00", 4);
  await openBooking(page, shop);
  const day = page.getByTestId("book-day");
  const at = page.getByTestId("book-time").filter({ hasText: /^18:00$/ });
  await day.selectOption(tomorrow());
  await at.click();
  await page.getByTestId("book-name").fill("Ann Lee");

  await page.getByTestId("book-party").selectOption("4");
  await expect(page.getByTestId("book-day-full")).toHaveText(`${dayWord()} is now full. Choose another day.`);
  await expect(day).toHaveValue(tomorrow());
  await expect(page.getByTestId("book-time")).toHaveCount(0);
  // And back: the day has its times again, the picked one still picked.
  await page.getByTestId("book-party").selectOption("2");
  await expect(at).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("book-name")).toHaveValue("Ann Lee");

  // Closed by the restaurant: gone from the list at the next look.
  await owner(request, shop.token, SETTINGS, { i: { ...SHORT, closed: [tomorrow()] } });
  await page.getByTestId("book-party").selectOption("1");
  await expect(day.locator(`option[value="${tomorrow()}"]`)).toHaveCount(0);
  await expect(day).toHaveValue("");
  await expect(page.getByTestId("book-time")).toHaveCount(0);
  await expect(page.getByTestId("book-day-full")).toHaveCount(0);
});

test("days and times that could not be loaded say so where they belong, and are asked for again", async ({ page, request }) => {
  const shop = await bookingShop(request, "line", [{ id: "t1", name: "1", seats: 2 }]);
  const days = await badLine(page, "BookingDays");
  const times = await badLine(page, "BookingTimes");
  days.on = true;
  await openBooking(page, shop);
  const form = page.getByTestId("book-form");
  const noDays = page.getByTestId("book-days-failed");
  await expect(noDays).toContainText("The days could not be loaded.");
  await expect(form).not.toContainText("There are no days");
  await expect(form).not.toContainText("No times left");
  await expect(page.getByTestId("book-error")).toHaveCount(0);
  await page.getByTestId("book-name").fill("Ann Lee");
  await look(page, "form-days-not-loaded");

  // Still no line: the message stays.
  await noDays.getByRole("button", { name: "Try again" }).click();
  await expect.poll(() => days.asked).toBeGreaterThan(1);
  await expect(noDays).toBeVisible();
  days.on = false;
  await noDays.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("book-day")).toBeVisible();
  await expect(noDays).toHaveCount(0);
  await expect(page.getByTestId("book-time").first()).toBeVisible();

  // The times, and the phone coming back online by itself. The day after tomorrow, which the page has not picked by
  // itself at any hour: late in the evening today is over and tomorrow is picked already, so choosing it asks for nothing.
  const later = daysOn(2);
  times.on = true;
  await page.getByTestId("book-day").selectOption(later);
  const noTimes = page.getByTestId("book-times-failed");
  await expect(noTimes).toContainText("The times could not be loaded.");
  await expect(form).not.toContainText("No times left");
  await expect(page.getByTestId("book-error")).toHaveCount(0);
  await expect(noTimes.getByRole("button", { name: "Try again" })).toBeVisible();
  times.on = false;
  await backOnline(page);
  await expect(page.getByTestId("book-time").first()).toBeVisible();
  await expect(noTimes).toHaveCount(0);

  // And on coming back to the page.
  days.on = true;
  await page.getByTestId("book-party").selectOption("1");
  await expect(noDays).toBeVisible();
  days.on = false;
  await comeBack(page);
  await expect(page.getByTestId("book-day")).toHaveValue(later);
  await expect(page.getByTestId("book-name")).toHaveValue("Ann Lee");
});

test("at midnight in London the days are loaded again and named by the new day", async ({ page, request }) => {
  const shop = await bookingShop(request, "night", [{ id: "t1", name: "1", seats: 2 }]);
  const days = await badLine(page, "BookingDays");
  await page.clock.install();
  await openBooking(page, shop);
  const day = page.getByTestId("book-day");
  await day.selectOption(tomorrow());
  await expect(day.locator("option:checked")).toHaveText(dayWord());
  const asked = days.asked;
  // Only the page's clock moves, to a minute past the coming midnight.
  const midnight = Date.parse(londonInstant(tomorrow(), "00:00"));
  await page.clock.fastForward(midnight - Date.now() + 60_000);
  await expect(day.locator("option:checked")).toHaveText("Today");
  await expect.poll(() => days.asked).toBeGreaterThan(asked);
  await expect(day).toHaveValue(tomorrow());
});

test("a booking page left open shows what staff did when the guest comes back to it", async ({ page, context, request }) => {
  const shop = await bookingShop(request, "open", [
    { id: "t1", name: "1", seats: 2 },
    { id: "t2", name: "2", seats: 2 },
  ]);
  await owner(request, shop.token, "mutation($p: ShopPatch!) { updateShop(patch: $p) { phone } }", { p: { phone: "0118 496 0123" } });
  const first = await guestBooked(request, shop, "Ann Lee", "07700 900123");
  const second = await guestBooked(request, shop, "Bo Chan", "07700 900456");
  const line = await badLine(page, "Booking");

  // The first load fails: today's words, and a button.
  line.on = true;
  await page.goto(`/${shop.address}/booking/${first.token}`);
  const problem = page.getByTestId("booking-problem");
  await expect(problem).toContainText("The shop could not be reached.");
  await expect(problem.getByRole("button", { name: "Try again" })).toBeVisible();
  line.on = false;
  await backOnline(page);
  const status = page.getByTestId("booking-status");
  await expect(status).toContainText(tomorrowAt("19:00"));
  await expect(status).toContainText("Booked. See you then!");

  // A look that fails changes nothing.
  line.on = true;
  const failed = page.waitForEvent("requestfailed", (sent) => (sent.postData() ?? "").includes("Booking("));
  await comeBack(page);
  await failed;
  // The page hears of it just after the browser does.
  await page.waitForTimeout(500);
  await expect(status).toContainText("Booked. See you then!");
  line.on = false;

  await owner(request, shop.token, "mutation($id: ID!) { cancelBooking(id: $id, reason: \"The kitchen is shut\") { id } }", { id: first.id });
  await comeBack(page);
  await expect(status).toContainText("The shop cancelled this booking.");

  // Moved to another time, then an ended link. The shop changes it with no email on it, so nothing goes out and the old link lasts: its end is stood in.
  const other = await context.newPage();
  await other.goto(`/${shop.address}/booking/${second.token}`);
  const theirs = other.getByTestId("booking-status");
  await expect(theirs).toContainText(tomorrowAt("19:00"));
  await owner(request, shop.token, "mutation($id: ID!, $i: BookingInput!) { changeBooking(id: $id, input: $i) { id } }", {
    id: second.id,
    i: { name: "Bo Chan", phone: "07700 900456", party: 2, start: londonInstant(tomorrow(), "12:30") },
  });
  await backOnline(other);
  await expect(theirs).toContainText(tomorrowAt("12:30"));
  await other.route(`${cloud}/graphql**`, (route) =>
    route.fulfill({ json: { data: null, errors: [{ message: "This link has ended.", extensions: { code: "booking_gone" } }] }, headers: { "access-control-allow-origin": "*" } }),
  );
  await comeBack(other);
  const ended = other.getByTestId("booking-problem");
  await expect(ended).toContainText("This booking link no longer works. Use the link in your latest email, or call us.");
  await expect(ended.getByRole("link", { name: "0118 496 0123" })).toBeVisible();
  await expect(ended.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await expect(theirs).toHaveCount(0);
});

test("a booking email's link opens in the email's language, and so does the shop from there, unless one was chosen by hand", async ({ page, request }) => {
  const shop = await bookingShop(request, "tongue", [{ id: "t1", name: "1", seats: 2 }]);
  // The address a Chinese email carries (DAN-211, text 68), on an English phone that has not been here.
  const { token } = await guestBooked(request, shop, "Ann Lee", "07700 900123");
  await page.goto(`/${shop.address}/booking/${token}?lang=zh`);
  const status = page.getByTestId("booking-status");
  await expect(status).toContainText("已訂座，屆時見！");
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-Hant");
  await expect(page.locator('[data-language="zh-Hant"]')).toHaveAttribute("aria-pressed", "true");

  // The shop's other pages stay in it, also opened by their own address.
  await status.locator("xpath=..").getByRole("link", { name: shop.name }).click();
  await expect(page).toHaveURL(new RegExp(`/${shop.address}$`));
  await expect(page.getByTestId("book-table")).toHaveText(/訂座/);
  await openBooking(page, shop);
  await expect(page.getByRole("heading", { name: "訂座" })).toBeVisible();

  // Chosen by hand, it beats the link from then on.
  await page.locator('[data-language="en"]').click();
  await page.goto(`/${shop.address}/booking/${token}?lang=zh`);
  await expect(status).toContainText("Booked. See you then!");
});

test("a cancel refused because staff marked the booking seated says so, and shows how it stands", async ({ page, request }) => {
  const tables = [
    { id: "t1", name: "1", seats: 2 },
    { id: "t2", name: "2", seats: 2 },
  ];
  // Bookings soon after now: staff can seat one only on its own day, or from two hours before its start.
  const shop = await bookingShop(request, "seated", tables, ALL_DAY);
  const made = await guestBooked(request, shop, "Ann Lee", "07700 900123", soonStart());
  await page.goto(`/${shop.address}/booking/${made.token}`);
  const status = page.getByTestId("booking-status");
  await page.getByTestId("booking-cancel").click();
  await expect(page.getByTestId("booking-cancel-sure")).toBeVisible();
  await owner(request, shop.token, "mutation($id: ID!) { seatBooking(id: $id) { id } }", { id: made.id });
  await page.getByTestId("booking-cancel-yes").click();

  // A shop with no phone number first: no sentence says to call.
  const error = page.getByTestId("booking-error");
  await expect(error).toHaveText("This booking can no longer be cancelled online.");
  await expect(status).toHaveAttribute("data-state", "seated");
  await expect(page.getByTestId("booking-cancel-sure")).toHaveCount(0);
  await expect(page.getByTestId("booking-cancel")).toHaveCount(0);
  await expect(status).not.toContainText("Check your details");

  await owner(request, shop.token, "mutation($p: ShopPatch!) { updateShop(patch: $p) { phone } }", { p: { phone: "0118 496 0123" } });
  // Another guest, at the shop once it has a number.
  const second = await guestBooked(request, shop, "Bo Chan", "07700 900456", soonStart());
  await page.goto(`/${shop.address}/booking/${second.token}`);
  await page.getByTestId("booking-cancel").click();
  await owner(request, shop.token, "mutation($id: ID!) { seatBooking(id: $id) { id } }", { id: second.id });
  await page.getByTestId("booking-cancel-yes").click();
  await expect(error).toHaveText("This booking can no longer be cancelled online. Call us.");
  await expect(status).toHaveAttribute("data-state", "seated");
  await expect(status.getByRole("link", { name: "0118 496 0123" })).toBeVisible();
  await look(page, "booking-cancel-refused");
});

test("a party that no day has a table for is told so, and whom to call, and Book says it again", async ({ page, request }) => {
  // Tables of 2 and 4, and the bigger one is taken on the only day open: every day is full for four. More than the biggest
  // table seats cannot be chosen at all (DAN-211, text 24).
  const shop = await bookingShop(
    request,
    "small",
    [
      { id: "t1", name: "1", seats: 2 },
      { id: "t2", name: "2", seats: 4 },
    ],
    { ...SHORT, daysAhead: 1, closed: [londonToday()] },
  );
  await staffBooks(request, shop, "18:00", 4);
  await openBooking(page, shop);
  const line = page.getByTestId("book-none-free");
  await expect(page.getByTestId("book-time").first()).toBeVisible();
  await expect(line).toHaveCount(0);
  await expect(page.getByTestId("book-party").locator("option")).toHaveCount(4);
  await page.getByTestId("book-party").selectOption("4");

  // A shop with no phone number: nothing says to call.
  await expect(line).toHaveText("No free table on any day for this many people.");
  await expect(line.getByRole("link")).toHaveCount(0);
  // Not the sentence for one day that filled up: no day is open at all.
  await expect(page.getByTestId("book-day-full")).toHaveCount(0);
  await expect(page.getByTestId("book-time")).toHaveCount(0);

  await owner(request, shop.token, "mutation($p: ShopPatch!) { updateShop(patch: $p) { phone } }", { p: { phone: "0118 496 0123" } });
  await page.reload();
  await page.getByTestId("book-party").selectOption("4");
  await expect(line).toContainText("No free table on any day for this many people. Call us.");
  await expect(line.getByRole("link", { name: "0118 496 0123" })).toHaveAttribute("href", "tel:01184960123");
  await look(page, "form-none-free");

  // Book: the line is marked as what is missing, comes into view, and is announced.
  await page.setViewportSize({ width: 320, height: 568 });
  await page.getByTestId("book-name").fill("Ann Lee");
  await page.getByTestId("book-phone").fill("07700 900123");
  await page.getByTestId("book-email").fill("ann@e2e.example");
  await page.getByTestId("book-submit").scrollIntoViewIfNeeded();
  await expect(line).not.toBeInViewport();
  await expect(line.getByRole("alert")).toHaveCount(0);
  await page.getByTestId("book-submit").click();
  await expect(line.getByRole("alert")).toHaveText("No free table on any day for this many people. Call us.");
  await expect(line).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId("booked")).toHaveCount(0);
  if (pictures) await page.screenshot({ path: `${pictures}/form-none-free-after-book-320-en.png` });
  await page.locator('[data-language="zh-Hant"]').click();
  await expect(line).toContainText("所有日子都沒有適合這個人數的空枱，請致電。");
  await page.getByTestId("book-submit").scrollIntoViewIfNeeded();
  await page.getByTestId("book-submit").click();
  await expect(line).toBeInViewport({ ratio: 1 });
  if (pictures) await page.screenshot({ path: `${pictures}/form-none-free-after-book-320-zh.png` });

  // A party that fits: the line goes.
  await page.getByTestId("book-party").selectOption("2");
  await expect(line).toHaveCount(0);
});

test("a guest whose Book got no answer presses again and has the one booking, also after a reload", async ({ page, request }) => {
  // A table more than the two guests take, so that 19:00 can still be chosen again after each.
  const shop = await bookingShop(request, "lost", [
    { id: "t1", name: "1", seats: 2 },
    { id: "t2", name: "2", seats: 2 },
    { id: "t3", name: "3", seats: 2 },
  ]);
  // The booking reaches the cloud, and its answer is dropped on the way back (DAN-211, text 57).
  let lose = true;
  await page.route(`${cloud}/graphql**`, async (route) => {
    if (!lose || !(route.request().postData() ?? "").includes("BookTable(")) return route.fallback();
    lose = false;
    const answer = await route.fetch({ headers: { ...route.request().headers(), origin: new URL(page.url()).origin, "do-connecting-ip": caller() } });
    expect(await answer.json(), "the shop took the booking").toMatchObject({ data: { bookTable: { token: expect.any(String) } } });
    await route.abort("connectionreset");
  });
  const names = async () =>
    (await owner<{ bookings: { name: string }[] }>(request, shop.token, "query($d: String!) { bookings(day: $d, days: 7) { name } }", { d: tomorrow() })).bookings.map((booking) => booking.name);
  await openBooking(page, shop);
  await fillBooking(page, { name: "Ann Lee", phone: "07700 900123", email: "ann@e2e.example" });
  const error = page.getByTestId("book-error");
  const maybe = page.getByTestId("book-maybe");
  const kept = page.getByTestId("book-maybe-kept");
  const words = "Your booking may have gone through. Look in your email before you book again.";

  await page.getByTestId("book-submit").click();
  await expect(error).toContainText("The shop could not be reached.");
  // The same details would get the same booking: nothing is said until one is changed.
  await expect(maybe).toHaveCount(0);
  await page.getByTestId("book-note").fill("A high chair");
  await expect(maybe).toHaveText(words);
  await lookAtFoot(page, "book-answer-lost");
  await page.getByTestId("book-note").fill("");
  await expect(maybe).toHaveCount(0);

  await page.getByTestId("book-submit").click();
  await expect(page.getByTestId("booked")).toContainText(tomorrowAt("19:00"));
  await expect(page.getByTestId("booked-link")).toBeVisible();
  expect(await names()).toEqual(["Ann Lee"]);
  await page.getByTestId("booked-link").click();
  await expect(page.getByTestId("booking-status")).toHaveAttribute("data-state", "booked");

  // Lost, and the page loaded again: said above the days from the start, and the same details give the same booking.
  lose = true;
  await openBooking(page, shop);
  await expect(kept).toHaveCount(0);
  await fillBooking(page, { name: "Bo Chan", phone: "07700 900456", email: "bo@e2e.example" });
  await page.getByTestId("book-submit").click();
  await expect(error).toContainText("The shop could not be reached.");
  await openBooking(page, shop);
  await expect(kept).toHaveText(words);
  await look(page, "form-maybe-kept");
  await fillBooking(page, { name: "Bo Chan", phone: "07700 900456", email: "bo@e2e.example" });
  await page.getByTestId("book-submit").click();
  await expect(page.getByTestId("booked")).toBeVisible();
  expect(await names()).toEqual(["Ann Lee", "Bo Chan"]);

  // Booked, the key is forgotten: the same again is a new wish, and the shop says why not.
  await openBooking(page, shop);
  await expect(kept).toHaveCount(0);
  await fillBooking(page, { name: "Bo Chan", phone: "07700 900456", email: "bo@e2e.example" });
  await page.getByTestId("book-submit").click();
  await expect(error).toHaveText("There is already a booking for this phone number at that time. Choose another time. If it is yours, look in your email.");
  await expect(maybe).toHaveCount(0);
});

test.describe("Book with no time to send shows what is missing (DAN-211, text 53)", () => {
  let shop: CloudShop;
  let taken = "";
  test.use({ viewport: { width: 320, height: 568 } });
  // The day the table for four is taken, for every test here.
  test.beforeEach(() => {
    next = taken;
  });

  test.beforeAll(async ({ request }) => {
    next = taken = daysOn(1);
    shop = await bookingShop(request, "dead", [
      { id: "t1", name: "1", seats: 2 },
      { id: "t2", name: "2", seats: 4 },
    ], SHORT);
    // The only table for four is taken tomorrow: that day is open for two and full for four.
    await staffBooks(request, shop, "18:00", 4);
  });

  /** The form with the guest's details in and tomorrow picked; `sent` counts what Book has sent. */
  async function filled(page: Page) {
    const sent = await badLine(page, "BookTable");
    await openBooking(page, shop);
    await page.getByTestId("book-name").fill("Ann Lee");
    await page.getByTestId("book-phone").fill("07700 900123");
    await page.getByTestId("book-email").fill("ann@e2e.example");
    return sent;
  }

  /** Book, pressed from the foot of the form: `missing` comes into view. */
  async function press(page: Page, missing: Locator) {
    await page.getByTestId("book-submit").scrollIntoViewIfNeeded();
    await expect(missing).not.toBeInViewport();
    await page.getByTestId("book-submit").click();
    await expect(missing).toBeInViewport({ ratio: 1 });
  }

  /** Each press puts the words on the page anew, so that a screen reader says them again. */
  async function saidAgain(page: Page, alert: Locator) {
    await alert.evaluate((node) => node.setAttribute("data-heard", ""));
    await page.getByTestId("book-submit").click();
    await expect(page.locator("[data-heard]")).toHaveCount(0);
    await expect(alert).toBeInViewport({ ratio: 1 });
  }

  /** In both languages, what a press shows: a picture where DAN_PICTURES names a folder. */
  async function pressed(page: Page, state: string, missing: Locator) {
    for (const [language, short] of [["zh-Hant", "zh"], ["en", "en"]]) {
      await page.locator(`[data-language="${language}"]`).click();
      await page.getByTestId("book-submit").click();
      await expect(missing).toBeInViewport({ ratio: 1 });
      await expect(page.locator(".ss-collapse[data-moving]")).toHaveCount(0);
      await expect.poll(() => spills(page), { message: `${state}, in ${language}` }).toEqual([]);
      if (pictures) await page.screenshot({ path: `${pictures}/fix1-${state}-320-${short}.png`, animations: "disabled" });
    }
  }

  test("dead Book: the Day box is empty", async ({ page, request }) => {
    const sent = await filled(page);
    const day = page.getByTestId("book-day");
    await day.selectOption(tomorrow());
    await owner(request, shop.token, SETTINGS, { i: { ...SHORT, closed: [tomorrow()] } });
    await page.getByTestId("book-party").selectOption("1");
    await expect(day).toHaveValue("");
    await expect(day).not.toHaveAttribute("aria-invalid", "true");
    await press(page, day);
    await expect(day).toHaveAttribute("aria-invalid", "true");
    await expect(day).toBeFocused();
    // Pressed again, the box is focused again.
    await page.getByTestId("book-submit").focus();
    await page.getByTestId("book-submit").click();
    await expect(day).toBeFocused();
    await pressed(page, "day-empty", day);
    await expect(page.getByTestId("booked")).toHaveCount(0);
    expect(sent.asked).toBe(0);
    await owner(request, shop.token, SETTINGS, { i: SHORT });
  });

  test("dead Book: the picked day is full for another number of people", async ({ page }) => {
    const sent = await filled(page);
    await page.getByTestId("book-day").selectOption(tomorrow());
    await page.getByTestId("book-party").selectOption("4");
    const full = page.getByTestId("book-day-full");
    await expect(full).toHaveText(`${dayWord()} is now full. Choose another day.`);
    await expect(full).toHaveAttribute("role", "status");
    await press(page, full);
    await expect(full).toHaveAttribute("role", "alert");
    await saidAgain(page, full);
    await pressed(page, "day-full-pressed", full);
    expect(sent.asked).toBe(0);
  });

  test("dead Book: the days are not loaded", async ({ page }) => {
    const days = await badLine(page, "BookingDays");
    days.on = true;
    const sent = await filled(page);
    const failed = page.getByTestId("book-days-failed");
    await expect(failed.getByRole("status")).toHaveText("The days could not be loaded.");
    await press(page, failed);
    await expect(failed.getByRole("alert")).toHaveText("The days could not be loaded.");
    await saidAgain(page, failed.getByRole("alert"));
    await pressed(page, "days-failed-pressed", failed);
    expect(sent.asked).toBe(0);
  });

  test("dead Book: the times are not loaded", async ({ page }) => {
    const times = await badLine(page, "BookingTimes");
    times.on = true;
    const sent = await filled(page);
    await page.getByTestId("book-day").selectOption(tomorrow());
    const failed = page.getByTestId("book-times-failed");
    await expect(failed.getByRole("status")).toHaveText("The times could not be loaded.");
    await press(page, failed);
    await expect(failed.getByRole("alert")).toHaveText("The times could not be loaded.");
    await saidAgain(page, failed.getByRole("alert"));
    await pressed(page, "times-failed-pressed", failed);
    expect(sent.asked).toBe(0);
  });

  test("dead Book: the day has no times left", async ({ page }) => {
    // The day still reads open and its times come back empty, as when the last one goes between the two askings.
    await page.route(`${cloud}/graphql**`, (route) =>
      (route.request().postData() ?? "").includes("BookingTimes(")
        ? route.fulfill({ json: { data: { bookingTimes: [] } }, headers: { "access-control-allow-origin": "*" } })
        : route.fallback(),
    );
    const sent = await filled(page);
    await page.getByTestId("book-day").selectOption(tomorrow());
    const none = page.getByTestId("book-no-times");
    await expect(none).toHaveText("No times left that day. Try another day.");
    await press(page, none);
    await expect(none).toHaveAttribute("role", "alert");
    await saidAgain(page, none);
    await pressed(page, "no-times-pressed", none);
    expect(sent.asked).toBe(0);
  });

  test("dead Book: there is no day at all", async ({ page }) => {
    await page.route(`${cloud}/graphql**`, (route) =>
      (route.request().postData() ?? "").includes("BookingDays(")
        ? route.fulfill({ json: { data: { bookingDays: [] } }, headers: { "access-control-allow-origin": "*" } })
        : route.fallback(),
    );
    const sent = await filled(page);
    const none = page.getByTestId("book-no-days");
    await press(page, none);
    await expect(none).toHaveAttribute("role", "alert");
    await saidAgain(page, none);
    expect(sent.asked).toBe(0);
  });

  test("dead Book: no time is picked from those shown", async ({ page }) => {
    const sent = await filled(page);
    await page.getByTestId("book-day").selectOption(tomorrow());
    await expect(page.getByTestId("book-time").first()).toBeVisible();
    const pick = page.getByTestId("book-pick");
    await page.getByTestId("book-submit").scrollIntoViewIfNeeded();
    await page.getByTestId("book-submit").click();
    await expect(pick).toHaveText("Choose a time.");
    await expect(pick).toHaveAttribute("role", "alert");
    await expect(pick).toBeInViewport({ ratio: 1 });
    await page.getByTestId("book-submit").scrollIntoViewIfNeeded();
    await saidAgain(page, pick);
    await pressed(page, "pick-a-time", pick);
    expect(sent.asked).toBe(0);
  });
});

test("switched off while the page is open: said in place of an older refusal", async ({ page, request }) => {
  const shop = await bookingShop(request, "off", [{ id: "t1", name: "1", seats: 2 }]);
  const sent = await badLine(page, "BookTable");
  await openBooking(page, shop);
  await fillBooking(page, { name: "Ann Lee", phone: "07700 900123", email: "ann@e2e.example" });
  sent.on = true;
  await page.getByTestId("book-submit").click();
  const error = page.getByTestId("book-error");
  await expect(error).toContainText("The shop could not be reached.");

  await owner(request, shop.token, SETTINGS, { i: { ...RULES, online: false } });
  await page.getByTestId("book-party").selectOption("1");
  await expect(error).toHaveText("We are not taking bookings online now. Ask at the shop.");
  const form = page.getByTestId("book-form");
  await expect(form).not.toContainText("could not be reached");
  await expect(form).not.toContainText("could not be loaded");
  await expect(form).not.toContainText("There are no days");
  await expect(form.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await expect(page.getByTestId("book-name")).toHaveValue("Ann Lee");
  await page.getByTestId("book-submit").click();
  await expect(error).toHaveText("We are not taking bookings online now. Ask at the shop.");
  expect(sent.asked).toBe(1);
  await lookAtFoot(page, "fix1-switched-off");
});

test("nothing at all is open: the page says so and gives the shop's number, and nothing is said to have failed (DAN-211, text 53)", async ({ page, request }) => {
  const shop = await bookingShop(request, "closed", [{ id: "t1", name: "1", seats: 2 }], nothingOpen());
  await owner(request, shop.token, "mutation($p: ShopPatch!) { updateShop(patch: $p) { phone } }", { p: { phone: "0118 496 0123" } });
  await openBooking(page, shop);
  const none = page.getByTestId("book-no-days");
  await expect(none).toHaveText("No days can be booked online now. Call us to book.");
  const form = page.getByTestId("book-form");
  await expect(form.getByRole("link", { name: "0118 496 0123" })).toHaveAttribute("href", "tel:01184960123");
  await expect(form).not.toContainText("could not be loaded");
  await expect(form.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await expect(page.getByTestId("book-day")).toHaveCount(0);
  await expect(page.getByTestId("book-time")).toHaveCount(0);
  await look(page, "fix1-nothing-open");
});

test("nothing at all is open at a shop with no phone number: no number, and the sentence names nobody to call (DAN-211, text 53)", async ({ page, request }) => {
  const shop = await bookingShop(request, "shut", [{ id: "t1", name: "1", seats: 2 }], nothingOpen());
  await openBooking(page, shop);
  const none = page.getByTestId("book-no-days");
  await expect(none).toHaveText("There are no days to book online now.");
  const form = page.getByTestId("book-form");
  await expect(form.locator('a[href^="tel:"]')).toHaveCount(0);
  await expect(form).not.toContainText("call us");
  await expect(form).not.toContainText("could not be loaded");
  await look(page, "fix1-nothing-open-no-phone");
  await page.locator('[data-language="zh-Hant"]').click();
  await expect(none).toHaveText("現時沒有可在網上訂座的日子。");
});

test("at a shop with no phone number a refusal names nobody to call, on the form and behind a booking's link (DAN-211, text 53)", async ({ page, request }) => {
  const shop = await bookingShop(request, "quiet", [{ id: "t1", name: "1", seats: 2 }]);
  await openBooking(page, shop);
  await expect(page.getByTestId("book-time").first()).toBeVisible();
  await owner(request, shop.token, SETTINGS, { i: { ...RULES, online: false } });
  await page.getByTestId("book-party").selectOption("1");
  const error = page.getByTestId("book-error");
  await expect(error).toHaveText("We are not taking bookings online now. Ask at the shop.");
  await expect(page.getByTestId("book-form").locator('a[href^="tel:"]')).toHaveCount(0);
  await lookAtFoot(page, "fix1-off-no-phone");

  // Loaded again: what stands in place of the form.
  await page.reload();
  const off = page.getByTestId("book-off");
  await expect(off).toHaveText("We are not taking bookings online now. Ask at the shop.");
  await page.locator('[data-language="zh-Hant"]').click();
  await expect(off).toHaveText("現時不接受網上訂座，請到店舖查詢。");
  await look(page, "fix1-off-page-no-phone");

  // A link from an email that the shop knows nothing of.
  await page.goto(`/${shop.address}/booking/${"0".repeat(64)}`);
  const problem = page.getByTestId("booking-problem");
  await expect(problem).toHaveText("This booking link no longer works. Use the link in your latest email, or ask at the shop.");
  await expect(problem.getByRole("link")).toHaveCount(0);
  await look(page, "fix1-link-gone-no-phone");
  await page.locator('[data-language="zh-Hant"]').click();
  await expect(problem).toHaveText("此訂座連結已失效，請使用最新電郵中的連結，或到店舖查詢。");
});

test("switched off and then another day picked: Book leaves the words that say why in view (DAN-211, text 53)", async ({ page, request }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const shop = await bookingShop(request, "off-day", [{ id: "t1", name: "1", seats: 2 }]);
  const sent = await badLine(page, "BookTable");
  await openBooking(page, shop);
  await fillBooking(page, { name: "Ann Lee", phone: "07700 900123", email: "ann@e2e.example" });
  await owner(request, shop.token, SETTINGS, { i: { ...RULES, online: false } });
  // Another day asks for its times only, so they are what finds that bookings are off.
  await page.getByTestId("book-day").selectOption(daysOn(2));
  const error = page.getByTestId("book-error");
  await expect(error).toHaveText("We are not taking bookings online now. Ask at the shop.");
  await expect(page.locator(".ss-collapse[data-moving]")).toHaveCount(0);
  const book = page.getByTestId("book-submit");
  await book.scrollIntoViewIfNeeded();
  await expect(error).toBeInViewport({ ratio: 1 });
  await book.click();
  // A moment for the page to move, where it should stay.
  await page.waitForTimeout(500);
  await picture(page, "fix2-off-after-book");
  await expect(error).toBeInViewport({ ratio: 1 });
  await expect(book).toBeInViewport();
  expect(sent.asked).toBe(0);
});

test("a largest party of one is said as one person (DAN-211, text 53)", async ({ page, request }) => {
  const shop = await bookingShop(request, "one", [{ id: "t1", name: "1", seats: 2 }]);
  const largestIs = (largestParty: number) => owner(request, shop.token, SETTINGS, { i: { ...RULES, largestParty } });
  /** Two are chosen, the shop comes down to one, and another day's times find it out. */
  async function comeDown(words: string) {
    await openBooking(page, shop);
    await expect(page.getByTestId("book-time").first()).toBeVisible();
    await largestIs(1);
    await page.getByTestId("book-day").selectOption(daysOn(2));
    await expect(page.getByTestId("book-too-many")).toHaveText(words);
  }

  await comeDown("Online we take 1\u00a0person.");
  await look(page, "fix2-one-person-no-phone");

  await largestIs(8);
  await owner(request, shop.token, "mutation($p: ShopPatch!) { updateShop(patch: $p) { phone } }", { p: { phone: "0118 496 0123" } });
  await comeDown("Online we take 1\u00a0person. For more, call us.");
  await look(page, "fix2-one-person");
  await page.getByTestId("book-party").selectOption("1");
  await expect(page.getByTestId("book-too-many")).toHaveCount(0);
});

test.describe("a party the shop no longer takes online is told the new number (DAN-211, text 53)", () => {
  test.use({ viewport: { width: 320, height: 568 } });
  const TABLES = [{ id: "t1", name: "1", seats: 8 }];
  const PHONE = "0118 496 0123";

  async function open(page: Page, request: APIRequestContext, label: string, phone: string | null) {
    const shop = await bookingShop(request, label, TABLES);
    if (phone) await owner(request, shop.token, "mutation($p: ShopPatch!) { updateShop(patch: $p) { phone } }", { p: { phone } });
    await openBooking(page, shop);
    await page.getByTestId("book-party").selectOption("6");
    return shop;
  }

  const largestIs = (request: APIRequestContext, shop: CloudShop, largestParty: number) => owner(request, shop.token, SETTINGS, { i: { ...RULES, largestParty } });

  /** The words for a party that is now too big, and nothing that says something could not be loaded. */
  async function told(page: Page, phone: string | null) {
    const party = page.getByTestId("book-party");
    await expect(party).toHaveValue("");
    await expect(page.getByTestId("book-too-many")).toHaveText(phone ? "Online we take up to 4 people. For more, call us." : "Online we take up to 4 people.");
    const form = page.getByTestId("book-form");
    await expect(form.locator('a[href^="tel:"]')).toHaveCount(phone ? 1 : 0);
    if (phone) await expect(form.locator('a[href^="tel:"]')).toHaveText(phone);
    else await expect(form).not.toContainText("call");
    await expect(form).not.toContainText("could not be loaded");
    await expect(form).not.toContainText("Check your details");
    await expect(form.getByRole("button", { name: "Try again" })).toHaveCount(0);
    await expect(page.getByTestId("book-day")).toHaveCount(0);
    await expect(page.getByTestId("book-time")).toHaveCount(0);
  }

  async function atPhone(page: Page, state: string) {
    for (const [language, short] of [["zh-Hant", "zh"], ["en", "en"]]) {
      await page.locator(`[data-language="${language}"]`).click();
      await page.getByTestId("book-too-many").evaluate((node) => node.scrollIntoView({ block: "center" }));
      await expect(page.locator(".ss-collapse[data-moving]")).toHaveCount(0);
      await expect.poll(() => spills(page), { message: `${state}, in ${language}` }).toEqual([]);
      if (pictures) await page.screenshot({ path: `${pictures}/fix1-${state}-320-${short}.png`, animations: "disabled" });
    }
  }

  test("too many: found when the days are asked again", async ({ page, request }) => {
    const shop = await open(page, request, "many-days", PHONE);
    await page.getByTestId("book-name").fill("Ann Lee");
    await largestIs(request, shop, 4);
    await page.getByTestId("book-party").selectOption("5");
    await told(page, PHONE);
    await expect(page.getByTestId("book-name")).toHaveValue("Ann Lee");
    await atPhone(page, "too-many");

    // A press of Book says it again and marks the box.
    const sent = await badLine(page, "BookTable");
    await page.getByTestId("book-submit").scrollIntoViewIfNeeded();
    await page.getByTestId("book-submit").click();
    const party = page.getByTestId("book-party");
    await expect(party).toBeFocused();
    await expect(party).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByTestId("book-too-many")).toHaveAttribute("role", "alert");
    await expect(page.getByTestId("book-too-many")).toBeInViewport({ ratio: 1 });
    expect(sent.asked).toBe(0);

    await party.selectOption("3");
    await expect(page.getByTestId("book-too-many")).toHaveCount(0);
    await expect(page.getByTestId("book-day")).not.toHaveValue("");
    await expect(party).not.toHaveAttribute("aria-invalid", "true");
    await expect(page.getByTestId("book-name")).toHaveValue("Ann Lee");
  });

  test("too many: found when the times are asked again, at a shop with no phone number", async ({ page, request }) => {
    const shop = await open(page, request, "many-times", null);
    await page.getByTestId("book-day").selectOption(tomorrow());
    await expect(page.getByTestId("book-time").first()).toBeVisible();
    await largestIs(request, shop, 4);
    await page.getByTestId("book-day").selectOption({ index: 2 });
    await told(page, null);
    await atPhone(page, "too-many-no-phone");
    await page.getByTestId("book-party").selectOption("4");
    await expect(page.getByTestId("book-day")).not.toHaveValue("");
  });

  test("too many: found by Book, with what was typed kept", async ({ page, request }) => {
    const sent = await badLine(page, "BookTable");
    const shop = await open(page, request, "many-book", PHONE);
    await page.getByTestId("book-day").selectOption(tomorrow());
    await page.getByTestId("book-time").filter({ hasText: "19:00" }).click();
    await page.getByTestId("book-name").fill("Ann Lee");
    await page.getByTestId("book-phone").fill("07700 900123");
    await page.getByTestId("book-email").fill("ann@e2e.example");
    await largestIs(request, shop, 4);
    await page.getByTestId("book-submit").click();
    await told(page, PHONE);
    // Pressed at the foot: the words at the top are brought into view and read out, or Book looks dead.
    await expect(page.getByTestId("book-too-many")).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId("book-too-many")).toHaveAttribute("role", "alert");
    await expect(page.getByTestId("book-party")).toBeFocused();
    await expect(page.getByTestId("book-party")).toHaveAttribute("aria-invalid", "true");
    if (pictures) await page.screenshot({ path: `${pictures}/fix1-too-many-after-book-320-en.png`, animations: "disabled" });
    await expect(page.getByTestId("book-email")).toHaveValue("ann@e2e.example");
    expect(sent.asked).toBe(1);
    await page.getByTestId("book-party").selectOption("4");
    await expect(page.getByTestId("book-day")).toHaveValue(tomorrow());
    await expect(page.getByTestId("book-error")).toHaveCount(0);
  });

  test("too many: a refusal about something else keeps today's words", async ({ page, request }) => {
    const refuse = { on: "" };
    await page.route(`${cloud}/graphql**`, (route) =>
      refuse.on && (route.request().postData() ?? "").includes(`${refuse.on}(`)
        ? route.fulfill({ json: { errors: [{ message: "no", extensions: { code: "bad_booking" } }] }, headers: { "access-control-allow-origin": "*" } })
        : route.fallback(),
    );
    await open(page, request, "many-other", PHONE);
    await fillBooking(page, { name: "Ann Lee", phone: "07700 900123", email: "ann@e2e.example" });
    await page.getByTestId("book-party").selectOption("6");
    await page.getByTestId("book-time").filter({ hasText: "19:00" }).click();
    refuse.on = "BookTable";
    await page.getByTestId("book-submit").click();
    await expect(page.getByTestId("book-error")).toHaveText("Check your details and try again.");
    await expect(page.getByTestId("book-party")).toHaveValue("6");
    refuse.on = "BookingDays";
    await page.getByTestId("book-party").selectOption("5");
    await expect(page.getByTestId("book-days-failed")).toContainText("The days could not be loaded.");
    await expect(page.getByTestId("book-party")).toHaveValue("5");
    await expect(page.getByTestId("book-too-many")).toHaveCount(0);
  });
});

/** The page taken out of sight, or brought back, as a browser says it. */
const inSight = (page: Page, shown: boolean) =>
  page.evaluate((shown) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (shown ? "visible" : "hidden") });
    document.dispatchEvent(new Event("visibilitychange"));
  }, shown);

/** Every asking of `operation` fails, at once or, while `held`, when it is let go. */
async function slowBadLine(page: Page, operation: string) {
  const line = { held: false, letGo: () => {} };
  await page.route(`${cloud}/graphql**`, async (route) => {
    if (!(route.request().postData() ?? "").includes(`${operation}(`)) return route.fallback();
    if (line.held) await new Promise<void>((resolve) => (line.letGo = resolve));
    await route.abort("connectionreset");
  });
  return line;
}

/** Try again, under `words`: it waits while the shop is asked, and the words stay when that fails too. */
async function triedAgain(page: Page, line: { held: boolean; letGo: () => void }, where: Locator, words: string, state: string) {
  await expect(where).toContainText(words);
  const retry = where.getByRole("button", { name: "Try again" });
  await expect(retry).toBeEnabled();
  line.held = true;
  await retry.click();
  await expect(retry).toBeDisabled();
  await expect(where).toContainText(words);
  await retry.scrollIntoViewIfNeeded();
  if (pictures) {
    for (const [language, short] of [["zh-Hant", "zh"], ["en", "en"]]) {
      await page.locator(`[data-language="${language}"]`).click();
      await where.evaluate((node) => node.scrollIntoView({ block: "center" }));
      await page.screenshot({ path: `${pictures}/fix1-${state}-asking-320-${short}.png`, animations: "disabled" });
    }
  }
  line.held = false;
  line.letGo();
  await expect(retry).toBeEnabled();
  await expect(where).toContainText(words);
}

test.describe("asking again, midnight out of sight, and the date line (DAN-211, text 53)", () => {
  test.use({ viewport: { width: 320, height: 568 } });
  let shop: CloudShop;
  test.beforeAll(async ({ request }) => {
    // Two tables: one test books 19:00 before the last one does.
    shop = await bookingShop(request, "again", [
      { id: "t1", name: "1", seats: 4 },
      { id: "t2", name: "2", seats: 4 },
    ]);
  });

  test("Try again shows that it is asking: the days and the times", async ({ page }) => {
    const days = await slowBadLine(page, "BookingDays");
    await openBooking(page, shop);
    await triedAgain(page, days, page.getByTestId("book-days-failed"), "The days could not be loaded.", "days");
    const fresh = await page.context().newPage();
    const times = await slowBadLine(fresh, "BookingTimes");
    await fresh.setViewportSize({ width: 320, height: 568 });
    await openBooking(fresh, shop);
    await fresh.getByTestId("book-day").selectOption(tomorrow());
    await triedAgain(fresh, times, fresh.getByTestId("book-times-failed"), "The times could not be loaded.", "times");
  });

  test("Try again shows that it is asking: the booking's own page", async ({ page }) => {
    const line = await slowBadLine(page, "Booking");
    await page.goto(`/${shop.address}/booking/${"a".repeat(64)}`);
    await triedAgain(page, line, page.getByTestId("booking-problem"), "The shop could not be reached.", "booking");
  });

  test("midnight out of sight asks nothing until the guest comes back", async ({ page }) => {
    const days = await badLine(page, "BookingDays");
    await page.clock.install();
    await openBooking(page, shop);
    const day = page.getByTestId("book-day");
    await day.selectOption(tomorrow());
    await expect(day.locator("option:checked")).toHaveText(dayWord());
    await inSight(page, false);
    const asked = days.asked;
    await page.clock.fastForward(Date.parse(londonInstant(tomorrow(), "00:00")) - Date.now() + 60_000);
    // Nothing to wait for where nothing should happen: a moment for a request that should not be made.
    await page.waitForTimeout(1_000);
    expect(days.asked).toBe(asked);
    await expect(day.locator("option:checked")).toHaveText(dayWord());
    await inSight(page, true);
    await expect(day.locator("option:checked")).toHaveText("Today");
    await expect.poll(() => days.asked).toBeGreaterThan(asked);
  });

  test("a load that succeeds takes away what an earlier cancel could not reach", async ({ page, request }) => {
    const guest = await guestBooked(request, shop, "Cy Wong", "07700 900789");
    const line = await badLine(page, "Booking");
    await page.goto(`/${shop.address}/booking/${guest.token}`);
    await page.getByTestId("booking-cancel").click();
    line.on = true;
    await page.getByTestId("booking-cancel-yes").click();
    const error = page.getByTestId("booking-error");
    await expect(error).toContainText("The shop could not be reached.");
    line.on = false;
    await comeBack(page);
    await expect(error).toHaveCount(0);
    await expect(page.getByTestId("booking-status")).toContainText("Booked. See you then!");
  });

  test("the number of people stays with its word on the date line", async ({ page }) => {
    /** However narrow the line, the words for the number stand unbroken: a space that does not break is between them (DAN-301). */
    async function unbroken(line: Locator, words: string) {
      await expect(line).toContainText(words);
      const broken = await line.evaluate((node, words) => {
        const texts = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        let all = "";
        const parts: { text: Node; from: number }[] = [];
        for (let text = texts.nextNode(); text; text = texts.nextNode()) {
          parts.push({ text, from: all.length });
          all += text.textContent;
        }
        const point = (at: number) => {
          const part = [...parts].reverse().find((part) => part.from <= at)!;
          return [part.text, at - part.from] as const;
        };
        const range = document.createRange();
        range.setStart(...point(all.lastIndexOf(words)));
        range.setEnd(...point(all.lastIndexOf(words) + words.length - 1));
        const last = document.createRange();
        last.setStart(...point(all.lastIndexOf(words) + words.length - 1));
        last.setEnd(...point(all.lastIndexOf(words) + words.length));
        const widths: number[] = [];
        for (let width = 300; width >= 100; width -= 2) {
          (node as HTMLElement).style.width = `${width}px`;
          if (Math.abs(range.getClientRects()[0].top - last.getClientRects()[0].top) > 2) widths.push(width);
        }
        (node as HTMLElement).style.width = "";
        return widths;
      }, words);
      expect(broken, `widths at which "${words}" breaks`).toEqual([]);
    }

    await openBooking(page, shop);
    await fillBooking(page, { name: "Dee Ng", phone: "07700 900321", email: "dee@e2e.example" });
    await page.getByTestId("book-submit").click();
    const booked = page.getByTestId("booked");
    const line = booked.locator("p").filter({ hasText: "19:00" }).first();
    await unbroken(line, "2\u00a0people");
    await page.locator('[data-language="zh-Hant"]').click();
    await unbroken(line, "2\u00a0位");
    await look(page, "fix1-booked");
    await booked.locator('a[href*="/booking/"]').click();
    const status = page.getByTestId("booking-status").locator("p").filter({ hasText: "19:00" }).first();
    await unbroken(status, "2\u00a0people");
    await page.locator('[data-language="zh-Hant"]').click();
    await unbroken(status, "2\u00a0位");
    await look(page, "fix1-status");
  });
});
