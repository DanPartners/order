"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "@/lib/api";
import { bookingMark, bookingSend, unansweredBookings } from "@/lib/booking-key";
import {
  bookTable,
  bookingErrorKey,
  bookingLabel,
  bookingProblems,
  bookingWhen,
  dayLabel,
  fullDaySentence,
  getBookingDays,
  getBookingTimes,
  knowsBookingKeys,
  londonDay,
  londonTime,
  partyChoices,
  pickedDayAfter,
  type BookingDay,
  type PublicBooking,
} from "@/lib/bookings";
import { primaryName } from "@/lib/format";
import { useI18n, type CopyKey } from "@/lib/i18n";
import { showProblem } from "@/lib/show-problem";
import type { Shop } from "@/lib/types";
import { reloadShop, shopNow } from "@/lib/use-shop";
import { useSitePath } from "@/lib/use-site-path";
import { Collapse } from "@/stageshow/kit/motion/Collapse";
import { buttonClass } from "./button-style";
import { DetailsUse } from "./details-use";
import { BACK } from "./page-transition";
import { ShopFrame } from "./shop-frame";
import { CallNumber } from "./text-link";
import { ArrowIcon, Button, Field, Hint, Kicker, Label, Notice, TickIcon } from "./ui";

export function BookTableScreen() {
  return <ShopFrame page="bookTable">{(shop) => <BookTable shop={shop} />}</ShopFrame>;
}

/** "2 people", "1 person" (2 位, 1 位). */
export function people(party: number, t: (key: CopyKey) => string): string {
  return party === 1 ? t("bookPerson") : t("bookPeople").replace("{n}", String(party));
}

const PROBLEM_COPY: Record<"name" | "phone" | "email" | "note", CopyKey> = {
  name: "needBookingName",
  phone: "needBookingPhone",
  email: "needEmail",
  note: "bookNoteLong",
};

type Booked = { token: string; booking: PublicBooking; email: string };

/** What the cloud answered to one asking (the `attempt`th): what it found, or the code of why it could not be asked. */
type Answer<T> = { key: string; attempt: number; found: T | null; failed: string | null };

const codeOf = (error: unknown) => (error instanceof ApiError ? error.code : "error");

/**
 * The code of a refused asking or Book. `party_too_large`, or `bad_booking`
 * from a cloud from before it, may be a party the shop no longer takes online,
 * so the shop is read again first: the page then decides by the largest party
 * it gives now, never by the code (DAN-211, text 53).
 */
async function refusedWith(error: unknown): Promise<string> {
  const code = codeOf(error);
  if (code === "party_too_large" || code === "bad_booking") await reloadShop();
  return code;
}

/**
 * Book a table (DAN-157), all on one page: how many, which day, which time,
 * then who. The days and times come from the cloud for the party; Book has
 * the cloud pick the table again, and a time gone meanwhile is said and the
 * day's times shown again. Booked, the page shows the booking and the link
 * to its own page. The guest never sees which table.
 *
 * The day in the Day box changes only by the guest's hand, and days or times
 * that could not be loaded are never shown as none (DAN-211, text 53).
 */
