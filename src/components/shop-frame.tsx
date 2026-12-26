"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { gap, primaryName, secondaryName } from "@/lib/format";
import { useI18n, type CopyKey } from "@/lib/i18n";
import { chooseLanguage, OWN_NAME, TAG, useMenuReading, type MenuLanguage } from "@/lib/menu-languages";
import { readLocal, type Locale } from "@/lib/storage";
import { loadErrorKey } from "@/lib/i18n";
import { useSitePath } from "@/lib/use-site-path";
import { DAN_SITE, sitePath } from "@/lib/site";
import { adoptTableFromAddress, backToLeftSeat, dropSeat, followTable, leaveSeat, mendAddress, sayMoved, seatClosed, seatNow, setTableNotice, tableNoticeCopy, tableToTry, tableWords, useLeftSeat, useMovedTo, useSeat, useTableNotice } from "@/lib/table";
import { retryShop, useShop, reloadShop } from "@/lib/use-shop";
import type { Stopped } from "@/lib/use-stopped-shop";
import { stoppedMenu, stoppedShop } from "@/lib/stopped-shop";
import { useAnswer } from "@/lib/checkout-answers";
import { CallShop } from "./no-answer";
import { refitRollingWords, setLargeText, useLargeText } from "@/lib/large-text";
import { startBarScroll, stepBarScroll } from "@/lib/hide-bar";
import { offerFor } from "@/lib/ordering";
import { forgetOldBooking } from "@/lib/booking-key";
import { forgetOld } from "@/lib/send-key";
import { largeTextApplies, orderingAtTable } from "@/lib/table-menu";
import { useMedia } from "@/lib/use-media";
import { photoUrl } from "@/lib/api";
import { brandLogo } from "@/lib/brand";
import { clearTableCalls, setTableCalls } from "@/lib/calls";
import { clearTableCart, setTableCart } from "@/lib/table-cart";
import type { Menu, Shop } from "@/lib/types";
import { nothingServedNow } from "@/lib/serving";
import { CallStaff } from "./call-staff";
import { DemoRibbon, DemoTable } from "./demo";
import { buttonClass } from "./button-style";
import { BACK } from "./page-transition";
import { SiteFoot } from "./site-foot";
import { ChevronDown, X } from "lucide-react";
import { Collapse } from "@/stageshow/kit/motion/Collapse";
import { Button, IconButton, LinkButton, Notice, Segment, Segmented } from "./ui";

/** Gives the frame a screen's own words for the browser's tab, or takes them back. */
const OwnTitle = createContext<(title: string | null) => void>(() => undefined);

/**
 * What a screen has to say in the browser's tab while it has something to say there (a ready order), in place of the
 * page's own title; null for nothing. The frame alone writes the title, so neither writes over the other when the
 * language or the shop's words change (DAN-211, text 26).
 */
export function useOwnTitle(title: string | null) {
  const say = useContext(OwnTitle);
  useEffect(() => {
    say(title);
    return () => say(null);
  }, [say, title]);
}

/**
 * The page around every screen (DAN-100): a bar that stays at the top with
 * the shop's logo, its name and how it takes orders now, and the language;
 * then the screen; and a quiet credit at the foot. The bar keeps its place
 * while the pages slide under it (`site-bar`).
 */
