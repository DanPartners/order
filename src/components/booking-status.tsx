"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ApiError } from "@/lib/api";
import { bookingErrorKey, bookingLabel, bookingWhen, cancelMyBooking, cancelRefusalKey, getBooking, isBookingToken, londonDay, type PublicBooking } from "@/lib/bookings";
import { primaryName } from "@/lib/format";
import { useI18n, type CopyKey } from "@/lib/i18n";
import { linkLocale } from "@/lib/language";
import { followLink } from "@/lib/storage";
import type { Shop } from "@/lib/types";
import { useSitePath } from "@/lib/use-site-path";
import { Collapse } from "@/stageshow/kit/motion/Collapse";
import { people } from "./book-table";
import { buttonClass } from "./button-style";
import { BACK } from "./page-transition";
import { ShopFrame } from "./shop-frame";
import { CallNumber } from "./text-link";
import { ArrowIcon, Button, Notice } from "./ui";

export function BookingStatusScreen() {
  // The link in a booking email says which language it was written in (DAN-211, text 68).
  useEffect(() => {
    const said = linkLocale(window.location.search);
    if (said) followLink(said);
  }, []);
  return <ShopFrame page="bookingTitle">{(shop) => <BookingStatus shop={shop} />}</ShopFrame>;
}

/** What the booking's state says to its guest. */
function stateCopy(booking: PublicBooking): CopyKey {
  if (booking.state === "cancelled") return booking.cancelledBy === "guest" ? "bookingCancelledByYou" : "bookingCancelledByShop";
  if (booking.state === "seated") return "bookingSeated";
  if (booking.state === "no_show") return "bookingNoShow";
  return booking.canCancel ? "bookingBooked" : "bookingStarted";
}

/**
 * The guest's booking (DAN-157), opened from the link in their email or the
 * page they booked on: when, how many, its state, and Cancel booking until
 * its start. A link that no longer works (staff changed the booking, which
 * sends a new one) says so. Works on Dan Basic too, so a guest can always
 * cancel. It is read again when the guest comes back to it, when the phone is
 * back online and after a refused cancel, so that it shows how the booking
 * stands now (DAN-211, text 53).
 */
