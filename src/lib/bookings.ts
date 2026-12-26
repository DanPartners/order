import { unknownField, unknownInput } from "./api-error";
import { call } from "./api";
import { COPY, errorKey, type CopyKey } from "./i18n";
import type { Locale } from "./storage";

/*
 * Book a table (DAN-157): the cloud's guest API and what the pages need to
 * show it. Dan picks the table; the guest never sees which.
 */

/** Whether the shop offers Book a table, and its choices. Missing from an older cloud: not offered. */
export type BookingOffer = { offered: boolean; largestParty: number; daysAhead: number };

/** A day the guest can book; `full` when no table is free for the party all day. */
export type BookingDay = { day: string; full: boolean };

export type BookingState = "booked" | "seated" | "cancelled" | "no_show";

/** A booking as its guest sees it: no phone, email or table. */
export type PublicBooking = {
  number: number;
  name: string;
  party: number;
  /** RFC 3339, UTC. */
  start: string;
  minutes: number;
  state: BookingState;
  cancelledBy: "guest" | "staff" | null;
  /** Booked, and its start has not come. */
  canCancel: boolean;
  /**
   * The last email about it has not gone (DAN-211, text 53). Asked of Book
   * only, and missing from an older cloud.
   */
  emailFailed?: boolean;
};

export type BookTableInput = {
  party: number;
  start: string;
  name: string;
  phone: string;
  email: string;
  note: string | null;
  locale: Locale;
  /** The press's key (DAN-211, text 57), so that it books once however often it is sent (`booking-key.ts`). */
  sendKey?: string;
};

const BOOKING = "number name party start minutes state cancelledBy canCancel";

/** The days from today to Book up to, without closed dates and days with no times. */
export async function getBookingDays(party: number): Promise<BookingDay[]> {
  return (await call<{ bookingDays: BookingDay[] }>("query BookingDays($party: Int!) { bookingDays(party: $party) { day full } }", { party })).bookingDays;
}

/** The times on a London day (YYYY-MM-DD) with a table free for the party, as RFC 3339. */
export async function getBookingTimes(day: string, party: number): Promise<string[]> {
  return (await call<{ bookingTimes: string[] }>("query BookingTimes($day: String!, $party: Int!) { bookingTimes(day: $day, party: $party) }", { day, party })).bookingTimes;
}

/**
 * Whether the cloud says of a new booking that its email did not go (DAN-211,
 * text 53). A cloud from before refuses the field before it books anything, and
 * is asked again without it.
 */
let saysEmail = true;
/**
 * Whether the cloud takes a key with Book, found out the same way. Its own
 * flag, not an order's (`knowsSendKeys`): a cloud can take an order's key and
 * not yet a booking's.
 */
let takesKeys = true;
export const knowsBookingKeys = () => takesKeys;

/** Books, confirmed at once. Answers the booking and the token for its page. `slot_taken`: the time went meanwhile. */
export async function bookTable(input: BookTableInput): Promise<{ token: string; booking: PublicBooking }> {
  try {
    return (await call<{ bookTable: { token: string; booking: PublicBooking } }>(
      `mutation BookTable($input: BookTableInput!) { bookTable(input: $input) { token booking { ${BOOKING}${saysEmail ? " emailFailed" : ""} } } }`,
      { input: takesKeys ? input : { ...input, sendKey: undefined } },
    )).bookTable;
  } catch (error) {
    if (takesKeys && input.sendKey && unknownInput(error) === "sendKey") {
      takesKeys = false;
      return bookTable(input);
    }
    if (!saysEmail || !unknownField(error) || !(error as Error).message.includes('"emailFailed"')) throw error;
    saysEmail = false;
    return bookTable(input);
  }
}

/** The booking a guest's link opens. `booking_gone` when the link no longer works. */
export async function getBooking(token: string): Promise<PublicBooking> {
  return (await call<{ booking: PublicBooking }>(`query Booking($token: String!) { booking(token: $token) { ${BOOKING} } }`, { token })).booking;
}

/** Cancels with the guest's link, until the start (`too_late`). */
export async function cancelMyBooking(token: string): Promise<PublicBooking> {
  return (await call<{ cancelMyBooking: PublicBooking }>(`mutation CancelMyBooking($token: String!) { cancelMyBooking(token: $token) { ${BOOKING} } }`, { token })).cancelMyBooking;
}

/** A booking link's code: 64 hex characters. Anything else is not looked up. */
export function isBookingToken(value: string): boolean {
  return /^[0-9a-f]{64}$/.test(value);
}

/** The party sizes a guest can pick online: 1 to the shop's largest. */
export function partyChoices(largest: number): number[] {
  return Array.from({ length: Math.max(0, Math.floor(largest)) }, (_, index) => index + 1);
}