export function ShopFrame({
  children,
  home = false,
  joining = false,
  page,
  stopped = null,
}: {
  children: (shop: Shop, menu: Menu) => React.ReactNode;
  home?: boolean;
  /** The page a table's card opens, which is trying the table now: why it was refused before is not said over it (DAN-260). */
  joining?: boolean;
  /** The page's own name, for the browser's tab. The menu has none: its tab says how the shop takes orders now. */
  page?: CopyKey;
  /** An order's page at a shop Dan has stopped (DAN-211, text 64): the shop as the order names it, and no way to its menu. */
  stopped?: Stopped;
}) {
  const { t, locale, setLocale } = useI18n();
  // More languages for the menu's names (DAN-137), where the shop offers them.
  const { offered, reading } = useMenuReading();
  const path = useSitePath();
  const read = useShop();
  // Dan has stopped the shop: it takes no orders and its menu is gone, so nothing here leads to it or offers anything.
  const closedByDan = stopped && typeof stopped === "object" ? stopped : null;
  // Where the shop could not be read at all, the page stands on what the order says of it.
  const state: ReturnType<typeof useShop> =
    read.status !== "error" || !stopped
      ? read
      : closedByDan
        ? { status: "ready", shop: stoppedShop(closedByDan), menu: stoppedMenu, groups: [] }
        : stopped === "asking"
          ? { status: "loading" }
          : { status: "error", code: "unreachable" };
  const router = useRouter();
  const pathname = usePathname();
  const seat = useSeat();
  const table = seat?.name ?? null;
  const tableNotice = useTableNotice();
  const movedTo = useMovedTo();
  const leftSeat = useLeftSeat();
  const toTry = tableNotice && typeof window !== "undefined" ? tableToTry(tableNotice, window.location.search) : null;
  const offer = state.status === "ready" && !closedByDan ? offerFor(state.shop.ordering, table, seat?.status === "paying") : null;
  // The delivery chosen on the bill has stopped, and the bill says that the order is now for collection, and why
  // (DAN-277): "ordering for collection now" (DAN-274) is not said beside it.
  const [chosenWay] = useAnswer("way");
  const switchedToCollection = chosenWay === "delivery" && offer !== null && !offer.ways.includes("delivery");
  // Menus by time of day (DAN-166): open, with nothing served at this time. The menu says when ordering starts again.
  const nothingServed = state.status === "ready" && nothingServedNow(state.menu);
  const ordering = !offer
    ? t("collectionOnly")
    : offer.reason === "table_paying"
      ? `${t("eatInAt")} ${table}`
      : !offer.open
      ? t(offer.reason === "paused" ? "closedForNow" : "orderingClosed")
      : offer.ways.includes("eat_in")
        ? `${t("eatInAt")} ${table}`
        : nothingServed
          ? t("nothingServedShort")
          : offer.ways.includes("delivery")
            ? t(offer.ways.includes("collection") ? "collectionOrDelivery" : "deliveryOnly")
            : t("collectionOnly");
  const open = Boolean(offer?.open) && !nothingServed;
  // The table layout (search, a large table name, call staff by the bill) is only while ordering at a table.
  const atTable = orderingAtTable(offer?.ways ?? []);
  const largeText = useLargeText();
  // A demo shop (DAN-110): the cloud's answer says so.
  const demo = state.status === "ready" && state.shop.demo === true;
  // A demo with tables has no card to scan (RK, 17 Dec 2026): its menu offers a table to a phone that is not at one.
  const demoTableOffered = home && demo && state.status === "ready" && !seat && state.shop.ordering.table && state.shop.ordering.open !== false && state.shop.ordering.acceptingOrders;
  const bar = useRef<HTMLElement>(null);
  const phone = useMedia("(max-width: 63.999rem)");
  const [barHidden, setBarHidden] = useState(false);
  // The table is being asked for again, by hand.
  const [askingTable, setAskingTable] = useState(false);
  // And the shop, closed, is being looked at again.
  const [looking, setLooking] = useState(false);
  const hideBar = phone && barHidden;

  // An order's key left on the phone past its time goes as soon as a page of the shop is loaded (DAN-211, text 76).
  useEffect(() => {
    forgetOld();
    // And a booking's, of a press that had no answer (DAN-211, text 57).
    forgetOldBooking();
  }, []);

  // A table's link (`/?t=<table>&k=<key>`, DAN-130) says where the guest is sitting; an old card's `?table=3` is set aside.
  useEffect(() => {
    // The page a card opens decides about the phone's seat itself (DAN-211, text 60).
    if (!joining) void adoptTableFromAddress(window.location.search);
  }, [joining]);

  // Back can bring up the address of a table the party was moved from (DAN-211, text 52).
  useEffect(() => {
    const arrived = () => window.setTimeout(mendAddress);
    window.addEventListener("popstate", arrived);
    return () => window.removeEventListener("popstate", arrived);
  }, []);

  // The table is followed live: paid or closed, the phone goes back to the first screen (its order's own page stays). Its calls to
  // staff come with it (DAN-132), and its shared cart (DAN-136).
  const seatToken = joining || closedByDan ? null : (seat?.token ?? null);
  useEffect(() => {
    if (!seatToken) {
      clearTableCalls();
      clearTableCart();
      return;
    }
    return followTable(seatToken, {
      onData: (now) => {
        seatNow(seatToken, now);
        setTableCalls(seatToken, now);
        setTableCart(seatToken, now);
      },
      onClosed: () => {
        seatClosed();
        clearTableCalls();
        clearTableCart();
        // An order's own page stays (DAN-274). On order.dan.partners the address starts with the shop's name.
        if (!home && !pathname?.startsWith(sitePath("/order/"))) router.replace(sitePath("/"));
      },
    });
  }, [seatToken, home, pathname, router]);

  // No shop here: the page has nothing of a shop's to show, and says where to go instead (DAN-217).
  // The ordering address alone, with no shop's name in it, asks which shop (DAN-278).
  const whichShop = state.status === "error" && state.code === "which_shop";
  const noShop = state.status === "error" && (state.code === "no_shop" || whichShop);
  const tab = state.status === "ready" ? `${state.shop.name} · ${page ? t(page) : ordering}` : noShop ? t(whichShop ? "whichShopTitle" : "noShopTitle") : null;
  const [own, setOwn] = useState<string | null>(null);
  const title = own ?? tab;
  useEffect(() => {
    if (title) document.title = title;
    // Asked of what the browser keeps, not of this draw: the first one is the server's, in English, and would undo
    // what the script in <head> has said (DAN-231).
    document.documentElement.lang = readLocal().locale;
  }, [title, locale]);
  // An address that cannot be a shop's is known before the page's first title has arrived, which would then take the tab back (DAN-278).
  useEffect(() => {
    if (!noShop || !tab) return;
    const keep = () => {
      if (document.title !== tab) document.title = tab;
    };
    keep();
    const watch = new MutationObserver(keep);
    watch.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => watch.disconnect();
  }, [noShop, tab]);

  useEffect(() => {
    const was = document.documentElement.hasAttribute("data-large-text");
    const now = document.documentElement.toggleAttribute("data-large-text", largeTextApplies(atTable, largeText));
    // The size of every word has just changed: what was measured at the old size is measured again.
    if (was !== now) refitRollingWords();
  }, [atTable, largeText]);

  // The category tabs stick just under this bar. At a table the bar is taller, so its height is measured.
  // On a phone the bar hides while the menu is scrolled down, and the tabs dock to the top.
  useLayoutEffect(() => {
    const element = bar.current;
    if (!element) return;
    const apply = () => document.documentElement.style.setProperty("--site-bar", hideBar ? "0px" : `${element.offsetHeight}px`);
    apply();
    const watch = new ResizeObserver(apply);
    watch.observe(element);
    return () => {
      watch.disconnect();
      document.documentElement.style.removeProperty("--site-bar");
    };
  }, [hideBar]);

  useEffect(() => {
    document.documentElement.toggleAttribute("data-bar-hidden", hideBar);
    return () => document.documentElement.removeAttribute("data-bar-hidden");
  }, [hideBar]);

  useEffect(() => {
    if (!phone) return;
    let state = startBarScroll(window.scrollY);
    let frame = 0;
    const look = () => {
      frame = 0;
      state = stepBarScroll(state, window.scrollY, { enabled: true });
      setBarHidden(state.hidden);
    };
    const scrolled = () => {
      if (!frame) frame = window.requestAnimationFrame(look);
    };
    window.addEventListener("scroll", scrolled, { passive: true });
    return () => {
      window.removeEventListener("scroll", scrolled);
      window.cancelAnimationFrame(frame);
    };
  }, [phone]);

  const language =
    offered.length > 0 ? (
      <LanguagePicker locale={locale} reading={reading} offered={offered} />
    ) : (
      <Segmented label={t("language")} className="shrink-0">
        <Segment pressed={locale === "en"} onClick={() => setLocale("en")} data-language="en">
          EN
        </Segment>
        <Segment pressed={locale === "zh-Hant"} onClick={() => setLocale("zh-Hant")} data-language="zh-Hant">
          <span className="font-zh font-medium">中文</span>
        </Segment>
      </Segmented>
    );
  const largeButton = atTable ? (
    <button
      type="button"
      aria-pressed={largeText}
      onClick={() => setLargeText(!largeText)}
      data-testid="large-text"
      className={`press min-h-11 shrink-0 rounded-control border px-3.5 font-display text-sm ${largeText ? "border-ink bg-ink text-paper" : "border-edge bg-card text-ink"}`}
    >
      {t("largeText")}
    </button>
  ) : null;

  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50 focus:rounded-control focus:bg-card focus:px-4 focus:py-2 focus:shadow-float">
        {t("skip")}
      </a>
      {/* The party was moved (DAN-211, text 52): said over whatever the guest is at, the bill and a payment too, until read. */}
      {movedTo && seat ? (
        <div className="fixed inset-x-0 top-0 z-[70] px-clear-4 pt-[max(0.5rem,env(safe-area-inset-top))]" data-over-stays data-testid="party-moved">
          <div className="mx-auto flex max-w-form items-center gap-3 rounded-field bg-ink py-2 pr-2 pl-4 text-paper shadow-float">
            <p className="min-w-0 flex-1 font-semibold" role="alert">
              {t("partyMoved").replace("{name}", movedTo)}
            </p>
            <IconButton label={t("close")} onClick={() => sayMoved(null)} className="border border-paper/40" data-testid="party-moved-close">
              <X aria-hidden className="size-5" strokeWidth={2.25} />
            </IconButton>
          </div>
        </div>
      ) : null}
      {/* Whether it is a demo is known once the shop has loaded: the strip opens its own space then, and the page moves down with it. */}
      <Collapse open={demo} solid className="grid-cols-1">
        {demo ? <DemoRibbon /> : null}
      </Collapse>
      <header ref={bar} className="site-bar sticky top-0 z-30 bg-paper" data-hidden={hideBar || undefined} data-testid="site-bar" style={{ viewTransitionName: "site-bar" }}>
        {atTable && table && state.status === "ready" ? (
          <div className="mx-auto max-w-shop px-clear-4 py-2">
            <Link href={path("/")} prefetch={false} transitionTypes={home ? undefined : BACK} className="flex min-w-0 items-center gap-2 rounded-xl">
              <ShopLogo shop={state.shop} />
              <span className="flex min-w-0 items-center gap-1.5">
                <span className={open ? "live-dot text-ok" : "inline-block size-2 shrink-0 rounded-full bg-ink-soft/50"} aria-hidden />
                <span className="font-display text-sm leading-tight">
                  {primaryName(state.shop.name, state.shop.nameZh, locale)}
                  {secondaryName(state.shop.name, state.shop.nameZh, locale) ? (
                    <span className="ml-1.5 font-zh text-xs font-normal text-ink-soft">{secondaryName(state.shop.name, state.shop.nameZh, locale)}</span>
                  ) : null}
                </span>
              </span>
            </Link>
            {/* Its own line: the shop's name and the switches cannot squeeze the table. */}
            <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
              <span className="shrink-0 font-display text-[2.125rem] leading-none whitespace-nowrap tracking-tight" data-testid="table-name">
                {t("tableLarge").replace("{name}", table)}
              </span>
              <span className="flex shrink-0 items-center gap-2">
                {largeButton}
                {language}
              </span>
            </div>
            <span className="sr-only" data-testid="ordering-for">
              {ordering}
            </span>
          </div>
        ) : (
          // Tall enough for a shop's two names and the line under them from the start, so the page does not move as they arrive (DAN-217).
          <div className="mx-auto flex min-h-18 max-w-shop items-center justify-between gap-3 px-clear-4 py-1.5">
            {state.status === "ready" ? (
              <Home to={closedByDan ? null : path("/")} back={!home}>
                <ShopLogo shop={state.shop} />
                <span className="min-w-0">
                  <span className="block font-display text-[1.0625rem] leading-tight">
                    {primaryName(state.shop.name, state.shop.nameZh, locale)}
                  </span>
                  {secondaryName(state.shop.name, state.shop.nameZh, locale) ? (
                    <span className="mt-0.5 block font-zh text-sm font-normal leading-tight text-ink-soft">{secondaryName(state.shop.name, state.shop.nameZh, locale)}</span>
                  ) : null}
                  {closedByDan ? null : (
                    <span className="mt-0.5 flex items-center gap-1.5 text-[0.8125rem] leading-tight text-ink-soft">
                      <span className={open ? "live-dot text-ok" : "inline-block size-2 rounded-full bg-ink-soft/50"} aria-hidden />
                      <span className="truncate" data-testid="ordering-for">
                        {ordering}
                      </span>
                    </span>
                  )}
                </span>
              </Home>
            ) : (
              // No link until it has a name to give it. Where there is no shop, nothing is on its way either.
              <span className="flex items-center gap-3" aria-hidden>
                {state.status === "loading" ? (
                  <>
                    <span className="shimmer size-11 rounded-field" />
                    <span className="shimmer h-4 w-32 rounded-full" />
                  </>
                ) : null}
              </span>
            )}
            {language}
          </div>
        )}
      </header>

      <main id="main" className="mx-auto w-full max-w-shop flex-1 px-clear-4 pt-4 pb-10">
        {state.status === "loading" ? <Loading label={t("loading")} /> : null}
        {state.status === "error" ? (
          <div className="mx-auto max-w-form space-y-stack card p-6 text-center max-[22.5rem]:px-3" role="alert" data-testid="shop-error">
            {noShop ? (
              <>
                <h1 className="type-section">{t(whichShop ? "whichShopTitle" : "noShopTitle")}</h1>
                <p className="text-ink-soft">{t(whichShop ? "whichShopBody" : "noShopBody")}</p>
                <a href={DAN_SITE} className={buttonClass("line")}>
                  {t("goToDan")}
                </a>
              </>
            ) : (
              <p className="type-sub">{t(loadErrorKey(state.code))}</p>
            )}
            {state.code !== "not_configured" && !noShop ? (
              <Button variant="line" onClick={retryShop}>
                {t("retry")}
              </Button>
            ) : null}
          </div>
        ) : null}
        {/* Why nothing can be ordered, said here once, on the menu (DAN-114): the bar above carries the short word on every page, and the shop's own panel does not repeat it. A state, not an error, so not in red. */}
        {home && offer && !offer.open && !(offer.reason === "table_only" && tableNotice) ? (
          <div className="mb-4" data-testid="not-ordering" data-reason={offer.reason}>
            <Notice tone="warn">
              {t(
                tableWords(
                  offer.reason === "paused"
                    ? "shopClosedNow"
                    : offer.reason === "table_off"
                      ? "tableOff"
                      : offer.reason === "table_only"
                        ? "tableOnly"
                        : offer.reason === "table_paying"
                          ? "tablePaying"
                          : "notTakingOrders",
                  seat !== null,
                ),
              )}
            </Notice>
            {/* Waiting for it to open (DAN-277): nothing polls, so the page looks when asked. */}
            {offer.reason === "paused" ? (
              <Button
                variant="line"
                className="mt-2"
                busy={looking}
                working={t("checking")}
                onClick={() => {
                  setLooking(true);
                  void reloadShop().finally(() => setLooking(false));
                }}
                data-testid="look-again"
              >
                {t("lookAgain")}
              </Button>
            ) : null}
            {/* Not at a table, where a member of staff takes the order (DAN-274). */}
            {offer.reason === "closed" && seat === null && state.status === "ready" && state.shop.phone ? (
              <div className="mt-2">
                <CallShop phone={state.shop.phone} />
              </div>
            ) : null}
          </div>
        ) : null}
        {/* Why the phone is not at a table (DAN-130): it closed, an old card's link, or the shop's refusal. Collection, where the shop offers it, is a tap away. */}
        {state.status === "ready" && tableNotice && !seat && !joining && !closedByDan ? (
          <div className="mb-4 flex flex-wrap items-center gap-2 sm:flex-nowrap sm:gap-3" data-testid="table-notice" data-notice={tableNotice}>
            <Notice tone="warn" className="w-full sm:w-auto sm:flex-1">
              {t(tableNoticeCopy(tableNotice, demo, demoTableOffered))}
            </Notice>
            {toTry ? (
              <Button
                variant="line"
                busy={askingTable}
                working={t("checking")}
                onClick={() => {
                  if (toTry !== "link") return router.replace(sitePath(toTry.card));
                  setAskingTable(true);
                  void adoptTableFromAddress(window.location.search).finally(() => setAskingTable(false));
                }}
                data-testid="table-retry"
              >
                {t("retry")}
              </Button>
            ) : null}
            {offer?.open && offer.ways.includes("collection") ? (
              <Button variant="line" onClick={() => setTableNotice(null)} data-testid="table-notice-collection">
                {t("collectionOnly")}
              </Button>
            ) : null}
          </div>
        ) : null}
        {/* After "Not at a table?": said, with the way back to the table and its bill (DAN-274). */}
        {state.status === "ready" && leftSeat && !seat && !tableNotice && !joining && offer?.open && offer.ways.includes("collection") ? (
          <div className="mb-4 flex flex-wrap items-center gap-2 sm:flex-nowrap sm:gap-3" data-testid="left-table">
            {switchedToCollection ? null : (
              <Notice tone="ok" className="w-full sm:w-auto sm:flex-1">
                {t("collectingNow")}
              </Notice>
            )}
            <Button variant="line" onClick={backToLeftSeat} data-testid="back-to-table">
              {t("backToTable").replace("{name}", leftSeat.name)}
            </Button>
          </div>
        ) : null}
        {/* A demo with tables has no card to scan (RK, 17 Dec 2026): the cloud seats the visitor at a table nobody is at. */}
        {demoTableOffered ? <DemoTable /> : null}
        {offer?.open && offer.reason === "table_off" ? (
          <div className="mb-4 space-y-2 sm:flex sm:items-center sm:gap-3 sm:space-y-0" data-testid="table-off">
            <Notice tone="warn" className="sm:flex-1">
              {t("tableOff")}{gap(locale)}{t("tableOffCollection")}
            </Notice>
            <Button variant="line" onClick={dropSeat}>
              {t("collectionOnly")}
            </Button>
          </div>
        ) : null}
        {/* Call staff (DAN-132) on pages other than the menu: in reach at the bottom, and only while ordering at a table. The menu puts it beside the bill. */}
        {state.status === "ready" && seatToken && atTable && !home ? <CallStaff token={seatToken} dock /> : null}
        {state.status === "ready" && table && !joining && offer?.ways.includes("eat_in") && (offer.ways.length > 1 || state.shop.ordering.collection) ? (
          <div className="mb-4">
            <LinkButton className="text-sm" onClick={leaveSeat} data-testid="not-at-table">
              {t("notAtTable")}
            </LinkButton>
          </div>
        ) : null}
        {state.status === "ready" ? <OwnTitle value={setOwn}>{children(state.shop, state.menu)}</OwnTitle> : null}
      </main>

      {/* Once there is a page to stand under. Drawn while the menu is on its way, it was pushed off the screen as the menu came, and the whole page counted as jumping (DAN-217). */}
      {state.status === "loading" ? null : (
        <SiteFoot shop={state.status === "ready" ? state.shop : null} />
      )}
    </div>
  );
}

