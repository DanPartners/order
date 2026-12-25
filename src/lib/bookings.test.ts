import { describe, expect, it } from "vitest";
import { bookingErrorKey, bookingLabel, bookingProblems, bookingWhen, dayLabel, londonDay, londonTime, partyChoices } from "./bookings";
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
    expect(bookingWhen("2026-12-16T19:00:00.000Z", "en", "2026-12-15")).toBe("Tomorrow, 19:00");
    expect(bookingWhen("2026-12-19T12:30:00.000Z", "en", "2026-12-15")).toBe("Sat 19\u00a0Dec, 12:30");
    expect(bookingWhen("2026-12-19T12:30:00.000Z", "zh-Hant", "2026-12-15")).toBe("12月19日（六） 12:30");
    expect(bookingLabel(42)).toBe("0042");
    expect(bookingLabel(12345)).toBe("12345");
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
    expect(bookingErrorKey("unreachable")).toBe("unreachable");
    expect(bookingErrorKey("something_new")).toBe("errGeneric");
  });
});
