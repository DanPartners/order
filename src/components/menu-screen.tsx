"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isDemo, photoUrl } from "@/lib/api";
import { add, count, countOf, extrasFor, lines, MAX_QTY, plain, total, type BasketLine } from "@/lib/basket";
import { carried, ownLabels } from "@/lib/constraints";
import { flyToBasket, LANDED } from "@/lib/fly";
import { formatPence, primaryName, secondaryName } from "@/lib/format";
import { ALLERGEN_KEY, useI18n } from "@/lib/i18n";
import { useLocal, writeLocal } from "@/lib/storage";
import { offerFor, orderingOf } from "@/lib/ordering";
import { useConstraintGroups } from "@/lib/use-shop";
import { useSitePath } from "@/lib/use-site-path";
import { useMedia, prefersStill } from "@/lib/use-media";
import { useTable } from "@/lib/table";
import type { Addon, Category, Menu, MenuItem, Shop } from "@/lib/types";
import { Roll } from "@/stageshow/kit/motion/Roll";
import { DishChooser } from "./dish-chooser";
import { FORWARD } from "./page-transition";
import { Figure } from "./rolling";
import { ShopFrame } from "./shop-frame";
import { ArrowIcon, IconButton, MinusIcon, PlusIcon } from "./ui";
import { YourOrder } from "./your-order";

/** The order beside the menu, on a screen wide enough for both. */
const WIDE = "(min-width: 64rem)";
/** How far down the screen a section's top must be to count as the one in view: under the shop's bar and the tabs. */
const UNDER_BARS = 150;

export function MenuScreen() {
  return <ShopFrame home>{(shop, menu) => <MenuList shop={shop} menu={menu} />}</ShopFrame>;
}

function MenuList({ shop, menu }: { shop: Shop; menu: Menu }) {
  const { t } = useI18n();
  const path = useSitePath();
  const { basket } = useLocal();
  const table = useTable();
  const wide = useMedia(WIDE);
  // Browsing stays open; adding items only when this visit can order
  // (a table link the shop does not take must first switch to collection).
  const offer = offerFor(orderingOf(shop), table);
  const canOrder = offer.open && offer.reason !== "table_off";
  const categories = useMemo(() => [...menu.categories].sort((a, b) => a.sort - b.sort).filter((category) => menu.items.some((item) => item.categoryId === category.id)), [menu.categories, menu.items]);
  const inBasket = lines(basket, menu.items, menu.addons);
  // Where the shop has add-ons the bill is the shop's to work out, at the checkout: no figure here that could be wrong.
  const sum = menu.addons.length === 0 ? total(inBasket) : null;
  const [choosing, setChoosing] = useState<MenuItem | null>(null);

  // A shop that has just joined has no menu yet.
  if (menu.items.length === 0) {
    return (
      <>
        <Hero shop={shop} open={offer.open} ways={offer.ways} />
        <div className="mt-6 rounded-card bg-card px-6 py-12 text-center shadow-card" data-testid="menu-empty">
          <h2 className="type-page">{t("menuEmptyTitle")}</h2>
          <p className="mt-2 type-lede text-ink-soft">{t("menuEmptyLede")}</p>
        </div>
      </>
    );
  }

  return (
    <div className="pb-28 lg:pb-0">
      <Hero shop={shop} open={offer.open} ways={offer.ways} />
      <div className="mt-4">
        <YourOrder ownTill={shop.boardPreset === "own_till"} />
      </div>
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start lg:gap-8">
        <div className="min-w-0">
          <h2 className="sr-only">{t("menu")}</h2>
          <CategoryTabs categories={categories} />
          <div className="space-y-10">
            {categories.map((category) => (
              <MenuSection
                key={category.id}
                category={category}
                menu={menu}
                items={menu.items.filter((item) => item.categoryId === category.id).sort((a, b) => a.number - b.number)}
                canOrder={canOrder}
                onChoose={setChoosing}
              />
            ))}
          </div>
        </div>
        {wide ? <OrderPanel lines={inBasket} sum={sum} canOrder={canOrder} href={path("/checkout")} /> : null}
      </div>

      {wide ? null : <BasketBar open={inBasket.length > 0 && canOrder} href={path("/checkout")} dishes={count(inBasket)} sum={sum} />}

      {choosing ? (
        <DishChooser
          item={choosing}
          menu={menu}
          dishAddons={extrasFor(choosing, menu.addons)}
          canAdd={canOrder && !choosing.soldOut}
          onClose={() => setChoosing(null)}
          onAdd={(choice) => writeLocal({ basket: add(basket, { number: choosing.number, options: choice.options, addons: choice.addons }, choice.qty) })}
        />
      ) : null}
    </div>
  );
}