/** The London day an instant falls on, YYYY-MM-DD. */
export function londonDay(at: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

const WEEKDAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAYS_ZH = ["日", "一", "二", "三", "四", "五", "六"];
const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Sat 19 Dec" (12月19日（六）). */
function shortDate(day: string, locale: Locale): string {
  const date = new Date(`${day}T12:00:00Z`);
  const weekday = date.getUTCDay();
  return locale === "zh-Hant"
    ? `${date.getUTCMonth() + 1}月${date.getUTCDate()}日（${WEEKDAYS_ZH[weekday]}）`
    : `${WEEKDAYS_EN[weekday]} ${date.getUTCDate()}\u00a0${MONTHS_EN[date.getUTCMonth()]}`;
}

/** "Today" or "Tomorrow" (今天, 明天); none for any other day. */
function nearName(day: string, locale: Locale, today: string): string | null {
  const days = Math.round((new Date(`${day}T12:00:00Z`).getTime() - new Date(`${today}T12:00:00Z`).getTime()) / 86_400_000);
  const zh = locale === "zh-Hant";
  if (days === 0) return zh ? "今天" : "Today";
  if (days === 1) return zh ? "明天" : "Tomorrow";
  return null;
}

/** A day as the guest picks it: "Today", "Tomorrow", or "Sat 19 Dec" (今天, 明天, 12月19日（六）). */
export function dayLabel(day: string, locale: Locale, today: string): string {
  return nearName(day, locale, today) ?? shortDate(day, locale);
}

/**
 * The day that counts as picked once the days are known (DAN-211, text 53):
 * the first open one when the form opens, and after that the guest's own,
 * whatever becomes of it. "" when nothing was open to offer.
 */
export function pickedDayAfter(picked: string | null, days: BookingDay[]): string {
  return picked ?? days.find((entry) => !entry.full)?.day ?? "";
}

/** Under the Day box when the picked day has no table left: "Saturday 26 December is now full. Choose another day." */
export function fullDaySentence(day: string, locale: Locale, today: string): string {
  const long = () => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(new Date(`${day}T12:00:00Z`)).replace(",", "").replace(/(\d) /, "$1\u00a0");
  const name = nearName(day, locale, today) ?? (locale === "zh-Hant" ? shortDate(day, locale) : long());
  return COPY[locale].bookDayFull.replace("{day}", name);
}

/** A time from the cloud (RFC 3339) on London's clock: "19:00". */
export function londonTime(at: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(at));
}

/**
 * A booking's day and time in London, as the guest reads it: "Sat 19 Dec, 19:30"
 * or "12月19日（六） 19:30". Today and tomorrow carry the date too, so that a
 * screenshot or a page left open is right on any day (DAN-211, text 53).
 */
export function bookingWhen(start: string, locale: Locale, today: string): string {
  const day = londonDay(new Date(start));
  const parts = [nearName(day, locale, today), shortDate(day, locale), londonTime(start)].filter(Boolean);
  if (locale !== "zh-Hant") return parts.join(", ");
  return parts.join(" ");
}

/** A booking's number as staff and emails say it: "Booking 0042". The page pads it, as orders. */
export function bookingLabel(number: number): string {
  return String(number).padStart(4, "0");
}

export const REFUSALS: Record<string, CopyKey> = {
  slot_taken: "errSlotTaken",
  already_booked: "errAlreadyBooked",
  bookings_full: "errBookingsFull",
  bookings_off: "errBookingsOff",
  rate_limited: "errBookingLimited",
  booking_gone: "errBookingGone",
  too_late: "errTooLate",
  bad_booking: "errBadBooking",
  time_not_offered: "errTimeNotOffered",
};

/** The words for a refusal from the booking API; anything else as the rest of the site says it. */
export function bookingErrorKey(code: string): CopyKey {
  return REFUSALS[code] ?? errorKey(code);
}

/**
 * What stands on the booking's page after a refused cancel, once it has been
 * loaded again (DAN-211, text 53): by how the booking stands, not by the
 * refusal's code, and never "check your details", as there are none here.
 */
export function cancelRefusalKey(code: string, state: BookingState): CopyKey | null {
  if (state === "cancelled") return null;
  // `wrong_state`: staff seated it or marked it missed, also where it could not be loaded again to show it.
  if (state !== "booked" || code === "wrong_state") return "bookingNotCancellable";
  return code === "bad_booking" ? "errGeneric" : bookingErrorKey(code);
}

/** A field the guest still has to put right before Book. */
export type BookingProblem = "time" | "name" | "phone" | "email" | "note";

/**
 * What the form still needs, checked as the cloud checks it: a time picked,
 * a name of 1 to 60 characters, a phone of 7 to 15 digits, an email the
 * cloud can send to, and a note of up to 200 characters.
 */
export function bookingProblems(details: { start: string | null; name: string; phone: string; email: string; note: string }): BookingProblem[] {
  const problems: BookingProblem[] = [];
  if (!details.start) problems.push("time");
  const name = details.name.trim();
  if (!name || [...name].length > 60) problems.push("name");
  const digits = details.phone.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) problems.push("phone");
  if (!emailLooksRight(details.email)) problems.push("email");
  if ([...details.note.trim()].length > 200) problems.push("note");
  return problems;
}

/** The cloud's check for an email it sends to (`auth::valid_email` and the bill email's refused characters). */
export function emailLooksRight(value: string): boolean {
  const email = value.trim();
  const at = email.indexOf("@");
  if (at < 1 || email.length > 200) return false;
  const domain = email.slice(at + 1);
  return domain.includes(".") && !domain.startsWith(".") && !/[\s,;<>"]/.test(email);
}
