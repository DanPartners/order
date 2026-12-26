import { describe, expect, it } from "vitest";
import { bookingErrorKey, bookingLabel, bookingProblems, bookingWhen, cancelRefusalKey, dayLabel, fullDaySentence, londonDay, londonTime, partyChoices, pickedDayAfter } from "./bookings";
import { COPY } from "./i18n";

describe("Book a table (DAN-157)", () => {
  it("offers a party of one up to the largest the shop takes online", () => {
    expect(partyChoices(8)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(partyChoices(1)).toEqual([1]);
    expect(partyChoices(0)).toEqual([]);
  });

  it("names a day as Today, Tomorrow or the date, in English and Chinese", () => {
    expect(dayLabel("2026-12-15", "en", "2026-12-15")).toBe("Today");
    expect(dayLabel("2026-12-16", "en", "2026-12-15")).toBe("Tomorrow");
    expect(dayLabel("2026-12-19", "en", "2026-12-15")).toBe("Sat 19\u00a0Dec");
    expect(dayLabel("2027-01-01", "en", "2026-12-31")).toBe("Tomorrow");
    expect(dayLabel("2027-01-04", "en", "2026-12-31")).toBe("Mon 4\u00a0Jan");
    expect(dayLabel("2026-12-15", "zh-Hant", "2026-12-15")).toBe("今天");
    expect(dayLabel("2026-12-16", "zh-Hant", "2026-12-15")).toBe("明天");
    expect(dayLabel("2026-12-19", "zh-Hant", "2026-12-15")).toBe("12月19日（六）");
  });

  it("knows the London day an instant falls on, across midnight and the clock change", () => {
    expect(londonDay(new Date("2026-12-15T23:30:00Z"))).toBe("2026-12-15");
    expect(londonDay(new Date("2027-06-30T23:30:00Z"))).toBe("2027-07-01");
  });

  it("shows a time from the cloud as London's clock does, in winter and summer", () => {
    expect(londonTime("2026-12-16T19:00:00.000Z")).toBe("19:00");
    expect(londonTime("2027-07-01T18:00:00.000Z")).toBe("19:00");
    expect(londonTime("2027-03-28T01:00:00.000Z")).toBe("02:00");
  });

  it("says a booking's day and time, and its number as staff say it", () => {
    // Today and tomorrow carry their date too: a screenshot, or a page left open, stays right (DAN-211, text 53).
    expect(bookingWhen("2026-12-25T19:00:00.000Z", "en", "2026-12-24")).toBe("Tomorrow, Fri 25\u00a0Dec, 19:00");
    expect(bookingWhen("2026-12-25T19:00:00.000Z", "zh-Hant", "2026-12-24")).toBe("明天 12月25日（五） 19:00");
    expect(bookingWhen("2026-12-25T19:00:00.000Z", "en", "2026-12-25")).toBe("Today, Fri 25\u00a0Dec, 19:00");
    expect(bookingWhen("2026-12-25T19:00:00.000Z", "zh-Hant", "2026-12-25")).toBe("今天 12月25日（五） 19:00");
    expect(bookingWhen("2026-12-19T12:30:00.000Z", "en", "2026-12-15")).toBe("Sat 19\u00a0Dec, 12:30");
    expect(bookingWhen("2026-12-19T12:30:00.000Z", "zh-Hant", "2026-12-15")).toBe("12月19日（六） 12:30");
    expect(bookingLabel(42)).toBe("0042");
    expect(bookingLabel(12345)).toBe("12345");
  });

  it("offers the first open day when the form opens, and after that leaves the day to the guest (DAN-211, text 53)", () => {
    const days = [
      { day: "2026-12-25", full: true },
      { day: "2026-12-26", full: false },
      { day: "2026-12-27", full: false },
    ];
    expect(pickedDayAfter(null, days)).toBe("2026-12-26");
    // Picked, it stays: full now, or gone from the list, no other day is taken in its place.
    expect(pickedDayAfter("2026-12-27", days)).toBe("2026-12-27");
    expect(pickedDayAfter("2026-12-25", days)).toBe("2026-12-25");
    expect(pickedDayAfter("2026-12-24", days)).toBe("2026-12-24");
    // Nothing was open when the form opened: nothing is picked, and no later answer picks for the guest.
    expect(pickedDayAfter(null, [{ day: "2026-12-25", full: true }])).toBe("");
    expect(pickedDayAfter("", days)).toBe("");
  });

  it("says that the picked day is full, by name (DAN-211, text 53)", () => {
    expect(fullDaySentence("2026-12-25", "en", "2026-12-25")).toBe("Today is now full. Choose another day.");
    expect(fullDaySentence("2026-12-26", "en", "2026-12-25")).toBe("Tomorrow is now full. Choose another day.");
    expect(fullDaySentence("2026-12-26", "en", "2026-12-20")).toBe("Saturday 26\u00a0December is now full. Choose another day.");
    expect(fullDaySentence("2027-01-04", "en", "2026-12-25")).toBe("Monday 4\u00a0January is now full. Choose another day.");
    expect(fullDaySentence("2026-12-25", "zh-Hant", "2026-12-25")).toBe("今天已滿座，請選另一天。");
    expect(fullDaySentence("2026-12-26", "zh-Hant", "2026-12-25")).toBe("明天已滿座，請選另一天。");
    expect(fullDaySentence("2026-12-26", "zh-Hant", "2026-12-20")).toBe("12月26日（六）已滿座，請選另一天。");
  });

  it("after a refused cancel, goes by how the booking stands, never by 'check your details' (DAN-211, text 53)", () => {
    expect(cancelRefusalKey("bad_booking", "seated")).toBe("bookingNotCancellable");
    expect(cancelRefusalKey("unreachable", "no_show")).toBe("bookingNotCancellable");
    expect(cancelRefusalKey("too_late", "booked")).toBe("errTooLate");
    expect(cancelRefusalKey("unreachable", "booked")).toBe("unreachable");
    expect(cancelRefusalKey("bad_booking", "booked")).toBe("errGeneric");
    // Cancelled after all: the card says it.
    expect(cancelRefusalKey("unreachable", "cancelled")).toBeNull();
    // Staff seated it or marked it missed, and it could not be loaded again: said all the same.
    expect(cancelRefusalKey("wrong_state", "booked")).toBe("bookingNotCancellable");
  });

  it("finds what the guest still has to give before Book, as the cloud checks it", () => {
    const good = { start: "2026-12-16T19:00:00.000Z", name: "Ada Lovelace", phone: "07700 900123", email: "ada@example.com", note: "" };
    expect(bookingProblems(good)).toEqual([]);
    expect(bookingProblems({ ...good, start: null })).toEqual(["time"]);
    expect(bookingProblems({ ...good, name: "  " })).toEqual(["name"]);
    expect(bookingProblems({ ...good, name: "A".repeat(61) })).toEqual(["name"]);
    expect(bookingProblems({ ...good, phone: "12345" })).toEqual(["phone"]);
    expect(bookingProblems({ ...good, phone: "+44 7700 900123" })).toEqual([]);
    expect(bookingProblems({ ...good, phone: "1".repeat(16) })).toEqual(["phone"]);
    expect(bookingProblems({ ...good, email: "" })).toEqual(["email"]);
    expect(bookingProblems({ ...good, email: "ada at example" })).toEqual(["email"]);
    expect(bookingProblems({ ...good, email: "ada@example" })).toEqual(["email"]);
    expect(bookingProblems({ ...good, email: "a da@example.com" })).toEqual(["email"]);
    expect(bookingProblems({ ...good, note: "x".repeat(201) })).toEqual(["note"]);
    expect(bookingProblems({ start: null, name: "", phone: "", email: "", note: "" })).toEqual(["time", "name", "phone", "email"]);
  });

  it("says each refusal in the guest's words, and the rest as the site does", () => {
    expect(COPY.en[bookingErrorKey("slot_taken")]).toBe("That time has just gone. Choose another.");
    expect(bookingErrorKey("already_booked")).toBe("errAlreadyBooked");
    expect(bookingErrorKey("bookings_full")).toBe("errBookingsFull");
    expect(bookingErrorKey("bookings_off")).toBe("errBookingsOff");
    expect(bookingErrorKey("rate_limited")).toBe("errBookingLimited");
    expect(bookingErrorKey("booking_gone")).toBe("errBookingGone");
    expect(bookingErrorKey("too_late")).toBe("errTooLate");
    expect(bookingErrorKey("bad_booking")).toBe("errBadBooking");
    // A time the shop no longer offers is not a mistake in what the guest typed (DAN-211, text 53).
    expect(COPY.en[bookingErrorKey("time_not_offered")]).toBe("This time is no longer offered. Choose another.");
    expect(COPY["zh-Hant"][bookingErrorKey("time_not_offered")]).toBe("此時段已不再提供，請另選時間。");
    expect(bookingErrorKey("unreachable")).toBe("unreachable");
    expect(bookingErrorKey("something_new")).toBe("errGeneric");
  });
});