/**
 * The shop at the top of its menu (DAN-100): its name large on its own
 * colour, whether it is open, and what to expect. Soft shapes drift behind
 * it; the demo shop has its own photograph.
 */
function Hero({ shop, open, ways }: { shop: Shop; open: boolean; ways: string[] }) {
  const { t, locale } = useI18n();
  const photo = isDemo() ? photoUrl("demo/hero", "large") : null;
  const [photoFailed, setPhotoFailed] = useState(false);
  const lede = ways.includes("eat_in") ? t("heroTable") : ways.includes("delivery") ? t("heroDelivery") : t("heroCollect");
  const where = [shop.address, shop.city].filter(Boolean).join(", ");
  return (
    <section className="relative isolate overflow-hidden rounded-sheet bg-accent text-on-accent shadow-glow" aria-labelledby="shop-title" data-testid="shop-hero">
      {photo && !photoFailed ? (
        <>
          {/* The demo's own picture, served by this site. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo} alt="" className="absolute inset-0 -z-20 size-full object-cover" onError={() => setPhotoFailed(true)} />
          <span aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-r from-black/75 via-black/45 to-black/5" />
        </>
      ) : (
        <HeroShapes />
      )}
      <div className="relative px-5 pt-6 pb-6 sm:px-8 sm:pt-10 sm:pb-9">
        <p className="arrive inline-flex items-center gap-2 rounded-full bg-black/20 px-3 py-1 text-sm font-medium backdrop-blur-md">
          <span className={open ? "live-dot text-[#86efac]" : "inline-block size-2 rounded-full bg-white/60"} aria-hidden />
          {open ? t("openNow") : t("closedForNow")}
        </p>
        <h1 id="shop-title" className="arrive mt-4 max-w-[14ch] font-display text-[2.6rem] leading-[0.95] font-extrabold tracking-[-0.03em] sm:text-6xl" style={{ animationDelay: "60ms" }}>
          {primaryName(shop.name, shop.nameZh, locale)}
        </h1>
        {secondaryName(shop.name, shop.nameZh, locale) ? (
          <p className="arrive mt-1.5 font-zh text-xl opacity-90" style={{ animationDelay: "100ms" }}>
            {secondaryName(shop.name, shop.nameZh, locale)}
          </p>
        ) : null}
        <p className="arrive mt-3 max-w-md text-[0.98rem] leading-relaxed opacity-95" style={{ animationDelay: "140ms" }}>
          {lede}
        </p>
        {where || shop.phone ? (
          <p className="arrive mt-4 flex flex-wrap items-center gap-2 text-sm" style={{ animationDelay: "180ms" }}>
            {where ? <span className="rounded-full bg-black/15 px-3 py-1 backdrop-blur-md">{where}</span> : null}
            {shop.phone ? (
              <a className="press rounded-full bg-white/15 px-3 py-1 font-medium underline-offset-4 backdrop-blur-md hover:underline" href={`tel:${shop.phone.replace(/\s/g, "")}`}>
                {shop.phone}
              </a>
            ) : null}
          </p>
        ) : null}
      </div>
    </section>
  );
}

/** Rounds of the shop's own colour, lighter and darker, drifting slowly. Decoration only. */
function HeroShapes() {
  return (
    <span aria-hidden className="absolute inset-0 -z-10">
      <span className="absolute inset-0 bg-gradient-to-br from-white/10 via-transparent to-black/25" />
      <span className="drift absolute -top-16 -right-12 size-64 rounded-full bg-white/12" style={{ "--dx": "-14px", "--dy": "18px" } as React.CSSProperties} />
      <span className="drift absolute top-10 right-24 size-20 rounded-full bg-white/18" style={{ "--dx": "12px", "--dy": "-10px", animationDelay: "-3s" } as React.CSSProperties} />
      <span className="drift absolute -bottom-24 right-6 size-72 rounded-full bg-black/15" style={{ "--dx": "16px", "--dy": "-12px", animationDelay: "-5s" } as React.CSSProperties} />
      <span className="drift absolute bottom-8 right-40 size-9 rounded-full bg-white/25" style={{ "--dx": "-8px", "--dy": "-16px", animationDelay: "-1.5s" } as React.CSSProperties} />
      <span className="absolute -top-24 -left-24 size-72 rounded-full border-[28px] border-white/8" />
    </span>
  );
}

/**
 * The categories, as tabs that stay at the top while the menu scrolls under
 * them. The tab of the section in view is lit, by a pill that slides to it;
 * a tab tapped brings its section into view.
 */
function CategoryTabs({ categories }: { categories: Category[] }) {
  const { t, locale } = useI18n();
  const [active, setActive] = useState(categories[0]?.id ?? null);
  const quietUntil = useRef(0);
  const row = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ x: number; width: number } | null>(null);

  // Which section is in view: the last whose top has passed under the bars, or the last of all at the foot of the page.
  useEffect(() => {
    let frame = 0;
    const look = () => {
      frame = 0;
      if (Date.now() < quietUntil.current) return;
      let current = categories[0]?.id ?? null;
      for (const category of categories) {
        const section = document.getElementById(`category-${category.id}`);
        if (section && section.getBoundingClientRect().top <= UNDER_BARS) current = category.id;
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

  // The pill sits under the lit tab, and the row scrolls to keep that tab in sight.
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
  }, [active, locale]);

  if (categories.length < 2) return <div className="h-4" aria-hidden />;
  return (
    <nav className="sticky top-16 z-20 -mx-4 mb-4 bg-paper/85 px-4 py-2.5 backdrop-blur-xl lg:mx-0 lg:px-0" aria-label={t("menu")}>
      <div ref={row} className="no-scrollbar relative flex gap-1.5 overflow-x-auto">
        {pill ? <span aria-hidden className="tab-pill absolute top-0 left-0 h-full rounded-full bg-ink shadow-card" style={{ width: pill.width, transform: `translateX(${pill.x}px)` }} /> : null}
        {categories.map((category) => (
          <button
            key={category.id}
            type="button"
            data-tab={category.id}
            aria-pressed={category.id === active}
            onClick={() => {
              setActive(category.id);
              quietUntil.current = Date.now() + 900;
              document.getElementById(`category-${category.id}`)?.scrollIntoView({ behavior: prefersStill() ? "auto" : "smooth", block: "start" });
            }}
            className={`press relative z-10 min-h-control shrink-0 cursor-pointer rounded-full px-4 whitespace-nowrap transition-colors duration-300 ${category.id === active ? "text-paper" : "text-ink-soft hover:text-ink"}`}
          >
            <span className="font-display">{primaryName(category.nameEn, category.nameZh, locale)}</span>
            {secondaryName(category.nameEn, category.nameZh, locale) ? <span className="ml-1.5 font-zh text-sm opacity-80">{secondaryName(category.nameEn, category.nameZh, locale)}</span> : null}
          </button>
        ))}
      </div>
    </nav>
  );
}

/**
 * One category: its name, then its items. Where any item in it has a photo
 * the items are cards with pictures; where none has, they are rows that say
 * more, so a shop with no photos reads as well as one with them.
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
  onChoose: (item: MenuItem) => void;
}) {
  const { t, locale } = useI18n();
  const { basket } = useLocal();
  const pictured = items.some((item) => photoUrl(item.photo, "thumb"));
  return (
    <section id={`category-${category.id}`} data-category={category.id} className="menu-section" aria-labelledby={`category-title-${category.id}`}>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h3 id={`category-title-${category.id}`} className="type-section">
          {primaryName(category.nameEn, category.nameZh, locale)}
          {secondaryName(category.nameEn, category.nameZh, locale) ? <span className="ml-2 font-zh text-base font-normal text-ink-soft">{secondaryName(category.nameEn, category.nameZh, locale)}</span> : null}
        </h3>
        <span className="shrink-0 type-hint text-ink-soft">{t("categoryCount").replace("{n}", String(items.length))}</span>
      </div>
      <ul className={pictured ? "grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4" : "grid gap-3 sm:grid-cols-2"}>
        {items.map((item, index) => (
          <Dish
            key={item.id}
            index={index}
            item={item}
            menu={menu}
            layout={pictured ? "card" : "row"}
            qty={countOf(basket, item.number)}
            canOrder={canOrder}
            dishAddons={extrasFor(item, menu.addons)}
            onChoose={() => onChoose(item)}
          />
        ))}
      </ul>
    </section>
  );
}

function Dish({
  index,
  item,
  menu,
  layout,
  qty,
  canOrder,
  dishAddons,
  onChoose,
}: {
  index: number;
  item: MenuItem;
  menu: Menu;
  layout: "card" | "row";
  qty: number;
  canOrder: boolean;
  dishAddons: Addon[];
  onChoose: () => void;
}) {
  const { t, locale } = useI18n();
  const constraintGroups = useConstraintGroups();
  const { basket } = useLocal();
  const [failed, setFailed] = useState(false);
  const groups = item.options ?? [];
  // An item with options, or an extra of its own or its category's the customer may tick: it is chosen before it is added.
  const asks = groups.length > 0 || dishAddons.some((addon) => !addon.required);
  const parts = item.includes
    .map((include) => menu.items.find((entry) => entry.number === include.number))
    .filter((part): part is MenuItem => Boolean(part));
  const name = primaryName(item.nameEn, item.nameZh, locale);
  const label = `${item.number} ${name}`;
  const photo = failed ? null : photoUrl(item.photo, "thumb");
  // An option that costs more makes the price a starting price.
  const from = groups.some((group) => group.kind === "one" && group.choices.some((choice) => choice.pricePence > 0));
  const price = from ? t("priceFrom").replace("{price}", formatPence(item.pricePence)) : formatPence(item.pricePence);
  const step = (by: number, target: Element | null) => {
    writeLocal({ basket: add(basket, plain(item.number), by) });
    if (by > 0) flyToBasket(target);
  };

  const control = item.soldOut ? (
    <span className="rounded-full bg-paper-deep px-3 py-1.5 type-tag text-ink-soft">{t("soldOut")}</span>
  ) : !canOrder ? null : asks ? (
    <span className="flex flex-col items-end gap-1">
      <button
        type="button"
        aria-label={`${t("choose")}: ${label}`}
        className="press grid size-control cursor-pointer place-items-center rounded-full bg-accent text-on-accent shadow-glow hover:bg-accent-deep"
        onClick={onChoose}
        data-testid={`choose-${item.number}`}
      >
        <PlusIcon className="size-5" />
      </button>
    </span>
  ) : qty > 0 ? (
    <span className="arrive flex items-center gap-1 rounded-full bg-card p-0.5 shadow-card">
      <IconButton label={`${t("remove")}: ${label}`} className="size-9 border-0 bg-paper-deep/60" onClick={() => step(-1, null)}>
        <MinusIcon />
      </IconButton>
      <span className="w-6 text-center font-display">
        <Figure value={String(qty)} live />
      </span>
      <IconButton label={`${t("add")}: ${label}`} disabled={qty >= MAX_QTY} className="size-9 border-0 bg-accent text-on-accent" onClick={(event) => step(1, event.currentTarget)}>
        <PlusIcon />
      </IconButton>
    </span>
  ) : (
    <button
      type="button"
      aria-label={`${t("add")}: ${label}`}
      className="press grid size-control cursor-pointer place-items-center rounded-full bg-accent text-on-accent shadow-glow hover:bg-accent-deep"
      onClick={(event) => step(1, event.currentTarget)}
    >
      <PlusIcon className="size-5" />
    </button>
  );

  const details = (
    <>
      {groups.length > 0 ? (
        <p className="mt-1 type-hint text-ink-soft" data-testid={`options-${item.number}`}>
          {t("optionsHint")}: {groups.map((group) => primaryName(group.nameEn, group.nameZh, locale)).join(" · ")}
        </p>
      ) : null}
      {parts.length ? (
        <p className="mt-1 type-hint text-ink-soft">
          {t("setIncludes")}: {parts.map((part) => primaryName(part.nameEn, part.nameZh, locale)).join(", ")}
        </p>
      ) : null}
      <p className="mt-1.5 text-[0.7rem] leading-snug tracking-wide text-ink-soft uppercase" data-testid={`allergens-${item.number}`}>
        {item.allergens.length ? `${t("allergens")}: ${item.allergens.map((a) => t(ALLERGEN_KEY[a])).join(" · ")}` : t("noAllergens")}
      </p>
      {/* What it carries from the shop's own groups (DAN-69): an age limit, say. Said here, and confirmed at checkout. */}
      {ownLabels(carried(item), constraintGroups, locale).map((group) => (
        <p key={group.id} className="mt-1 text-[0.7rem] tracking-wide text-accent-ink uppercase" data-testid={`constraints-${item.number}`}>
          {group.name}: {group.names.join(" · ")}
        </p>
      ))}
    </>
  );

  const inOrder =
    asks && qty > 0 ? (
      <span className="arrive inline-flex items-center gap-1 rounded-full bg-accent-tint px-2 py-0.5 text-xs font-semibold text-accent-ink">
        <Figure value={`${qty} ${t("inOrder")}`} live testId={`in-order-${item.number}`} />
      </span>
    ) : null;

  if (layout === "row") {
    return (
      <li className="rise" style={{ "--i": index } as React.CSSProperties} data-testid={`dish-${item.number}`}>
        <article className={`lift relative flex h-full gap-3 rounded-card bg-card p-4 shadow-card ${item.soldOut ? "opacity-60" : ""}`}>
          <button type="button" className="absolute inset-0 z-0 cursor-pointer rounded-card" aria-label={label} aria-haspopup="dialog" onClick={onChoose} />
          <span className="pointer-events-none relative w-8 shrink-0 font-display text-lg text-accent-ink tabular-nums">{item.number}</span>
          <div className="pointer-events-none relative min-w-0 flex-1">
            <p className={`type-sub leading-snug ${item.soldOut ? "line-through" : ""}`}>{name}</p>
            {secondaryName(item.nameEn, item.nameZh, locale) ? <p className="font-zh text-ink-soft">{secondaryName(item.nameEn, item.nameZh, locale)}</p> : null}
            {item.descriptionEn ? <p className="clamp-2 mt-1 type-hint text-ink-soft">{item.descriptionEn}</p> : null}
            {details}
            {inOrder ? <p className="mt-2">{inOrder}</p> : null}
          </div>
          {/* As wide as the plus and minus whether or not they are showing, so adding an item never re-wraps its name. */}
          <div className="relative z-10 flex min-w-[7.5rem] shrink-0 flex-col items-end justify-between gap-3">
            <span className="font-display text-lg whitespace-nowrap">{price}</span>
            {control}
          </div>
        </article>
      </li>
    );
  }

  return (
    <li className="rise" style={{ "--i": index } as React.CSSProperties} data-testid={`dish-${item.number}`}>
      <article className={`lift relative flex h-full flex-col overflow-hidden rounded-card bg-card shadow-card ${item.soldOut ? "opacity-70" : ""}`}>
        <button type="button" className="absolute inset-0 z-0 cursor-pointer rounded-card" aria-label={label} aria-haspopup="dialog" onClick={onChoose} />
        <div className="pointer-events-none relative aspect-[4/3] overflow-hidden bg-accent-tint">
          {photo ? (
            // eslint-disable-next-line @next/next/no-img-element -- sized by the cloud already, or the demo's own
            <img src={photo} alt="" loading="lazy" decoding="async" className={`lift-photo size-full object-cover ${item.soldOut ? "grayscale" : ""}`} onError={() => setFailed(true)} data-testid={`photo-${item.number}`} />
          ) : (
            <span className="grid size-full place-items-center font-display text-5xl font-extrabold text-accent/35">{item.number}</span>
          )}
          <span className="absolute top-2 left-2 rounded-full bg-card/90 px-2 py-0.5 font-display text-xs text-accent-ink shadow-card backdrop-blur">{item.number}</span>
          {inOrder ? <span className="absolute top-2 right-2">{inOrder}</span> : null}
        </div>
        <div className="pointer-events-none relative flex flex-1 flex-col p-3">
          <p className={`font-display text-[1.02rem] leading-tight ${item.soldOut ? "line-through" : ""}`}>{name}</p>
          {secondaryName(item.nameEn, item.nameZh, locale) ? <p className="mt-0.5 font-zh text-sm text-ink-soft">{secondaryName(item.nameEn, item.nameZh, locale)}</p> : null}
          {details}
          <div className="mt-auto flex items-end justify-between gap-2 pt-3">
            <span className="font-display text-[1.05rem] whitespace-nowrap">{price}</span>
            <span className="pointer-events-auto relative z-10">{control}</span>
          </div>
        </div>
      </article>
    </li>
  );
}

/**
 * The way to the checkout on a phone, floating at the bottom once there is
 * something to order. It springs up when the first thing is added and drops
 * when the last is taken out; its count and total roll, and it bumps when
 * something lands in it. Going, it keeps what it last said.
 */
function BasketBar({ open, href, dishes, sum }: { open: boolean; href: string; dishes: number; sum: number | null }) {
  const { t } = useI18n();
  const [seen, setSeen] = useState({ open, opens: 0, dishes, sum });
  if (seen.open !== open || (open && (seen.dishes !== dishes || seen.sum !== sum))) {
    setSeen({ open, opens: seen.opens + (open && !seen.open ? 1 : 0), dishes: open ? dishes : seen.dishes, sum: open ? sum : seen.sum });
  }
  const bar = useLanded();
  const shown = open ? { dishes, sum } : seen;
  const label = `${t("basketView")} · ${shown.dishes} ${t(shown.dishes === 1 ? "item" : "items")}`;
  return (
    <div className="basket-bar fixed inset-x-0 bottom-0 z-30 px-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]" data-open={open || undefined} data-bottom-bar={open || undefined} inert={!open}>
      <div className="mx-auto max-w-list">
        <Link
          ref={bar}
          href={href}
          prefetch={false}
          transitionTypes={FORWARD}
          data-basket-target
          data-testid={open ? "basket-bar" : undefined}
          aria-label={shown.sum === null ? label : `${label}, ${formatPence(shown.sum)}`}
          className="press flex min-h-[3.75rem] items-center justify-between gap-3 rounded-full bg-accent py-2 pr-5 pl-2 text-on-accent shadow-float hover:bg-accent-deep"
        >
          <span className="flex items-center gap-3">
            <span key={`count-${shown.dishes}`} className="pop grid size-11 place-items-center rounded-full bg-on-accent font-display text-lg text-accent tabular-nums">
              {shown.dishes}
            </span>
            {/* Keyed by each time it comes up: it arrives saying what it says, and rolls only for changes made while it is there. */}
            <span key={`label-${seen.opens}`} className="font-display text-lg">
              <Roll>{t("basketView")}</Roll>
              <span className="sr-only">{` · ${shown.dishes} ${t(shown.dishes === 1 ? "item" : "items")}`}</span>
            </span>
          </span>
          <span className="flex items-center gap-2">
            {shown.sum !== null ? (
              <span key={`total-${seen.opens}`} className="font-display text-xl tabular-nums" data-testid="basket-total">
                <Roll>{formatPence(shown.sum)}</Roll>
              </span>
            ) : null}
            <ArrowIcon className="size-5" />
          </span>
        </Link>
      </div>
    </div>
  );
}

/** The basket bumps when something lands in it: a small spring, played on the element itself. */
function useLanded<T extends HTMLElement = HTMLAnchorElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const landed = () => {
      if (prefersStill()) return;
      element.animate(
        [{ transform: "scale(1)" }, { transform: "scale(1.04) translateY(-2px)", offset: 0.35 }, { transform: "scale(1)" }],
        { duration: 450, easing: "cubic-bezier(0.34, 1.56, 0.64, 1)" },
      );
    };
    element.addEventListener(LANDED, landed);
    return () => element.removeEventListener(LANDED, landed);
  });
  return ref;
}