/** The shop's logo and name in the bar: the way to its menu, and only its name where there is none to go to. */
function Home({ to, back, children }: { to: string | null; back: boolean; children: React.ReactNode }) {
  const look = "flex min-w-0 items-center gap-3 rounded-xl";
  if (to === null) return <span className={look}>{children}</span>;
  return (
    <Link href={to} prefetch={false} transitionTypes={back ? BACK : undefined} className={look}>
      {children}
    </Link>
  );
}

/** The shape of a menu while it loads: a header and a few cards, with light passing over them. */
function Loading({ label }: { label: string }) {
  return (
    <div aria-busy="true">
      <p className="sr-only" role="status">
        {label}
      </p>
      <div aria-hidden className="space-y-4">
        <div className="shimmer h-28 rounded-panel sm:h-35" />
        <div className="flex gap-2">
          {[0, 1, 2].map((key) => (
            <span key={key} className="shimmer h-11 w-28 rounded-control" />
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((key) => (
            <div key={key} className="card p-2">
              <div className="shimmer aspect-square rounded-tile sm:aspect-[5/4]" />
              <div className="space-y-2 p-2 pt-3">
                <div className="shimmer h-4 w-3/4 rounded-full" />
                <div className="shimmer h-3 w-1/2 rounded-full" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * The shop's logo beside its name (DAN-92), on a white tile so any logo
 * reads on the page. Kept by the Dan cloud like an item photo. Without one,
 * the first letter of the shop's name, in its colour.
 */
export function ShopLogo({ shop, size = "size-11" }: { shop: Shop; size?: string }) {
  const src = photoUrl(brandLogo(shop.brand), "thumb");
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src) {
    return (
      <span aria-hidden className={`${size} grid shrink-0 place-items-center rounded-field bg-accent font-display text-lg text-on-accent`}>
        {(shop.name || shop.nameZh).trim().charAt(0).toUpperCase()}
      </span>
    );
  }
  return (
    // The cloud's own photo address, already sized.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" className={`${size} shrink-0 rounded-field bg-white object-contain`} onError={() => setFailed(src)} data-testid="shop-logo" />
  );
}

/**
 * The language, where the shop offers more for its menu (DAN-137): English
 * and Traditional Chinese, then the shop's others, each in its own words.
 * Only the menu's names change with the others; the page's own words stay in
 * English, or Traditional Chinese for Simplified.
 */
function LanguagePicker({ locale, reading, offered }: { locale: Locale; reading: MenuLanguage | null; offered: MenuLanguage[] }) {
  const { t } = useI18n();
  return (
    <label className="relative inline-flex shrink-0 items-center rounded-control bg-tint-2">
      <span className="sr-only">{t("language")}</span>
      <select
        value={reading ?? locale}
        onChange={(event) => chooseLanguage(event.target.value as Locale | MenuLanguage)}
        className="press min-h-11 max-w-36 cursor-pointer appearance-none truncate rounded-control bg-transparent py-1 pr-8 pl-3.5 font-display text-sm text-ink"
        data-testid="language-picker"
      >
        <option value="en">English</option>
        <option value="zh-Hant" lang="zh-Hant">
          繁體中文
        </option>
        {offered.map((code) => (
          <option key={code} value={code} lang={TAG[code]}>
            {OWN_NAME[code]}
          </option>
        ))}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute right-2.5 size-4 text-ink-soft" />
    </label>
  );
}
