"use client";

import { Info, Menu as MenuIcon, Search } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { photoUrl } from "@/lib/api";
import { countOf, dishOf, extrasFor, leastPrice, lines, listsAllergens, plain, plainLineOf, offSale, refOf } from "@/lib/basket";
import { addKey, useCartWaiting } from "@/lib/table-cart";
import { landingY } from "@/lib/hide-bar";
import { carriedBy, ownLabels } from "@/lib/constraints";
import { formatPence, labelled, primaryName, secondaryName } from "@/lib/format";
import { closed, opened, watchBack } from "@/lib/history-back";
import { useI18n, type CopyKey } from "@/lib/i18n";
import { fill } from "@/lib/money";
import { refs, secondaryZh, useMenuNames, useMenuReading } from "@/lib/menu-languages";
import { offerFor, type Way } from "@/lib/ordering";
import { nothingServedNow, servingLine, startsAgain } from "@/lib/serving";
import { useSitting } from "@/lib/sitting";
import { menuHead } from "@/lib/menu-head";
import { menuSlices, orderingAtTable, tableLine } from "@/lib/table-menu";
import { useConstraintGroups } from "@/lib/use-shop";
import { useMedia, prefersStill } from "@/lib/use-media";
import { useSeat, useTableClosed } from "@/lib/table";
import { useExit } from "@/lib/use-exit";
import { useOrderBasket, useOrderingHeld } from "@/lib/use-order-basket";
import { useSitePath } from "@/lib/use-site-path";
import type { Addon, Category, Menu, MenuItem, Serving, ServingNext, Shop } from "@/lib/types";
import { BillSheet, useBillOpen } from "./bill-sheet";
import { Collapse } from "@/stageshow/kit/motion/Collapse";
import { Roll } from "@/stageshow/kit/motion/Roll";
import { CallStaff } from "./call-staff";
import { CartProblemNote } from "./cart-problem-note";
import { DishChooser } from "./dish-chooser";
import { Figure } from "./rolling";
import { ShopFrame } from "./shop-frame";
import { TableRefusedNote, TableSentNote } from "./table-cart";
import { TakenOffNote } from "./taken-off-note";
import { CloseIcon, IconButton, MinusIcon, PlusIcon, QtyButton, TickIcon } from "./ui";
import { YourOrder } from "./your-order";

/** The bill beside the menu, on a screen wide enough for both. */
const WIDE = "(min-width: 64rem)";
/** How far down the screen a section's top must be to count as the one in view: under the shop's bar and the tabs. */
function underBars(): number {
  // 0px while the bar is hidden on a phone: that is a height, not a missing one.
  const read = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--site-bar"));
  const tabs = document.querySelector<HTMLElement>(".menu-tabs")?.offsetHeight ?? 60;
  return (Number.isNaN(read) ? 72 : read) + tabs + 24;
}

/** Bring a category to just under the bars. */
function jumpToCategory(id: string) {
  bringUnderBars(document.getElementById(`category-${id}`));
}

/** Bring a part of the menu to just under the bars, as they will stand once the page has moved (DAN-180). */
function bringUnderBars(part: Element | null) {
  if (!part) return;
  const top = landingY({
    sectionY: part.getBoundingClientRect().top + window.scrollY,
    fromY: window.scrollY,
    bar: document.querySelector<HTMLElement>(".site-bar")?.offsetHeight ?? 72,
    tabs: document.querySelector<HTMLElement>(".menu-tabs")?.offsetHeight ?? 60,
    hides: !window.matchMedia(WIDE).matches,
  });
  window.scrollTo({ top, behavior: prefersStill() ? "auto" : "smooth" });
}

/** A dish's price on the menu: the least it can be had for, with "from" where it can cost more (DAN-211, text 30). */
function menuPrice(item: MenuItem, t: (key: CopyKey) => string): string {
  const { pence, from } = leastPrice(item);
  return from ? t("priceFrom").replace("{price}", formatPence(pence)) : formatPence(pence);
}

/** The menu, with the paper bill (DAN-101). `startOpen`: the bill is up when the page opens (the `/checkout` address). */
export function MenuScreen({ startOpen = false }: { startOpen?: boolean }) {
  return <ShopFrame home>{(shop, menu) => <MenuList shop={shop} menu={menu} startOpen={startOpen} />}</ShopFrame>;
}