function BookTable({ shop }: { shop: Shop }) {
  const { t, locale } = useI18n();
  const path = useSitePath();
  const offer = shop.bookings;
  const largest = offer?.largestParty ?? 0;
  const [party, setParty] = useState(() => Math.min(2, Math.max(1, largest)));
  // Asked again (`round`) after a time went meanwhile, or for another booking.
  const [round, setRound] = useState(0);
  // Each answer keeps what it was asked for: one for another party, day or round is not shown, so a slower, older one never is.
  const [daysAnswer, setDaysAnswer] = useState<Answer<BookingDay[]> | null>(null);
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  const [timesAnswer, setTimesAnswer] = useState<Answer<string[]> | null>(null);
  // Asked again with the same answer on the page until another comes: what could not be loaded keeps saying so.
  const [daysTry, setDaysTry] = useState(0);
  const [timesTry, setTimesTry] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [booked, setBooked] = useState<Booked | null>(null);
  const form = useRef<HTMLFormElement>(null);
  // A press of Book that got no answer may have booked (DAN-211, text 57). `lost`: the marks of such presses, once this
  // page has had one. `keptFromBefore`: the phone had one when the form was drawn, after a reload say.
  const [lost, setLost] = useState<string[] | null>(null);
  const [keptFromBefore, setKeptFromBefore] = useState(() => unansweredBookings().length > 0);
  // Presses of Book with no time to send (DAN-211, text 53): each one brings what is missing into view and has it said again.
  const [missed, setMissed] = useState(0);
  const missing = useRef<HTMLElement | null>(null);
  const setMissing = useCallback((node: HTMLElement | null) => {
    missing.current = node;
  }, []);
  const dayBlock = useRef<HTMLDivElement>(null);
  const [today, setToday] = useState(() => londonDay(new Date()));
  const offered = offer?.offered === true;
  // More than the shop now takes online: nothing is chosen until the guest picks, and nothing is asked for this many.
  const tooMany = offered && party > largest;

  const daysKey = `${party}|${round}`;
  const daysNow = !tooMany && daysAnswer?.key === daysKey ? daysAnswer : null;
  const days = daysNow?.found ?? null;
  const entry = days?.find((found) => found.day === pickedDay) ?? null;
  const day = entry?.day ?? null;
  const timesKey = entry && !entry.full ? `${entry.day}|${party}|${round}` : null;
  const timesNow = timesKey && timesAnswer?.key === timesKey ? timesAnswer : null;
  const times = timesNow?.found ?? null;
  const start = picked && times?.includes(picked) ? picked : null;
  // No day at all has a table for this many (DAN-211, text 24): said instead of one day being full.
  const noneFree = Boolean(days?.length) && Boolean(days?.every((found) => found.full));
  const daysMissing = offered && !tooMany && !days;
  const timesMissing = Boolean(timesKey) && !times;
  // Switched off meanwhile is an answer, not a bad line: said at the foot, with nothing to try again.
  const off = daysNow?.failed === "bookings_off" || timesNow?.failed === "bookings_off";

  // London's day changes while the page is open: Today and Tomorrow by the new one, and the days asked for again.
  // Not while the page is out of sight: coming back to it looks again.
  useEffect(() => {
    const look = () => {
      if (document.visibilityState !== "hidden") setToday(londonDay(new Date()));
    };
    const timer = window.setInterval(look, 15_000);
    document.addEventListener("visibilitychange", look);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, []);

  useEffect(() => {
    if (!offered || tooMany) return;
    let live = true;
    getBookingDays(party)
      .then((found) => {
        if (!live) return;
        setDaysAnswer({ key: daysKey, attempt: daysTry, found, failed: null });
        setPickedDay((was) => pickedDayAfter(was, found));
      })
      .catch(async (error) => {
        const failed = await refusedWith(error);
        if (live) setDaysAnswer({ key: daysKey, attempt: daysTry, found: null, failed });
      });
    return () => {
      live = false;
    };
  }, [offered, tooMany, party, daysKey, today, daysTry]);

  useEffect(() => {
    if (!day || !timesKey) return;
    let live = true;
    getBookingTimes(day, party)
      .then((found) => {
        if (live) setTimesAnswer({ key: timesKey, attempt: timesTry, found, failed: null });
      })
      .catch(async (error) => {
        const failed = await refusedWith(error);
        if (live) setTimesAnswer({ key: timesKey, attempt: timesTry, found: null, failed });
      });
    return () => {
      live = false;
    };
  }, [day, party, timesKey, today, timesTry]);

  useEffect(() => {
    if (!missed) return;
    const target = missing.current;
    // Still being asked for: the block where it will be.
    (target ?? dayBlock.current)?.scrollIntoView({ block: "center" });
    // An empty box says nothing of itself: it is given the focus, left first so that it is said again.
    if (target instanceof HTMLSelectElement) {
      target.blur();
      target.focus({ preventScroll: true });
    }
  }, [missed]);

  // What is still to be had is asked for again by itself: back online, or back on the page.
  useEffect(() => {
    if (!daysMissing && !timesMissing) return;
    const again = () => {
      if (document.visibilityState !== "visible") return;
      if (daysMissing) setDaysTry((was) => was + 1);
      if (timesMissing) setTimesTry((was) => was + 1);
    };
    window.addEventListener("online", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("online", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [daysMissing, timesMissing]);

  if (!offer?.offered) {
    return (
      <div className="arrive mx-auto card max-w-read space-y-stack p-6 text-center" data-testid="book-off">
        <p className="type-sub">{t("errBookingsOff")}</p>
        {shop.phone ? (
          <a className={buttonClass("line")} href={`tel:${shop.phone.replace(/\s/g, "")}`}>
            {shop.phone}
          </a>
        ) : null}
      </div>
    );
  }

  if (booked) {
    const another = () => {
      setBooked(null);
      // A new booking: the first open day is offered again, as when the form opened.
      setPickedDay(null);
      setPicked(null);
      setNote("");
      setTried(false);
      setMissed(0);
      setRound((was) => was + 1);
    };
    return <BookedView shop={shop} booked={booked} today={today} onAnother={another} path={path} />;
  }

  const marked = missed > 0;
  const problems = bookingProblems({ start, name, phone, email, note });
  const show = (field: "name" | "phone" | "email" | "note") => (tried && problems.includes(field) ? t(PROBLEM_COPY[field]) : null);
  const noTime = tried && !start && Boolean(times?.length);
  const shopName = primaryName(shop.name, shop.nameZh, locale);
  // A party too large is said by the box itself, not as a refusal at the foot.
  const said = off ? "bookings_off" : tooMany ? null : refusal;
  const more = shop.phone ? t("bookMore").replace("{n}", String(largest)).replace("{phone}", shop.phone.replaceAll(" ", "\u00a0")) : t("bookMoreCall").replace("{n}", String(largest));

  const details = { party, start, name: name.trim(), phone: phone.trim(), email: email.trim(), note: note.trim() || null };
  // The same details send the same key and get the same booking, so nothing is said until one is changed. A cloud from
  // before keys books again: there it is said at once.
  const maybeBooked = Boolean(lost?.length) && (!knowsBookingKeys() || !lost!.includes(bookingMark(details)));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setTried(true);
    // Switched off, there is nothing missing to show: the words that say why stand beside the button (DAN-211, text 53).
    if (!start && !off) setMissed((was) => was + 1);
    if (busy) return;
    if (problems.length > 0 || !start) {
      // The first field that is wrong, or the times where one has only to be chosen, has the keyboard (DAN-303). What could not
      // be loaded, or cannot be had, is brought into view by `missed`.
      if (start || times?.length) showProblem(form.current);
      return;
    }
    setBusy(true);
    setRefusal(null);
    const sending = bookingSend(details);
    try {
      const made = await bookTable({ ...details, start, locale, sendKey: sending.key });
      sending.answered(null, knowsBookingKeys());
      setLost(null);
      setKeptFromBefore(false);
      setBooked({ ...made, email: details.email });
      window.scrollTo({ top: 0 });
    } catch (error) {
      const code = await refusedWith(error);
      setRefusal(code);
      // Not the shop's word at all: the press may have booked, and stays kept.
      const noAnswer = code === "unreachable" || code === "error";
      if (!noAnswer) sending.answered(code, knowsBookingKeys());
      const left = unansweredBookings();
      setLost((was) => (was || noAnswer ? left : null));
      setKeptFromBefore((was) => was && left.length > 0);
      // Too large a party, found here at the foot: the words are by the box at the top, so they are brought into view and said.
      if (party > (shopNow()?.bookings?.largestParty ?? party)) setMissed((was) => was + 1);
      // The time went meanwhile, or the shop offers it no more: the day's times again, and the days, as one may now be
      // full or closed. A party now too large has both asked for again too.
      if (code === "slot_taken" || code === "time_not_offered") setPicked(null);
      if (code === "slot_taken" || code === "time_not_offered" || code === "party_too_large") setRound((was) => was + 1);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="arrive mx-auto max-w-form space-y-4 pb-6" ref={form} onSubmit={submit} noValidate data-testid="book-form">
      <header className="px-1 pb-2">
        <Kicker>{shopName}</Kicker>
        <h1 className="mt-1 type-page">{t("bookTitle")}</h1>
        <p className="mt-2 type-lede text-ink-soft">{t("bookIntro")}</p>
      </header>

      <section className="card space-y-stack p-5">
        {/* Above the days, from the start: the time they took may be gone from the list, as their own booking holds its table. */}
        {keptFromBefore ? (
          <Notice tone="warn" data-testid="book-maybe-kept">
            {t("bookMaybeMade")}
          </Notice>
        ) : null}
        <div>
          <Label htmlFor="book-party">{t("bookParty")}</Label>
          <select
            ref={tooMany ? setMissing : undefined}
            aria-invalid={tooMany && marked ? true : undefined}
            aria-describedby={tooMany ? "book-party-too-many" : undefined}
            id="book-party"
            className="mt-1.5 field min-h-12 cursor-pointer text-lg"
            value={tooMany ? "" : party}
            onChange={(event) => {
              // The refusal that found the party too large goes with it.
              if (tooMany) setRefusal(null);
              setParty(Number(event.target.value));
              setMissed(0);
            }}
            data-testid="book-party"
          >
            {tooMany ? <option value="" disabled hidden /> : null}
            {partyChoices(largest).map((size) => (
              <option key={size} value={size}>
                {people(size, t)}
              </option>
            ))}
          </select>
          {tooMany ? (
            <div id="book-party-too-many" className="mt-1.5 space-y-2">
              <Notice key={missed} tone={marked ? "alert" : "warn"} data-testid="book-too-many">
                {largest === 1 ? t("bookTooManyOne") : t("bookTooMany").replace("{n}", String(largest))}
              </Notice>
              {shop.phone ? (
                <a className={buttonClass("line")} href={`tel:${shop.phone.replace(/\s/g, "")}`}>
                  {shop.phone}
                </a>
              ) : null}
            </div>
          ) : (
            <Hint className="mt-1.5">{more}</Hint>
          )}
        </div>

        {tooMany || daysNow?.failed === "bookings_off" ? null : (
          <div ref={dayBlock}>
            <Label htmlFor="book-day">{t("bookDay")}</Label>
            {daysNow?.failed ? (
              <NotLoaded ref={setMissing} missed={missed} words={t("bookDaysFailed")} asking={daysNow.attempt !== daysTry} onRetry={() => setDaysTry((was) => was + 1)} testId="book-days-failed" />
            ) : days === null ? (
              <div aria-hidden className="mt-1.5 shimmer h-12 rounded-field" />
            ) : days.length === 0 ? (
              <div ref={setMissing} className="mt-1.5 space-y-2">
                <Notice key={missed} tone={marked ? "alert" : "warn"} data-testid="book-no-days">
                  {t("bookNoDays")}
                </Notice>
                {shop.phone ? (
                  <a className={buttonClass("line")} href={`tel:${shop.phone.replace(/\s/g, "")}`}>
                    {shop.phone}
                  </a>
                ) : null}
              </div>
            ) : (
              <>
                <select
                  ref={day || noneFree ? undefined : setMissing}
                  aria-invalid={marked && !day && !noneFree ? true : undefined}
                  id="book-day"
                  className="mt-1.5 field min-h-12 cursor-pointer text-lg"
                  value={day ?? ""}
                  onChange={(event) => {
                    setPickedDay(event.target.value);
                    setPicked(null);
                    setMissed(0);
                  }}
                  data-testid="book-day"
                >
                  {/* Empty until the guest picks: without this the box would show the first day on the list as if it were picked. */}
                  {day ? null : <option value="" disabled hidden />}
                  {days.map((found) => (
                    <option key={found.day} value={found.day} disabled={found.full}>
                      {found.full ? `${dayLabel(found.day, locale, today)} · ${t("bookFull")}` : dayLabel(found.day, locale, today)}
                    </option>
                  ))}
                </select>
                {noneFree ? (
                  // Made anew at each press, so that a screen reader says it again.
                  <div ref={setMissing} key={missed} className="mt-1.5 space-y-2" data-testid="book-none-free">
                    <Notice tone={tried ? "alert" : "warn"}>{t("bookNoneFree")}</Notice>
                    {shop.phone ? (
                      <a className={buttonClass("line")} href={`tel:${shop.phone.replace(/\s/g, "")}`}>
                        {shop.phone}
                      </a>
                    ) : null}
                  </div>
                ) : entry?.full ? (
                  <div ref={setMissing} className="mt-1.5">
                    <Notice key={missed} tone={marked ? "alert" : "warn"} data-testid="book-day-full">
                      {fullDaySentence(entry.day, locale, today)}
                    </Notice>
                  </div>
                ) : null}
              </>
            )}
          </div>
        )}

        {entry && !entry.full && timesNow?.failed !== "bookings_off" ? (
          <fieldset aria-describedby={noTime ? "book-time-problem" : undefined}>
            <legend className="type-label text-ink-soft">{t("bookTime")}</legend>
            {timesNow?.failed ? (
              <NotLoaded ref={setMissing} missed={missed} words={t("bookTimesFailed")} asking={timesNow.attempt !== timesTry} onRetry={() => setTimesTry((was) => was + 1)} testId="book-times-failed" />
            ) : times === null ? (
              <p className="mt-2 type-hint text-ink-soft" role="status">
                {t("bookTimesLoading")}
              </p>
            ) : times.length === 0 ? (
              <div ref={setMissing} className="mt-2">
                {marked ? (
                  <Notice key={missed} tone="alert" data-testid="book-no-times">
                    {t("bookNoTimes")}
                  </Notice>
                ) : (
                  <p className="type-hint text-ink-soft" data-testid="book-no-times">
                    {t("bookNoTimes")}
                  </p>
                )}
              </div>
            ) : (
              <div className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-6" data-testid="book-times">
                {times.map((time) => {
                  const picked = time === start;
                  return (
                    <button
                      key={time}
                      type="button"
                      aria-pressed={picked}
                      onClick={() => setPicked(time)}
                      className={`press min-h-control cursor-pointer rounded-control font-display tabular-nums transition-colors duration-150 ${picked ? "bg-ink text-paper" : "bg-tint-2 text-ink hover:bg-tint-4"}`}
                      data-testid="book-time"
                    >
                      {londonTime(time)}
                    </button>
                  );
                })}
              </div>
            )}
            <div ref={times?.length ? setMissing : undefined}>
              <Collapse open={noTime}>
                {noTime ? (
                  <p key={missed} id="book-time-problem" role={marked ? "alert" : undefined} className="pt-1.5 type-hint font-medium text-bad-ink" data-testid="book-pick">
                    {t("bookPickTime")}
                  </p>
                ) : null}
              </Collapse>
            </div>
          </fieldset>
        ) : null}
      </section>

      <section className="card space-y-stack p-5" aria-labelledby="book-details">
        <h2 id="book-details" className="type-section">
          {t("bookDetails")}
        </h2>
        <Field id="book-name" label={t("name")} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} maxLength={60} error={show("name")} data-testid="book-name" />
        <Field id="book-phone" label={t("phone")} type="tel" autoComplete="tel" inputMode="tel" value={phone} onChange={(event) => setPhone(event.target.value)} error={show("phone")} data-testid="book-phone" />
        <Field
          id="book-email"
          label={t("bookEmail")}
          type="email"
          autoComplete="email"
          inputMode="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          hint={t("bookEmailHint")}
          error={show("email")}
          data-testid="book-email"
        />
        <Field id="book-note" label={t("bookNote")} value={note} onChange={(event) => setNote(event.target.value)} maxLength={200} hint={t("bookNoteHint")} error={show("note")} data-testid="book-note" />
      </section>

      <div className="space-y-stack pt-1">
        <Collapse open={Boolean(said) || maybeBooked}>
          {said || maybeBooked ? (
            <div className="space-y-2 pb-1">
              {said ? (
                <Notice tone="alert" data-testid="book-error">
                  {t(bookingErrorKey(said))}
                  {said === "already_booked" ? `${locale === "en" ? " " : ""}${t("bookIfYours")}` : null}
                </Notice>
              ) : null}
              {maybeBooked ? (
                <Notice tone="warn" data-testid="book-maybe">
                  {t("bookMaybeMade")}
                </Notice>
              ) : null}
            </div>
          ) : null}
        </Collapse>
        <DetailsUse booking className="px-1" />
        <Button type="submit" variant="accent" className="w-full" busy={busy} working={t("bookBusy")} data-testid="book-submit">
          {t("bookButton")}
        </Button>
      </div>
    </form>
  );
}

/** Where the days or the times should be, when the asking failed: what happened, and Try again (DAN-211, text 53). */
function NotLoaded({ ref, missed, words, asking, onRetry, testId }: { ref: React.Ref<HTMLDivElement>; missed: number; words: string; asking: boolean; onRetry: () => void; testId: string }) {
  const { t } = useI18n();
  return (
    <div ref={ref} className="mt-1.5 space-y-2" data-testid={testId}>
      {/* In the alert tone, and made anew, at each press of Book that found no time to send. */}
      <Notice key={missed} tone={missed ? "alert" : "warn"}>
        {words}
      </Notice>
      <Button type="button" variant="line" onClick={onRetry} disabled={asking}>
        {t("retry")}
      </Button>
    </div>
  );
}

/** The booking, as soon as it is made: what, when, where, and the link to its own page. */
function BookedView({ shop, booked, today, onAnother, path }: { shop: Shop; booked: Booked; today: string; onAnother: () => void; path: (to: string) => string }) {
  const { t, locale } = useI18n();
  const { booking } = booked;
  const where = [shop.address, shop.city].filter(Boolean).join(", ");
  return (
    <div className="arrive mx-auto max-w-read space-y-4 pb-10">
      <section className="card space-y-4 p-6" aria-labelledby="booked-title" data-testid="booked">
        <span className="grid size-12 place-items-center rounded-full bg-ok text-white" aria-hidden>
          <TickIcon className="size-6" />
        </span>
        <div>
          <h1 id="booked-title" className="type-page">
            {t("bookedTitle")}
          </h1>
          <p className="mt-1 text-ink-soft" data-testid="booked-number">
            {t("bookedNumber").replace("{n}", bookingLabel(booking.number))}
          </p>
        </div>
        <p className="type-sub">
          {bookingWhen(booking.start, locale, today)} · <span className="whitespace-nowrap">{people(booking.party, t)}</span>
        </p>
        <div className="space-y-0.5 type-hint text-ink-soft">
          <p className="font-medium text-ink">{primaryName(shop.name, shop.nameZh, locale)}</p>
          {where ? <p>{where}</p> : null}
          {shop.phone ? (
            <p>
              <CallNumber phone={shop.phone} />
            </p>
          ) : null}
        </div>
        {!booked.token ? null : booking.emailFailed ? (
          <Notice tone="warn" data-testid="booked-email-failed">
            {t("bookedEmailFailed")}
          </Notice>
        ) : (
          <Notice tone="ok">{t("bookedEmail").replace("{email}", booked.email)}</Notice>
        )}
        {booked.token ? (
          <Link
            href={path(`/booking/${booked.token}`)}
            prefetch={false}
            className={buttonClass("accent", "w-full")}
            data-testid="booked-link"
          >
            {t("bookedLink")}
            <ArrowIcon />
          </Link>
        ) : (
          // The same press again, after staff sent a newer link: the one it would make opens nothing (DAN-211, text 57).
          <Notice tone="ok" data-testid="booked-link-in-email">
            {t("bookedLinkInEmail")}
          </Notice>
        )}
      </section>
      <div className="flex flex-wrap gap-3">
        <Link href={path("/")} prefetch={false} transitionTypes={BACK} className={buttonClass("line")}>
          <ArrowIcon back />
          {primaryName(shop.name, shop.nameZh, locale)}
        </Link>
        <Button variant="ghost" onClick={onAnother} data-testid="book-another">
          {t("bookAnother")}
        </Button>
      </div>
    </div>
  );
}