function BookingStatus({ shop }: { shop: Shop }) {
  const { t, locale } = useI18n();
  const path = useSitePath();
  const params = useParams<{ token: string }>();
  const token = String(params.token ?? "");
  const [booking, setBooking] = useState<PublicBooking | null>(null);
  const [problem, setProblem] = useState<string | null>(isBookingToken(token) ? null : "booking_gone");
  const [asking, setAsking] = useState(false);
  const card = useRef<HTMLElement>(null);
  /** Asked, or left as it is: the question and the button take each other's place, and the keyboard goes along, never to the answer that cancels. */
  const ask = (on: boolean) => {
    flushSync(() => setAsking(on));
    card.current?.querySelector<HTMLElement>(on ? "[data-testid=booking-cancel-no]" : "[data-testid=booking-cancel]")?.focus({ preventScroll: true });
  };
  // "Try again" is out while the shop is asked (DAN-211, text 53).
  const [retrying, setRetrying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const today = londonDay(new Date());

  // The latest asking wins: an older answer that comes late is not shown over it.
  const asked = useRef(0);
  const gone = problem === "booking_gone";

  const load = useCallback(() => {
    const mine = ++asked.current;
    return getBooking(token)
      .then((found) => {
        if (mine !== asked.current) return;
        setBooking(found);
        setProblem(null);
        // The shop is reached again: what an earlier cancel could not reach is no longer news.
        setRefusal((was) => (was === "unreachable" ? null : was));
      })
      .catch((error) => {
        if (mine !== asked.current) return;
        const code = error instanceof ApiError ? error.code : "error";
        // An ended link stays ended. Any other failure changes nothing where the booking is already shown.
        setProblem((was) => (was === "booking_gone" ? was : code));
      });
  }, [token]);

  useEffect(() => {
    if (isBookingToken(token)) void load();
  }, [token, load]);

  useEffect(() => {
    if (gone) return;
    const again = () => {
      if (document.visibilityState === "visible") void load();
    };
    window.addEventListener("online", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("online", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [gone, load]);

  async function tryAgain() {
    setRetrying(true);
    await load();
    setRetrying(false);
  }

  async function cancel() {
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    try {
      const cancelled = await cancelMyBooking(token);
      asked.current += 1;
      setBooking(cancelled);
      setAsking(false);
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "error";
      if (code === "booking_gone") setProblem(code);
      // Whatever was refused: the question closes, and the booking is shown as it stands now.
      else await load();
      setRefusal(code);
      setAsking(false);
    } finally {
      setBusy(false);
    }
  }

  // An ended link takes the place of the old time; another failure only stands where there is no booking yet.
  if (problem && (gone || !booking)) {
    return (
      <div className="arrive mx-auto card max-w-read space-y-stack p-6 text-center" data-testid="booking-problem">
        <p className="type-sub">{t(bookingErrorKey(problem))}</p>
        {gone ? null : (
          <Button variant="ink" className="w-full" onClick={() => void tryAgain()} disabled={retrying}>
            {t("retry")}
          </Button>
        )}
        {shop.phone ? (
          <a className={buttonClass("line")} href={`tel:${shop.phone.replace(/\s/g, "")}`}>
            {shop.phone}
          </a>
        ) : null}
      </div>
    );
  }
  if (!booking) {
    return (
      <div className="mx-auto max-w-read" aria-busy="true">
        <p className="sr-only" role="status">
          {t("bookingLoading")}
        </p>
        <div aria-hidden className="shimmer h-64 rounded-panel" />
      </div>
    );
  }

  const cancelled = booking.state === "cancelled";
  const refused = refusal ? cancelRefusalKey(refusal, booking.state) : null;
  const where = [shop.address, shop.city].filter(Boolean).join(", ");
  return (
    <div className="arrive mx-auto max-w-read space-y-4 pb-10">
      <section ref={card} className="card space-y-4 p-6" aria-labelledby="booking-title" data-testid="booking-status" data-state={booking.state}>
        <div>
          <h1 id="booking-title" className="type-page">
            {t("bookingTitle")}
          </h1>
          <p className="mt-1 text-ink-soft">{t("bookedNumber").replace("{n}", bookingLabel(booking.number))}</p>
        </div>
        <p className={`type-sub ${cancelled ? "text-ink-soft line-through" : ""}`}>
          {bookingWhen(booking.start, locale, today)} · <span className="whitespace-nowrap">{people(booking.party, t)}</span>
        </p>
        <Notice tone={cancelled || booking.state === "no_show" ? "warn" : booking.canCancel ? "ok" : "plain"}>{t(stateCopy(booking))}</Notice>
        <div className="space-y-0.5 type-hint text-ink-soft">
          <p className="font-medium text-ink">{primaryName(shop.name, shop.nameZh, locale)}</p>
          {where ? <p>{where}</p> : null}
          {shop.phone ? (
            <p>
              <CallNumber phone={shop.phone} />
            </p>
          ) : null}
        </div>

        <Collapse open={Boolean(refused)}>
          {refused ? (
            <Notice tone="alert" data-testid="booking-error">
              {t(refused)}
            </Notice>
          ) : null}
        </Collapse>

        {booking.canCancel ? (
          <div>
            <Collapse open={asking}>
              {asking ? (
            <div className="space-y-3 tile p-4" data-testid="booking-cancel-sure">
              <p className="type-sub">{t("bookingCancelSure")}</p>
              <div className="flex flex-wrap gap-3">
                <Button variant="ink" onClick={() => void cancel()} busy={busy} working={t("bookingCancelling")} data-testid="booking-cancel-yes">
                  {t("bookingCancelYes")}
                </Button>
                <Button variant="line" onClick={() => ask(false)} disabled={busy} data-testid="booking-cancel-no">
                  {t("bookingKeep")}
                </Button>
              </div>
            </div>
              ) : null}
            </Collapse>
            <Collapse open={!asking}>
              {asking ? null : (
                <Button variant="line" onClick={() => ask(true)} data-testid="booking-cancel">
                  {t("bookingCancel")}
                </Button>
              )}
            </Collapse>
          </div>
        ) : null}
      </section>
      <div className="flex flex-wrap gap-3">
        <Link href={path("/")} prefetch={false} transitionTypes={BACK} className={buttonClass("line")}>
          <ArrowIcon back />
          {primaryName(shop.name, shop.nameZh, locale)}
        </Link>
        {cancelled && shop.bookings?.offered ? (
          <Link href={path("/book")} prefetch={false} className={buttonClass("line")} data-testid="booking-again">
            {t("bookAnother")}
          </Link>
        ) : null}
      </div>
    </div>
  );
}