/**
 * The order beside the menu on a wide screen: each line with its own plus
 * and minus, the total, and the way to the checkout. Empty, it says how to
 * fill it.
 */
function OrderPanel({ lines: rows, sum, canOrder, href }: { lines: BasketLine[]; sum: number | null; canOrder: boolean; href: string }) {
  const { t, locale } = useI18n();
  const { basket } = useLocal();
  const panel = useLanded<HTMLDivElement>();
  const items = count(rows);
  return (
    <aside className="sticky top-20 hidden lg:block" aria-label={t("yourOrder")}>
      <div ref={panel} data-basket-target className="rounded-sheet bg-card p-5 shadow-card">
        <h2 className="type-section">{t("yourOrder")}</h2>
        {rows.length === 0 ? (
          <div className="py-10 text-center">
            <span aria-hidden className="mx-auto grid size-14 place-items-center rounded-full bg-accent-tint text-accent-ink">
              <PlusIcon className="size-6" />
            </span>
            <p className="mt-3 type-sub">{t("orderPanelEmpty")}</p>
            <p className="mt-1 type-hint text-ink-soft">{t("orderPanelEmptyHint")}</p>
          </div>
        ) : (
          <>
            <ul className="mt-3 max-h-[min(50vh,28rem)] divide-y divide-rule overflow-y-auto pr-1">
              {rows.map((line) => (
                <li key={line.key} className="arrive flex items-start gap-3 py-3">
                  <span className="w-6 shrink-0 font-display text-accent-ink tabular-nums">{line.item.number}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block leading-snug">{primaryName(line.item.nameEn, line.item.nameZh, locale)}</span>
                    {line.choices.length > 0 ? <span className="block type-hint text-ink-soft">{line.choices.map((choice) => primaryName(choice.nameEn, choice.nameZh, locale)).join(" · ")}</span> : null}
                    <span className="mt-2 flex items-center gap-1.5">
                      <IconButton label={`${t("remove")}: ${line.item.number}`} className="size-8" onClick={() => writeLocal({ basket: add(basket, line.entry, -1) })}>
                        <MinusIcon className="size-3.5" />
                      </IconButton>
                      <span className="w-6 text-center font-display">
                        <Figure value={String(line.qty)} live />
                      </span>
                      <IconButton label={`${t("add")}: ${line.item.number}`} className="size-8" disabled={line.qty >= MAX_QTY} onClick={() => writeLocal({ basket: add(basket, line.entry) })}>
                        <PlusIcon className="size-3.5" />
                      </IconButton>
                    </span>
                  </span>
                  {sum !== null ? (
                    <span className="font-display tabular-nums">
                      <Figure value={formatPence(line.unitPence * line.qty)} align="end" />
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
            {canOrder ? (
              <Link
                href={href}
                prefetch={false}
                transitionTypes={FORWARD}
                data-testid="basket-bar"
                className="press mt-4 flex min-h-14 items-center justify-between gap-3 rounded-full bg-accent pr-5 pl-6 text-on-accent shadow-glow hover:bg-accent-deep"
              >
                <span className="font-display text-lg">
                  {t("toCheckout")} · {items} {t(items === 1 ? "item" : "items")}
                </span>
                {sum !== null ? (
                  <span className="font-display text-lg tabular-nums" data-testid="basket-total">
                    <Roll>{formatPence(sum)}</Roll>
                  </span>
                ) : (
                  <ArrowIcon className="size-5" />
                )}
              </Link>
            ) : null}
          </>
        )}
      </div>
    </aside>
  );
}