function MenuList({ shop, menu, startOpen }: { shop: Shop; menu: Menu; startOpen: boolean }) {
  const { t } = useI18n();
  const ordering = useOrderBasket();
  const seat = useSeat();
  const wide = useMedia(WIDE);
  // Browsing stays open; adding items only when this visit can order
  // (a table the shop does not take orders from must first switch to collection, and a table whose bill is out takes nothing new).
  const offer = offerFor(shop.ordering, seat?.name ?? null, seat?.status === "paying");
  // Nothing either after the table closed under the phone, until the guest scans again or asks for collection (DAN-274).
  const held = useOrderingHeld();
  const canOrder = !held && offer.open && offer.reason !== "table_off";
  const atTable = orderingAtTable(offer.ways);
  const [query, setQuery] = useState("");
  // The phone's Back, for a dish, the search and the bill (DAN-211, text 30).
  useEffect(watchBack, []);
  const categories = useMemo(() => [...menu.categories].sort((a, b) => a.sort - b.sort).filter((category) => menu.items.some((item) => item.categoryId === category.id)), [menu.categories, menu.items]);
  // The search looks in the names as the guest reads them too (DAN-137).
  const { names } = useMenuReading();
  const slices = menuSlices(menu.categories, menu.items, query, (item) => names.get(refs.item(item.id)));
  // The dish whose sheet is up, and which tap asked for it. The sheet closes a moment before the menu hears of it: a tap
  // on the same dish in that moment opens a sheet of its own, which the late word of the old one cannot take away (DAN-211).
  const [choosing, setChoosing] = useState<{ item: MenuItem; tap: number; from: HTMLElement } | null>(null);
  const taps = useRef(0);
  const choose = (item: MenuItem, from: HTMLElement) => setChoosing({ item, tap: (taps.current += 1), from });
  // The open sheet's dish as the menu has it now (DAN-279): one that has left the menu or its hours is not to be added.
  const listedNow = choosing ? dishOf(menu.items, refOf(choosing.item)) : undefined;
  const sheetItem = choosing ? (listedNow && !listedNow.notServed ? listedNow : { ...choosing.item, soldOut: true }) : null;
  // The table closed under an open dish: it shuts, so that the words at the top are seen (DAN-274).
  const closed = useTableClosed();
  const [wasClosed, setWasClosed] = useState(closed);
  if (wasClosed !== closed) {
    setWasClosed(closed);
    if (closed) setChoosing(null);
  }
  // The checkout is under way, on the bill: the "your order" strip waits for it, at any width.
  const checkingOut = useBillOpen();
  // While the bill is up on a phone, the menu under it is out of reach.
  const billUp = checkingOut && !wide;

  // Menus by time of day (DAN-166): the hours leave nothing to order now. The shop is open; ordering starts again with its next menu.
  if (nothingServedNow(menu)) {
    return (
      <>
        <Hero shop={shop} open={false} ways={offer.ways} />
        {/* An order already sent is still on its way (DAN-259). */}
        <div className="mt-1">
          <YourOrder shop={shop} />
        </div>
        <TableRefusedNote className="mt-4" />
        {/* What was on the order when the hours ended came off it. */}
        <TakenOffNote className="mt-4" />
        <NothingServed next={menu.serving?.next ?? null} />
      </>
    );
  }

  // A shop that has just joined has no menu yet.
  if (menu.items.length === 0) {
    return (
      <>
        <Hero shop={shop} open={offer.open} ways={offer.ways} />
        <div className="mt-6 card px-6 py-12 text-center" data-testid="menu-empty">
          <h2 className="type-page">{t("menuEmptyTitle")}</h2>
          <p className="mt-2 type-lede text-ink-soft">{t("menuEmptyLede")}</p>
        </div>
      </>
    );
  }

  return (
    <div className={`menu-list ${atTable ? "menu-list-table" : ""}`}>
      <Hero shop={shop} open={offer.open} ways={offer.ways} serving={menu.serving ?? null} />
      <BeforeOrdering shop={shop} ways={offer.ways} />
      <div className="mt-1">
        <YourOrder shop={shop} hold={checkingOut} />
      </div>
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_23rem] lg:items-start lg:gap-8">
        <div className="min-w-0" inert={billUp || undefined}>
          <h2 className="sr-only">{t("menu")}</h2>
          <CategoryTabs
            categories={query.trim() ? slices.map((slice) => slice.category) : categories}
            all={categories}
            catalogue={atTable}
            query={query}
            onQuery={setQuery}
            onJump={(id) => {
              setQuery("");
              // The section is back on the page once the search has cleared.
              window.setTimeout(() => jumpToCategory(id), 0);
            }}
          />
          {query.trim() && slices.length === 0 ? (
            <p className="mb-6 wrap-anywhere type-lede text-ink-soft" data-testid="search-none">
              {fill(t("searchNone"), { query: query.trim() })}
            </p>
          ) : null}
          {atTable ? <OrderAgain menu={menu} canOrder={canOrder} onChoose={choose} /> : null}
          <div className="space-y-10">
            {slices.map((slice) => (
              <MenuSection key={slice.category.id} category={slice.category} menu={menu} items={slice.items} canOrder={canOrder} onChoose={choose} />
            ))}
          </div>
        </div>
        {/* The bill: beside the menu on a wide screen, at the foot of the screen on a phone. Call staff sits with it at a table.
            As tall as the menu, so the bill has the menu's whole length to stay in view along. */}
        <div className="lg:self-stretch">
          {atTable && seat?.token && wide ? (
            <div className="mb-3">
              <CallStaff token={seat.token} />
            </div>
          ) : null}
          <BillSheet shop={shop} menu={menu} wide={wide} startOpen={startOpen} />
        </div>
      </div>
      {atTable && seat?.token && !wide ? <CallStaff token={seat.token} dock /> : null}
      {/* Once another guest at the table has sent its order, where the bill was. */}
      <TableSentNote />
      <CartProblemNote />
      {/* What the shop would not take from this table (DAN-276), and what came off the order when its hours ended (DAN-166).
          The bill says both while it is up, and beside the menu on a wide screen. */}
      {wide || checkingOut ? null : (
        <div className="fixed inset-x-4 top-[calc(var(--site-bar,4.5rem)+0.75rem)] z-20 mx-auto max-w-md space-y-2">
          <TableRefusedNote float />
          <TakenOffNote float />
        </div>
      )}

      {choosing && sheetItem ? (
        <DishChooser
          key={choosing.tap}
          item={sheetItem}
          from={choosing.from}
          menu={menu}
          dishAddons={extrasFor(sheetItem, menu.addons)}
          canAdd={canOrder && !offSale(sheetItem)}
          atTable={atTable}
          phone={shop.phone}
          onClose={() => setChoosing(null)}
          onAdd={(choice) => ordering.add({ ...refOf(sheetItem), options: choice.options, addons: choice.addons }, choice.qty)}
          room={(choice) => ordering.room({ ...refOf(sheetItem), ...choice })}
        />
      ) : null}
    </div>
  );
}

