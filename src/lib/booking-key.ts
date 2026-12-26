import { digits, markOf, newSeed, words } from "./send-key";
import { shopKey } from "./site";

/**
 * One press of "Book table", one booking (DAN-211, text 57). The answer can be
 * lost on a bad line while the shop has the booking, so Book goes with a key,
 * and the shop answers a key it has seen with the booking it already made.
 *
 * What the phone keeps, only while a press has had no answer: a random seed,
 * short marks of the details sent and when. Nothing of them can be read, and
 * they are kept for no longer than `GOOD_FOR`. The key is the seed and the
 * mark of the details, so the same details give the same key, after a reload
 * too, and a changed detail gives another. It is as private as the booking's
 * link, which the shop makes from it: never in a log, a message or an address.
 */

const KEY = "dan.book";
const GOOD_FOR = 3 * 60 * 60 * 1000;
const SEED = /^[0-9a-f]{32}$/;

/** `marks`: the details of each press nobody has answered. `at`: when the newest of them was first sent. */
type Kept = { seed: string; marks: string[]; at: number };

/** For this visit, where the browser keeps nothing. */
let memory: Kept | null = null;

function keptFrom(value: unknown): Kept | null {
  if (!value || typeof value !== "object") return null;
  const { seed, marks, at } = value as Record<string, unknown>;
  if (typeof seed !== "string" || !SEED.test(seed) || typeof at !== "number" || !Number.isFinite(at)) return null;
  if (!Array.isArray(marks) || !marks.every((mark) => typeof mark === "string")) return null;
  return { seed, marks: marks as string[], at };
}

function write(kept: Kept | null) {
  memory = kept;
  try {
    if (kept) window.localStorage.setItem(shopKey(KEY), JSON.stringify(kept));
    else window.localStorage.removeItem(shopKey(KEY));
  } catch {
    // Kept in memory for this visit.
  }
}

function read(now: number): Kept | null {
  let kept = memory;
  try {
    const raw = window.localStorage.getItem(shopKey(KEY));
    if (raw) kept = keptFrom(JSON.parse(raw));
  } catch {
    // Nothing kept by the browser: what this visit remembers.
  }
  if (!kept || Math.abs(now - kept.at) < GOOD_FOR) return kept;
  // Its time over, it is taken off the phone, not only passed over.
  write(null);
  return null;
}

/** What a press of Book sends that makes it this booking. Not the page's language, which changes no table. */
export type BookingDetails = { party: number; start: string | null; name: string; phone: string; email: string; note: string | null };

export function bookingMark({ party, start, name, phone, email, note }: BookingDetails): string {
  return markOf(JSON.stringify([party, start ?? "", words(name), digits(phone), email.trim().toLowerCase(), words(note ?? "")]));
}

/** What the shop answers only where the key's press booked nothing: it looks the key up before everything else. */
const BOOKED_NOTHING = new Set(["slot_taken", "already_booked", "bookings_full", "bookings_off", "bad_booking", "party_too_large", "time_not_offered"]);

/**
 * The key to send these details with, kept before they go: a page closed or
 * loaded again meanwhile sends the same one. `answered` is told what the shop
 * said: null for the booking, else the refusal's code. `takesKeys`: whether
 * the shop looks a key up, as a cloud from before does not, and so says
 * nothing of an earlier press. A press with no answer is not told of.
 */
export function bookingSend(details: BookingDetails, now = Date.now()) {
  const before = read(now);
  const seed = before?.seed ?? newSeed();
  const mark = bookingMark(details);
  const again = Boolean(before?.marks.includes(mark));
  write({ seed, marks: [...(before?.marks.filter((each) => each !== mark) ?? []), mark], at: again ? before!.at : now });
  return {
    key: `${seed}-${mark}`,
    answered(code: string | null, takesKeys: boolean) {
      // Booked: the next press is a new booking, whatever is in the form.
      if (code === null) return write(null);
      if (!before || !again || !takesKeys || !BOOKED_NOTHING.has(code)) return write(before);
      const marks = before.marks.filter((each) => each !== mark);
      write(marks.length ? { ...before, marks } : null);
    },
  };
}

/** The marks of the presses of Book that nobody has answered. */
export function unansweredBookings(now = Date.now()): string[] {
  return read(now)?.marks ?? [];
}

/** Takes off the phone what is past its time, as a page is loaded. */
export function forgetOldBooking(now = Date.now()) {
  read(now);
}
