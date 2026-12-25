"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ApiError } from "@/lib/api";
import {
  bookTable,
  bookingErrorKey,
  bookingLabel,
  bookingProblems,
  bookingWhen,
  dayLabel,
  getBookingDays,
  getBookingTimes,
  londonDay,
  londonTime,
  partyChoices,
  type BookingDay,
  type PublicBooking,
} from "@/lib/bookings";
import { primaryName } from "@/lib/format";
import { useI18n, type CopyKey } from "@/lib/i18n";
import { showProblem } from "@/lib/show-problem";
import type { Shop } from "@/lib/types";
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

/**
 * Book a table (DAN-157), all on one page: how many, which day, which time,
 * then who. The days and times come from the cloud for the party; Book has
 * the cloud pick the table again, and a time gone meanwhile is said and the
 * day's times shown again. Booked, the page shows the booking and the link
 * to its own page. The guest never sees which table.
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
  const [daysAnswer, setDaysAnswer] = useState<{ key: string; days: BookingDay[] } | null>(null);
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  const [timesAnswer, setTimesAnswer] = useState<{ key: string; times: string[] } | null>(null);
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
  const today = londonDay(new Date());
  const offered = offer?.offered === true;

  const daysKey = `${party}|${round}`;
  const days = daysAnswer?.key === daysKey ? daysAnswer.days : null;
  const open = days?.filter((entry) => !entry.full) ?? [];
  // The day the guest picked while it has times for the party; otherwise the first day that has.
  const day = open.find((entry) => entry.day === pickedDay)?.day ?? open[0]?.day ?? null;
  const timesKey = day ? `${day}|${party}|${round}` : null;
  const times = timesKey && timesAnswer?.key === timesKey ? timesAnswer.times : null;
  const start = picked && times?.includes(picked) ? picked : null;

  useEffect(() => {
    if (!offered) return;
    let live = true;
    getBookingDays(party)
      .then((found) => {
        if (live) setDaysAnswer({ key: daysKey, days: found });
      })
      .catch((error) => {
        if (!live) return;
        setDaysAnswer({ key: daysKey, days: [] });
        setRefusal(error instanceof ApiError ? error.code : "error");
      });
    return () => {
      live = false;
    };
  }, [offered, party, daysKey]);

  useEffect(() => {
    if (!day || !timesKey) return;
    let live = true;
    getBookingTimes(day, party)
      .then((found) => {
        if (live) setTimesAnswer({ key: timesKey, times: found });
      })
      .catch((error) => {
        if (!live) return;
        setTimesAnswer({ key: timesKey, times: [] });
        setRefusal(error instanceof ApiError ? error.code : "error");
      });
    return () => {
      live = false;
    };
  }, [day, party, timesKey]);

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
      setPicked(null);
      setNote("");
      setTried(false);
      setRound((was) => was + 1);
    };
    return <BookedView shop={shop} booked={booked} today={today} onAnother={another} path={path} />;
  }

  const problems = bookingProblems({ start, name, phone, email, note });
  const show = (field: "name" | "phone" | "email" | "note") => (tried && problems.includes(field) ? t(PROBLEM_COPY[field]) : null);
  const noTime = tried && !start && Boolean(times?.length);
  const shopName = primaryName(shop.name, shop.nameZh, locale);
  const more = shop.phone ? t("bookMore").replace("{n}", String(largest)).replace("{phone}", shop.phone.replaceAll(" ", "\u00a0")) : t("bookMoreCall").replace("{n}", String(largest));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setTried(true);
    if (busy) return;
    if (problems.length > 0 || !start) return showProblem(form.current);
    setBusy(true);
    setRefusal(null);
    try {
      const made = await bookTable({
        party,
        start,
        name: name.trim(),
        phone: phone.trim(),
        email: email.trim(),
        note: note.trim() || null,
        locale,
      });
      setBooked({ ...made, email: email.trim() });
      window.scrollTo({ top: 0 });
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "error";
      setRefusal(code);
      showProblem(form.current);
      // The time went meanwhile: the day's times again, and the days, as one may now be full.
      if (code === "slot_taken") {
        setPicked(null);
        setRound((was) => was + 1);
      }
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
        <div>
          <Label htmlFor="book-party">{t("bookParty")}</Label>
          <select
            id="book-party"
            className="mt-1.5 field min-h-12 cursor-pointer text-lg"
            value={party}
            onChange={(event) => setParty(Number(event.target.value))}
            data-testid="book-party"
          >
            {partyChoices(largest).map((size) => (
              <option key={size} value={size}>
                {people(size, t)}
              </option>
            ))}
          </select>
          <Hint className="mt-1.5">{more}</Hint>
        </div>

        <div>
          <Label htmlFor="book-day">{t("bookDay")}</Label>
          {days === null ? (
            <div aria-hidden className="mt-1.5 shimmer h-12 rounded-field" />
          ) : days.length === 0 ? (
            <Notice tone="warn" className="mt-1.5">
              {t("bookNoDays")}
            </Notice>
          ) : (
            <select
              id="book-day"
              className="mt-1.5 field min-h-12 cursor-pointer text-lg"
              value={day ?? ""}
              onChange={(event) => {
                setPickedDay(event.target.value);
                setPicked(null);
              }}
              data-testid="book-day"
            >
              {days.map((entry) => (
                <option key={entry.day} value={entry.day} disabled={entry.full}>
                  {entry.full ? `${dayLabel(entry.day, locale, today)} · ${t("bookFull")}` : dayLabel(entry.day, locale, today)}
                </option>
              ))}
            </select>
          )}
        </div>

        {day ? (
          <fieldset aria-describedby={noTime ? "book-time-problem" : undefined}>
            <legend className="type-label text-ink-soft">{t("bookTime")}</legend>
            {times === null ? (
              <p className="mt-2 type-hint text-ink-soft" role="status">
                {t("bookTimesLoading")}
              </p>
            ) : times.length === 0 ? (
              <p className="mt-2 type-hint text-ink-soft">{t("bookNoTimes")}</p>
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
            <Collapse open={noTime}>
              {noTime ? (
                <p id="book-time-problem" className="pt-1.5 type-hint font-medium text-bad-ink" role="alert">
                  {t("bookPickTime")}
                </p>
              ) : null}
            </Collapse>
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
        <Collapse open={Boolean(refusal)}>
          {refusal ? (
            <div className="pb-1">
              <Notice tone="alert" data-testid="book-error">
                {t(bookingErrorKey(refusal))}
              </Notice>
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
          {bookingWhen(booking.start, locale, today)} · {people(booking.party, t)}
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
        <Notice tone="ok">{t("bookedEmail").replace("{email}", booked.email)}</Notice>
        <Link
          href={path(`/booking/${booked.token}`)}
          prefetch={false}
          className={buttonClass("accent", "w-full")}
          data-testid="booked-link"
        >
          {t("bookedLink")}
          <ArrowIcon />
        </Link>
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