/**
 * The shop at the top of its menu (DAN-100): its name on its own colour, that
 * it is open, and where it is, kept short so the food starts on the first
 * screen of a phone (DAN-219; before, it was twice as tall, with a sentence
 * about ordering ahead). The colour is plain, with one soft light on it, so
 * nothing crosses the words (DAN-191).
 * A shop not taking orders says so once, above this panel (DAN-114): the
 * panel then keeps to the shop's name and where it is.
 * A guest at a table also reads that the order is brought to them.
 */
function Hero({ shop, open, ways, serving = null }: { shop: Shop; open: boolean; ways: Way[]; serving?: Serving | null }) {
  const { t, locale } = useI18n();
  // The menus being served now, and when each ends (DAN-166): "Breakfast until 11:30".
  const served = open ? (serving?.menus ?? []).map((menu) => ({ id: menu.id, line: servingLine(menu, primaryName(menu.nameEn, menu.nameZh, locale), t) })) : [];
  const path = useSitePath();
  const line = open ? tableLine(shop.ordering, ways) : null;
  const other = secondaryName(shop.name, shop.nameZh, locale);
  const where = [shop.address, shop.city].filter(Boolean).join(", ");
  // Book a table (DAN-157), where the cloud says the shop takes bookings online.
  const booking = shop.bookings?.offered === true;
  return (
    <section className="relative isolate overflow-hidden rounded-panel bg-accent text-on-accent" aria-labelledby="shop-title" data-testid="shop-hero">
      <span aria-hidden className="absolute inset-0 -z-10 bg-[radial-gradient(85%_130%_at_100%_0%,rgb(255_255_255/0.2),transparent_62%)]" />
      <div className="relative px-5 py-4 sm:px-7 sm:py-6">
        {/* Both names on one line where there is room for them. */}
        <div className="arrive flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <h1 id="shop-title" className="font-display text-[1.75rem] leading-tight font-[650] tracking-[-0.03em] sm:text-[2.5rem]">
            {primaryName(shop.name, shop.nameZh, locale)}
          </h1>
          {other ? <p className="font-zh opacity-90 sm:text-xl">{other}</p> : null}
        </div>
        {line ? (
          <p className="arrive mt-1 text-sm leading-relaxed opacity-95 sm:text-base" style={{ animationDelay: "60ms" }}>
            {t(line)}
          </p>
        ) : null}
        {open || where || shop.phone || booking ? (
          <div className="arrive mt-3 flex flex-wrap items-center gap-2 text-sm" style={{ animationDelay: "100ms" }}>
            {open ? (
              <p className="inline-flex items-center gap-2 rounded-small bg-black/20 px-3 py-1 font-medium" data-testid="open-now">
                <span className="live-dot text-[#86efac]" aria-hidden />
                {t("openNow")}
              </p>
            ) : null}
            {served.length > 0 ? (
              <ul className="flex flex-wrap items-center gap-2 font-medium" data-testid="serving-now">
                {served.map((menu) => (
                  <li key={menu.id} className="rounded-small bg-black/20 px-3 py-1" data-testid="serving-menu">
                    {menu.line}
                  </li>
                ))}
              </ul>
            ) : null}
            {where ? <p className="rounded-small bg-black/15 px-3 py-1">{where}</p> : null}
            {shop.phone ? (
              <a className="press relative rounded-small bg-white/15 px-3 py-1 font-medium underline-offset-4 after:absolute after:inset-x-0 after:-inset-y-2 hover:underline" href={`tel:${shop.phone.replace(/\s/g, "")}`}>
                {shop.phone}
              </a>
            ) : null}
            {booking ? (
              <Link href={path("/book")} prefetch={false} className="press relative rounded-small bg-white px-3 py-1 font-medium text-ink after:absolute after:inset-x-0 after:-inset-y-2 hover:bg-white/90" data-testid="book-table">
                {t("bookTable")}
              </Link>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

/**
 * What a customer has to know before anything is on the bill (DAN-286), under
 * the shop's panel and on the page's own ground, where small words read well:
 * how to pay, what a delivery adds and its minimum, and that the prices
 * include any VAT. Read in a further language (DAN-137), also that the names
 * are a translation.
 */
function BeforeOrdering({ shop, ways }: { shop: Shop; ways: Way[] }) {
  const { t, locale } = useI18n();
  const { reading } = useMenuReading();
  return (
    <div className="mt-2 space-y-1 px-1 type-hint text-ink-soft">
      <p data-testid="menu-head" className="break-keep wrap-anywhere text-pretty">{menuHead(shop.ordering, ways, locale, t).join(locale === "en" ? " " : "")}</p>
      {reading ? <p data-testid="menu-translated">{t("headTranslated")}</p> : null}
    </div>
  );
}

/**
 * Menus by time of day (DAN-166): the hours leave nothing to order now. Says
 * so, and when ordering starts again, where the shop's next menu says when.
 */
function NothingServed({ next }: { next: ServingNext | null }) {
  const { t, locale } = useI18n();
  const again = startsAgain(next, t, locale);
  return (
    <div className="mt-6 card px-6 py-12 text-center" data-testid="nothing-served">
      <h2 className="type-page">{t("nothingServed")}</h2>
      {again ? (
        <p className="mt-2 type-lede text-ink-soft" data-testid="ordering-starts">
          {again}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The categories, as tabs that stay at the top while the menu scrolls under
 * them: one track, as every choice of a few is (DAN-191). The tab of the
 * section in view stands on the surface, on a highlight that slides to it; a tab
 * tapped brings its section into view. Where more tabs are out of sight, the
 * words fade at that end of the track.
 */
function CategoryTabs({
  categories,
  all,
  catalogue,
  query,
  onQuery,
  onJump,
}: {
  categories: Category[];
  /** Every category, for the list. The tabs themselves follow the search. */
  all: Category[];
  /** The all-categories button, only while ordering at a table. */
  catalogue: boolean;
  query: string;
  onQuery: (value: string) => void;
  onJump: (id: string) => void;
}) {
  const { t, locale } = useI18n();
  // The guest's language changes the tabs' widths (DAN-137).
  const { reading, names } = useMenuReading();
  const [active, setActive] = useState(categories[0]?.id ?? null);
  const [open, setOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [fade, setFade] = useState({ left: false, right: false });
  const quietUntil = useRef(0);
  const row = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [pill, setPill] = useState<{ x: number; width: number } | null>(null);
  const showList = catalogue && all.length >= 2;
  const { shown: listShown, leaving: listLeaving } = useExit(open ? true : null, "list", 140);
  /** Closed with the keyboard, or by choosing: the button it opened from has the keyboard again. */
  const shutList = () => {
    setOpen(false);
    list.current?.querySelector("button")?.focus({ preventScroll: true });
  };
  const showSearch = searchOpen || query.trim().length > 0;

  useEffect(() => {
    if (!open) return;
    const pointer = (event: PointerEvent) => {
      if (!list.current?.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      if (list.current?.contains(document.activeElement)) list.current.querySelector("button")?.focus({ preventScroll: true });
    };
    window.addEventListener("pointerdown", pointer);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", pointer);
      window.removeEventListener("keydown", key);
    };
  }, [open]);

  // Which section is in view: the last whose top has passed under the bars, or the last of all at the foot of the page.
  useEffect(() => {
    let frame = 0;
    const look = () => {
      frame = 0;
      if (Date.now() < quietUntil.current) return;
      let current = categories[0]?.id ?? null;
      for (const category of categories) {
        const section = document.getElementById(`category-${category.id}`);
        if (section && section.getBoundingClientRect().top <= underBars()) current = category.id;
      }
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) current = categories.at(-1)?.id ?? current;
      setActive(current);
    };
    const scrolled = () => {
      if (!frame) frame = window.requestAnimationFrame(look);
    };
    frame = window.requestAnimationFrame(look);
    window.addEventListener("scroll", scrolled, { passive: true });
    return () => {
      window.removeEventListener("scroll", scrolled);
      window.cancelAnimationFrame(frame);
    };
  }, [categories]);

  // The highlight sits under the lit tab, and the row scrolls to keep that tab in sight.
  useLayoutEffect(() => {
    const container = row.current;
    const place = () => {
      const tab = container?.querySelector<HTMLElement>(`[data-tab="${active}"]`);
      if (!container || !tab) return;
      setPill({ x: tab.offsetLeft, width: tab.offsetWidth });
      container.scrollTo({ left: tab.offsetLeft - (container.clientWidth - tab.offsetWidth) / 2, behavior: prefersStill() ? "auto" : "smooth" });
    };
    place();
    // Tab widths change once the typeface has loaded.
    void document.fonts?.ready.then(place);
    const resized = new ResizeObserver(place);
    if (container) resized.observe(container);
    return () => resized.disconnect();
    // The tabs shown change with a search: the lit tab may have moved (DAN-180).
  }, [active, categories, locale, reading, names]);

  useEffect(() => {
    const container = row.current;
    if (!container) return;
    const look = () => {
      const max = container.scrollWidth - container.clientWidth;
      setFade({ left: container.scrollLeft > 4, right: max - container.scrollLeft > 4 });
    };
    look();
    container.addEventListener("scroll", look, { passive: true });
    const resized = new ResizeObserver(look);
    resized.observe(container);
    return () => {
      container.removeEventListener("scroll", look);
      resized.disconnect();
    };
  }, [categories, locale, reading, names]);

  useEffect(() => {
    if (showSearch) search.current?.focus({ preventScroll: true });
  }, [showSearch]);

  // The phone's Back closes the search, and the customer stays in the shop (DAN-211, text 30).
  const closeSearch = useCallback(() => {
    onQuery("");
    setSearchOpen(false);
  }, [onQuery]);
  useEffect(() => (searchOpen ? opened("search", closeSearch) : undefined), [searchOpen, closeSearch]);

  /** The keyboard's search key, and the button beside the box: the keyboard goes away, and the first dish found comes under the box. */
  const find = () => {
    search.current?.blur();
    // Its list, which stands still: the dish itself may still be rising into place.
    if (query.trim()) bringUnderBars(document.querySelector(".menu-section ul"));
  };

  if (!showList && categories.length < 2 && !showSearch) {
    return (
      <div className="mb-4 flex justify-end">
        <IconButton label={t("searchMenu")} onClick={() => setSearchOpen(true)} data-testid="menu-search-open">
          <Search className="size-5" />
        </IconButton>
      </div>
    );
  }
  return (
    <nav className="menu-tabs sticky top-[var(--site-bar,4.5rem)] z-20 -mx-4 mb-4 bg-paper px-4 py-2 transition-[top] duration-300 lg:-mx-4 lg:px-4" aria-label={t("menu")} data-testid="category-tabs">
      <div className="flex items-center gap-2">
        {showList ? (
          <div ref={list} className="relative shrink-0">
            <IconButton label={t("allCategories")} aria-expanded={open} aria-controls="category-list" onClick={() => setOpen((value) => !value)} data-testid="all-categories">
              <MenuIcon className="size-5" />
            </IconButton>
            {listShown ? (
              <ul id="category-list" data-testid="category-list" data-leaving={listLeaving || undefined} inert={listLeaving || undefined} className="drop-list absolute top-full left-0 z-30 mt-2 max-h-80 w-64 overflow-auto rounded-tile bg-card p-1 shadow-float">
                {all.map((category) => (
                  <li key={category.id}>
                    <button
                      type="button"
                      className="press flex min-h-11 w-full cursor-pointer items-center rounded-row px-3 text-left hover:bg-tint-1"
                      onClick={() => {
                        shutList();
                        onJump(category.id);
                      }}
                    >
                      <CategoryTabName category={category} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
        <div className="min-w-0 flex-1">
          <div className="w-fit max-w-full rounded-control bg-tint-2">
          <div
            ref={row}
            className="tab-row no-scrollbar relative flex min-w-0 overflow-x-auto p-1"
            data-fade-left={fade.left || undefined}
            data-fade-right={fade.right || undefined}
            data-testid="category-tab-row"
          >
            {pill ? <span aria-hidden className="tab-pill absolute top-1 bottom-1 left-0 rounded-small bg-card shadow-knob" style={{ width: pill.width, transform: `translateX(${pill.x}px)` }} /> : null}
            {categories.map((category) => (
              <button
                key={category.id}
                type="button"
                data-tab={category.id}
                aria-pressed={category.id === active}
                onClick={() => {
                  setActive(category.id);
                  quietUntil.current = Date.now() + 900;
                  jumpToCategory(category.id);
                }}
                className={`press relative z-10 min-h-9 shrink-0 cursor-pointer rounded-small px-3.5 text-[0.9375rem] whitespace-nowrap transition-colors duration-200 after:absolute after:inset-x-0 after:-inset-y-1 ${category.id === active ? "text-ink" : "text-ink-soft hover:text-ink"}`}
              >
                <CategoryTabName category={category} />
              </button>
            ))}
          </div>
          </div>
        </div>
        {showSearch ? (
          <IconButton
            label={t("searchClose")}
            onClick={() => {
              closed("search");
              closeSearch();
            }}
            data-testid="menu-search-close"
          >
            <CloseIcon className="size-5" />
          </IconButton>
        ) : (
          <IconButton label={t("searchMenu")} onClick={() => setSearchOpen(true)} data-testid="menu-search-open">
            <Search className="size-5" />
          </IconButton>
        )}
      </div>
      <Collapse open={showSearch}>
        {showSearch ? (
        <form
          role="search"
          className="mt-2 flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            find();
          }}
        >
          <label className="sr-only" htmlFor="menu-search">
            {t("searchMenu")}
          </label>
          <input
            ref={search}
            id="menu-search"
            type="search"
            enterKeyHint="search"
            value={query}
            onChange={(event) => onQuery(event.target.value)}
            placeholder={t("searchMenuHint")}
            className="field min-h-11 min-w-0 flex-1 rounded-control px-4"
            data-testid="menu-search"
          />
          <IconButton label={t("searchMenu")} onClick={find} data-testid="menu-search-go">
            <Search className="size-5" />
          </IconButton>
        </form>
        ) : null}
      </Collapse>
    </nav>
  );
}

/** A category's name on its tab, in the language the guest reads (DAN-137). */
function CategoryTabName({ category }: { category: Category }) {
  const shown = useMenuNames()(category.nameEn, category.nameZh, refs.category(category.id));
  return (
    <>
      <span className="font-display" lang={shown.lang}>
        {shown.primary}
      </span>
      {shown.secondary ? <span className={`ml-1.5 ${secondaryZh(shown)} text-sm`}>{shown.secondary}</span> : null}
    </>
  );
}

/**
 * One category: its name, then its items. Where any item in it has a photo
 * the items are cards with pictures; where none has, they are rows on one
 * card that say more, so a shop with no photos reads as well as one with them.
 */
function MenuSection({
  category,
  menu,
  items,
  canOrder,
  onChoose,
}: {
  category: Category;
  menu: Menu;
  items: MenuItem[];
  canOrder: boolean;
  onChoose: (item: MenuItem, from: HTMLElement) => void;
}) {
  const { t } = useI18n();
  // At a table, the table's shared cart (DAN-136): what everyone there has added.
  const { basket, table } = useOrderBasket();
  // "1 in your order" counts what the bill has lines for (DAN-279). At a table the lines are the shop's, and all are on it.
  const onBill = lines(basket, menu.items, menu.addons, Boolean(table)).map((line) => line.entry);
  // In the language the guest reads (DAN-137), where the shop published one.
  const heading = useMenuNames()(category.nameEn, category.nameZh, refs.category(category.id));
  const pictured = items.some((item) => photoUrl(item.photo, "thumb"));
  return (
    <section id={`category-${category.id}`} data-category={category.id} className="menu-section" aria-labelledby={`category-title-${category.id}`}>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        {/* The second name keeps to one piece: on a narrow phone it goes under the first, and is never broken mid-word. */}
        <h3 id={`category-title-${category.id}`} className="flex min-w-0 flex-wrap items-baseline gap-x-2 type-section">
          <span lang={heading.lang}>{heading.primary}</span>
          {heading.secondary ? <span className={`${secondaryZh(heading)} text-base font-normal whitespace-nowrap text-ink-soft`}>{heading.secondary}</span> : null}
        </h3>
        <span className="shrink-0 type-hint text-ink-soft">{t("categoryCount").replace("{n}", String(items.length))}</span>
      </div>
      <ul className={pictured ? "grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4" : "card px-5 py-1 sm:grid sm:grid-cols-2 sm:gap-x-10"}>
        {items.map((item, index) => (
          <Dish
            key={item.id}
            index={index}
            item={item}
            items={menu.items}
            layout={pictured ? "card" : "row"}
            qty={countOf(onBill, item)}
            line={plainLineOf(basket, item)}
            canOrder={canOrder}
            dishAddons={extrasFor(item, menu.addons)}
            onChoose={(from) => onChoose(item, from)}
          />
        ))}
      </ul>
    </section>
  );
}

/**
 * One item on the menu: its picture 8px inside the card (DAN-191), its
 * number, its name and price, and a plus. How it is taken, what a set
 * includes and the allergens it lists are on its sheet, which a tap on the
 * card opens; an item that lists any allergen, or has a choice that brings
 * one, carries a small "Allergens" mark (DAN-114, back with DAN-188). The
 * allergens themselves are on that sheet and at the checkout.
 * The plus adds a plain item, one a tap; an item with choices opens its sheet.
 * A plain item already on the bill shows − qty + on the card.
 */
function Dish({
  index,
  item,
  items,
  layout,
  qty,
  line,
  canOrder,
  dishAddons,
  onChoose,
}: {
  index: number;
  item: MenuItem;
  /** The whole menu: a set meal carries what its dishes do, whatever the search shows. */
  items: MenuItem[];
  layout: "card" | "row";
  qty: number;
  line: ReturnType<typeof plainLineOf>;
  canOrder: boolean;
  dishAddons: Addon[];
  onChoose: (from: HTMLElement) => void;
}) {
  const { t, locale } = useI18n();
  const constraintGroups = useConstraintGroups();
  const ordering = useOrderBasket();
  const held = useOrderingHeld();
  const [failed, setFailed] = useState(false);
  const [added, setAdded] = useState(false);
  const groups = item.options ?? [];
  // An item with options, or an extra of its own or its category's the customer may tick: it is chosen before it is added.
  const asks = groups.length > 0 || dishAddons.some((addon) => !addon.required);
  const shown = useMenuNames()(item.nameEn, item.nameZh, refs.item(item.id));
  const name = shown.primary;
  const label = `${item.number} ${name}`;
  const photo = failed ? null : photoUrl(item.photo, "thumb");
  const price = menuPrice(item, t);
  const simple = !asks && Boolean(line);
  // At a table an add is out until the shop answers: the + waits and takes no second press (DAN-279).
  const out = useCartWaiting();
  const adding = ordering.table && !asks ? out.has(addKey(plain(item))) : undefined;
  // At a table the tick waits for the shop's answer, so that a dish that did not arrive is never ticked (DAN-279).
  const [had, setHad] = useState<number | null>(null);
  if (had !== null && !adding) {
    setHad(null);
    if (qty > had) setAdded(true);
  }
  // 20 of the dish as it comes are on the order already, or it has 30 lines and this would be another (DAN-211, text 29).
  const full = asks ? null : ordering.room(plain(item)).full;
  // The bill prints what was added (DAN-114): nothing flies to it.
  const addOne = () => {
    ordering.add(plain(item), 1);
    if (ordering.table) setHad(qty);
    else setAdded(true);
  };
  const takeOne = () => {
    if (ordering.table && line?.id) ordering.change(line, -1);
    else ordering.add(plain(item), -1);
  };
  useEffect(() => {
    if (!added) return;
    const timer = window.setTimeout(() => setAdded(false), 700);
    return () => window.clearTimeout(timer);
  }, [added]);

  // Sold out, or a set meal short of a dish (DAN-261): shown and not added, alike.
  const off = offSale(item);
  const soldOut = off ? <span className="block rounded-small bg-ink px-3 py-1 type-tag whitespace-nowrap text-paper">{t("soldOut")}</span> : null;
  // Off, and looking it, after the table closed under the phone; where nothing can be ordered at all there is none.
  const plus =
    off || (!canOrder && !held) ? null : simple && qty > 0 && !held ? (
      <span className="pointer-events-auto relative z-10 inline-flex items-center gap-1" data-testid={`stepper-${item.number}`}>
        <QtyButton label={labelled(t("remove"), label, locale)} className="size-10" onClick={takeOne} data-testid={`less-${item.number}`}>
          <MinusIcon className="size-4" />
        </QtyButton>
        <span className="min-w-6 text-center font-display text-base tabular-nums">
          {/* The words for a screen reader are beside it, with what is in the order. */}
          <span aria-hidden data-testid={`qty-${item.number}`}>
            <Roll>{String(qty)}</Roll>
          </span>
        </span>
        <QtyButton label={labelled(t("add"), label, locale)} tone="accent" className="size-10" disabled={full === "line"} busy={adding} working={t("sending")} onClick={full === "order" ? (event) => onChoose(event.currentTarget) : addOne} data-testid={`more-${item.number}`}>
          {added ? <TickIcon className="size-4" /> : <PlusIcon className="size-4" />}
        </QtyButton>
      </span>
    ) : (
      <QtyButton
        label={labelled(t(asks ? "choose" : "add"), label, locale)}
        tone="accent"
        disabled={held || full === "line"}
        busy={adding}
        working={t("sending")}
        className={added ? "add-confirm" : ""}
        // With the order's 30 lines used, the dish opens and says why it cannot be added.
        onClick={asks || full === "order" ? (event) => onChoose(event.currentTarget) : addOne}
        data-testid={asks ? `choose-${item.number}` : `add-${item.number}`}
        data-added={added || undefined}
      >
        {added ? <TickIcon className="size-5" /> : <PlusIcon className="size-5" />}
      </QtyButton>
    );

  const mark = listsAllergens(item, items, dishAddons) ? (
    <span className="flex items-center gap-1 text-[0.8125rem] leading-4 text-ink-soft" data-testid={`allergens-${item.number}`}>
      <Info className="size-3.5 shrink-0" strokeWidth={2} aria-hidden />
      {t("allergens")}
    </span>
  ) : null;

  // What it carries from the shop's own groups (DAN-69): an age limit, say. Said here, and confirmed at checkout.
  const carries = ownLabels(carriedBy(item, items), constraintGroups, locale).map((group) => (
    <p key={group.id} className="mt-1 text-[0.8125rem] leading-snug font-medium text-accent-ink" data-testid={`constraints-${item.number}`}>
      {labelled(group.name, group.names.join(" · "), locale)}
    </p>
  ));

  const inOrder =
    qty > 0 && (!simple || off) ? (
      <span className={`arrive inline-flex items-center gap-1 rounded-small px-3 py-1 type-tag ${layout === "card" ? "bg-card text-ink max-[22.5rem]:px-2 max-[22.5rem]:text-[0.8125rem]" : "bg-accent-tint text-accent-tint-ink"}`}>
        <Figure value={`${qty} ${t("inOrder")}`} live testId={`in-order-${item.number}`} />
      </span>
    ) : qty > 0 ? (
      <span className="sr-only" data-testid={`in-order-${item.number}`}>
        {qty} {t("inOrder")}
      </span>
    ) : null;

  const most =
    full === "line" && canOrder && !off ? (
      <p className="type-hint text-ink-soft" data-testid={`limit-${item.number}`}>
        {t("lineFull")}
      </p>
    ) : null;

  // − qty + is on the card in place of the +.
  const stepping = simple && qty > 0 && !off && canOrder;

  if (layout === "row") {
    return (
      <li className="rise border-t border-rule-faint first:border-t-0 sm:[&:nth-child(2)]:border-t-0" style={{ "--i": index } as React.CSSProperties} data-testid={`dish-${item.number}`}>
        <article className="relative flex h-full gap-3 py-4">
          <button type="button" className="absolute -inset-x-3 inset-y-1 z-0 cursor-pointer rounded-row transition-colors duration-150 hover:bg-tint-1 hover:delay-80 active:bg-tint-3 active:delay-0 active:duration-75" aria-label={label} aria-haspopup="dialog" onClick={(event) => onChoose(event.currentTarget)} />
          <span className={`pointer-events-none relative w-7 shrink-0 font-display text-[1.0625rem] leading-snug tabular-nums ${off ? "text-ink-soft" : "text-accent-ink"}`}>{item.number}</span>
          <div className="pointer-events-none relative min-w-0 flex-1">
            <p className={`font-display text-[1.0625rem] leading-snug ${off ? "text-ink-soft" : ""}`} lang={shown.lang}>
              {name}
            </p>
            {shown.secondary ? <p className={`${secondaryZh(shown)} text-ink-soft`}>{shown.secondary}</p> : null}
            {item.descriptionEn ? <p className="clamp-2 mt-1 type-hint text-ink-soft">{item.descriptionEn}</p> : null}
            {mark ? <p className="mt-1.5">{mark}</p> : null}
            {carries}
            {inOrder ? <p className="mt-2">{inOrder}</p> : null}
          </div>
          <div className="relative z-10 flex shrink-0 flex-col items-end justify-between gap-3">
            <span className={`font-display text-[1.0625rem] leading-snug whitespace-nowrap ${off ? "text-ink-soft" : ""}`} data-testid={`price-${item.number}`}>
              {price}
            </span>
            {off ? soldOut : plus}
          </div>
        </article>
        {/* Under the whole row, from the name's edge: beside the control there is no room for a sentence. */}
        {most ? <div className="-mt-2 pb-4 pl-10">{most}</div> : null}
      </li>
    );
  }

  return (
    <li className="rise" style={{ "--i": index } as React.CSSProperties} data-testid={`dish-${item.number}`}>
      <article className="lift relative flex h-full flex-col card p-2">
        <button type="button" className="absolute inset-0 z-0 cursor-pointer rounded-panel transition-colors duration-150 active:bg-tint-3 active:duration-75" aria-label={label} aria-haspopup="dialog" onClick={(event) => onChoose(event.currentTarget)} />
        <div className="pointer-events-none relative aspect-square overflow-hidden rounded-tile bg-accent-tint sm:aspect-[5/4]">
          {photo ? (
            // eslint-disable-next-line @next/next/no-img-element -- sized by the cloud already
            <img src={photo} alt="" loading="lazy" decoding="async" className={`size-full object-cover ${off ? "opacity-60 grayscale" : ""}`} onError={() => setFailed(true)} data-testid={`photo-${item.number}`} />
          ) : (
            <span className={`grid size-full place-items-center font-display text-5xl tracking-tight tabular-nums ${off ? "text-ink-soft" : "text-accent-tint-ink"}`}>{item.number}</span>
          )}
          {/* On a photo the number has a ground of its own; with no photo it is the picture. */}
          {photo ? <span className="absolute top-2 left-2 grid h-7 min-w-7 place-items-center rounded-small bg-card px-2 font-display text-sm tabular-nums text-accent-ink">{item.number}</span> : null}
          {/* Sold out, and how many are in the order, are said on the picture: in the row below they would squeeze the price.
              The count is at its foot, so on a phone it never meets the number. */}
          {soldOut ? <span className="absolute top-2 right-2">{soldOut}</span> : null}
          {inOrder ? <span className="absolute bottom-2 left-2 max-[22.5rem]:bottom-1.5 max-[22.5rem]:left-1.5">{inOrder}</span> : null}
        </div>
        <div className="pointer-events-none relative flex flex-1 flex-col px-2 pt-3">
          <p className={`font-display text-base leading-tight ${off ? "text-ink-soft" : ""}`} lang={shown.lang}>
            {name}
          </p>
          {shown.secondary ? <p className={`mt-0.5 ${secondaryZh(shown)} text-sm text-ink-soft`}>{shown.secondary}</p> : null}
          {carries}
          {/* The mark has a line of its own, so it never meets the control. The price and the + share the last line. − qty +
              is wider than the +: where the two do not fit on one line, on a phone, it goes under the price and covers
              nothing (DAN-188). While it shows, a tap on the foot's own space is not a tap on the card: the + has just
              moved, and a second tap where it was would otherwise open the item's sheet. */}
          <div className={`mt-auto pt-2 ${stepping ? "pointer-events-auto" : ""}`}>
            {mark ? <p className="mb-1">{mark}</p> : null}
            {most ? <div className="mb-1">{most}</div> : null}
            <div className={`flex items-end justify-between gap-x-2 gap-y-1.5 ${stepping ? "flex-wrap" : ""}`}>
              <span className={`min-w-0 pb-2 font-display text-[1.0625rem] leading-tight ${off ? "text-ink-soft" : ""}`} data-testid={`price-${item.number}`}>
                {price}
              </span>
              {/* 8px from the card's own edges, so its round corner sits inside the card's. */}
              <span className="pointer-events-auto relative z-10 -mr-2 ml-auto">{plus}</span>
            </div>
          </div>
        </div>
      </article>
    </li>
  );
}

/**
 * Dishes this phone already sent from the table during this sitting, so the
 * next round is one tap. Not shown for collection, and not a loyalty list:
 * it is this sitting only, and it goes when the table closes.
 */
function OrderAgain({ menu, canOrder, onChoose }: { menu: Menu; canOrder: boolean; onChoose: (item: MenuItem, from: HTMLElement) => void }) {
  const { t } = useI18n();
  const seat = useSeat();
  const dishes = useSitting(seat?.token ?? null);
  const cards = dishes.flatMap((dish) => {
    const item = dishOf(menu.items, dish);
    return item && !offSale(item) && !item.notServed ? [{ dish, item }] : [];
  });
  if (!seat || cards.length === 0) return null;
  return (
    <section className="mb-4" aria-label={t("orderAgainRow")} data-testid="order-again">
      <h3 className="type-section">{t("orderAgainRow")}</h3>
      {/* Room round the cards for their shadows, which the scrolling row would cut. */}
      <ul className="no-scrollbar -mx-4 mt-3 flex gap-3 overflow-x-auto px-4 pb-6">
        {cards.map(({ dish, item }) => (
          <AgainCard key={`${item.id}:${dish.options.join(".")}:${dish.addons.join(".")}`} item={item} dish={dish} menu={menu} canOrder={canOrder} onChoose={(from) => onChoose(item, from)} />
        ))}
      </ul>
    </section>
  );
}

function AgainCard({
  item,
  dish,
  menu,
  canOrder,
  onChoose,
}: {
  item: MenuItem;
  dish: { number: number; options: string[]; addons: string[] };
  menu: Menu;
  canOrder: boolean;
  onChoose: (from: HTMLElement) => void;
}) {
  const { t, locale } = useI18n();
  const ordering = useOrderBasket();
  const shown = useMenuNames()(item.nameEn, item.nameZh, refs.item(item.id));
  const [failed, setFailed] = useState(false);
  const photo = failed ? null : photoUrl(item.photo, "thumb");
  const groups = item.options ?? [];
  const asks = groups.length > 0 || extrasFor(item, menu.addons).some((addon) => !addon.required);
  const plainAgain = dish.options.length === 0 && dish.addons.length === 0;
  const price = menuPrice(item, t);
  const addAgain = (event: React.MouseEvent<HTMLElement>) => {
    if (!canOrder) return;
    // A dish the order takes no more of opens, and says why (DAN-211, text 29).
    if ((asks && plainAgain) || ordering.room({ ...refOf(item), options: dish.options, addons: dish.addons }).full) onChoose(event.currentTarget);
    else ordering.add({ ...refOf(item), options: dish.options, addons: dish.addons }, 1);
  };
  return (
    <li className="w-40 shrink-0" data-testid={`again-${item.number}`}>
      <article className="flex h-full flex-col card p-2">
        <div className="relative aspect-[5/4] overflow-hidden rounded-tile bg-accent-tint">
          {photo ? (
            // eslint-disable-next-line @next/next/no-img-element -- sized by the cloud already
            <img src={photo} alt="" className="size-full object-cover" onError={() => setFailed(true)} />
          ) : (
            <span className="grid size-full place-items-center font-display text-3xl tabular-nums text-accent-tint-ink">{item.number}</span>
          )}
        </div>
        <div className="flex flex-1 flex-col px-2 pt-2.5">
          <p className="font-display text-[0.9375rem] leading-tight" lang={shown.lang}>
            {shown.primary}
          </p>
          {shown.secondary ? <p className={`mt-0.5 text-[0.8125rem] text-ink-soft ${secondaryZh(shown)}`}>{shown.secondary}</p> : null}
          {listsAllergens(item, menu.items, menu.addons) ? (
            <p className="mt-1 flex items-center gap-1 text-[0.8125rem] leading-4 text-ink-soft" data-testid={`again-allergens-${item.number}`}>
              <Info className="size-3.5 shrink-0" strokeWidth={2} aria-hidden />
              {t("allergens")}
            </p>
          ) : null}
          <div className="mt-auto flex items-end justify-between gap-2 pt-2">
            <span className="min-w-0 pb-2 font-display text-base leading-tight">{price}</span>
            {canOrder ? (
              <button type="button" aria-label={labelled(t("add"), `${item.number} ${shown.primary}`, locale)} className="press -mr-2 grid size-control shrink-0 cursor-pointer place-items-center rounded-full bg-accent text-on-accent hover:bg-accent-deep" onClick={addAgain}>
                <PlusIcon className="size-5" />
              </button>
            ) : null}
          </div>
        </div>
      </article>
    </li>
  );
}
