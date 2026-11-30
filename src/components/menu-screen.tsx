"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { photoUrl } from "@/lib/api";
import { add, count, countOf, lines, MAX_QTY, plain, total } from "@/lib/basket";
import { carried, ownLabels } from "@/lib/constraints";
import { formatPence, primaryName, secondaryName } from "@/lib/format";
import { ALLERGEN_KEY, useI18n } from "@/lib/i18n";
import { useLocal, writeLocal } from "@/lib/storage";
import { offerFor, orderingOf } from "@/lib/ordering";
import { useConstraintGroups } from "@/lib/use-shop";
import { useSitePath } from "@/lib/use-site-path";
import { useTable } from "@/lib/table";
import type { Addon, Menu, MenuItem, Shop } from "@/lib/types";
import { Roll } from "@/stageshow/kit/motion/Roll";
import { DishChooser } from "./dish-chooser";
import { Figure } from "./rolling";
import { ShopFrame } from "./shop-frame";

export function MenuScreen() {
  return <ShopFrame>{(shop, menu) => <MenuList shop={shop} menu={menu} />}</ShopFrame>;
}

function MenuList({ shop, menu }: { shop: Shop; menu: Menu }) {
  const { t, locale } = useI18n();
  const path = useSitePath();
  const { basket } = useLocal();
  const table = useTable();
  // Browsing stays open; adding dishes only when this visit can order
  // (a table link the shop does not take must first switch to collection).
  const offer = offerFor(orderingOf(shop), table);
  const canOrder = offer.open && offer.reason !== "table_off";
  const categories = useMemo(() => [...menu.categories].sort((a, b) => a.sort - b.sort), [menu.categories]);
  const [active, setActive] = useState<string | null>(null);
  const current = active ?? categories[0]?.id ?? null;
  const visible = menu.items.filter((item) => item.categoryId === current).sort((a, b) => a.number - b.number);
  const inBasket = lines(basket, menu.items, menu.addons);
  // The shop's add-ons for a dish. Where any can be ticked, every dish asks how it is taken.
  const dishAddons = useMemo(() => menu.addons.filter((addon) => addon.scope === "item"), [menu.addons]);

  // A shop that has just joined has no menu yet.
  if (menu.items.length === 0) {
    return (
      <div className="border-y border-rule py-12 text-center" data-testid="menu-empty">
        <h1 className="font-display text-2xl">{t("menuEmptyTitle")}</h1>
        <p className="mt-2 text-ink-soft">{t("menuEmptyLede")}</p>
      </div>
    );
  }

  return (
    <div className="pb-28">
      <h1 className="sr-only">{t("menu")}</h1>
      {/* The categories stay at the top while the list scrolls under them, like an app's tabs (DAN-66). */}
      <nav className="sticky top-0 z-10 -mx-4 mb-4 flex gap-2 overflow-x-auto border-b border-rule bg-paper/95 px-4 py-2 backdrop-blur" aria-label={t("menu")}>
        {categories.map((category) => (
          <button
            key={category.id}
            type="button"
            aria-pressed={category.id === current}
            onClick={(event) => {
              setActive(category.id);
              // The tab picked comes into view in its row; the list starts from its top.
              event.currentTarget.scrollIntoView({ inline: "center", block: "nearest" });
              const list = event.currentTarget.closest("nav")?.nextElementSibling;
              if (list && list.getBoundingClientRect().top < 0) list.scrollIntoView({ block: "start" });
            }}
            className={`press min-h-11 shrink-0 cursor-pointer border px-3 ${category.id === current ? "border-ink bg-ink text-paper" : "border-rule text-ink-soft hover:bg-paper-deep"}`}
          >
            <span className="font-display">{primaryName(category.nameEn, category.nameZh, locale)}</span>
            <span className="ml-2 font-zh text-sm">{secondaryName(category.nameEn, category.nameZh, locale)}</span>
          </button>
        ))}
      </nav>

      {/* Keyed by its category, so the list picked arrives; it is not swapped in one frame. */}
      <ul key={current} className="arrive divide-y divide-rule border-y border-rule">
        {visible.map((item) => (
          <Dish key={item.id} item={item} menu={menu} qty={countOf(basket, item.number)} canOrder={canOrder} dishAddons={dishAddons} />
        ))}
      </ul>

      <BasketBar
        open={inBasket.length > 0 && canOrder}
        href={path("/checkout")}
        dishes={count(inBasket)}
        // Where the shop has add-ons the bill is the shop's to work out, at the checkout: no figure here that could be wrong.
        sum={menu.addons.length === 0 ? total(inBasket) : null}
      />
    </div>
  );
}

/**
 * The way to the checkout, along the bottom once there is something to order.
 * It slides up when the first thing is added and down when the last is taken
 * out; its count and total roll as the order changes. Going, it keeps what it
 * last said, and it cannot be reached while it is away.
 */
function BasketBar({ open, href, dishes, sum }: { open: boolean; href: string; dishes: number; sum: number | null }) {
  const { t } = useI18n();
  const [seen, setSeen] = useState({ open, opens: 0, dishes, sum });
  if (seen.open !== open || (open && (seen.dishes !== dishes || seen.sum !== sum))) {
    setSeen({ open, opens: seen.opens + (open && !seen.open ? 1 : 0), dishes: open ? dishes : seen.dishes, sum: open ? sum : seen.sum });
  }
  const shown = open ? { dishes, sum } : seen;
  const label = `${t("basketView")} · ${shown.dishes} ${t(shown.dishes === 1 ? "item" : "items")}`;
  return (
    <div
      className="basket-bar fixed inset-x-0 bottom-0 z-20 border-t border-rule bg-paper/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
      data-open={open || undefined}
      data-bottom-bar={open || undefined}
      inert={!open}
    >
      <div className="mx-auto max-w-3xl px-4 py-3">
        <Link
          href={href}
          prefetch={false}
          data-testid={open ? "basket-bar" : undefined}
          aria-label={shown.sum === null ? label : `${label}, ${formatPence(shown.sum)}`}
          className="press flex min-h-14 items-center justify-between gap-3 bg-accent px-4 text-on-accent hover:bg-accent-deep"
        >
          {/* Keyed by each time it comes up: it arrives saying what it says, and rolls only for changes made while it is there. */}
          <span key={`count-${seen.opens}`} className="font-display text-lg">
            <Roll>{label}</Roll>
          </span>
          {shown.sum !== null ? (
            <span key={`total-${seen.opens}`} className="font-display text-xl tabular-nums" data-testid="basket-total">
              <Roll>{formatPence(shown.sum)}</Roll>
            </span>
          ) : null}
        </Link>
      </div>
    </div>
  );
}

function Dish({ item, menu, qty, canOrder, dishAddons }: { item: MenuItem; menu: Menu; qty: number; canOrder: boolean; dishAddons: Addon[] }) {
  const { t, locale } = useI18n();
  const constraintGroups = useConstraintGroups();
  const { basket } = useLocal();
  const [choosing, setChoosing] = useState(false);
  // Which control has just taken the other's place, so only that one arrives:
  // the count's buttons after "Add", or "Add" again after the last is taken out.
  const [arrived, setArrived] = useState<"count" | "add" | null>(null);
  const step = (by: number) => {
    if (qty === 0) setArrived("count");
    else if (qty + by === 0) setArrived("add");
    writeLocal({ basket: add(basket, plain(item.number), by) });
  };
  const groups = item.options ?? [];
  // A dish with options, or an add-on the customer may tick: it is chosen before it is added.
  const asks = groups.length > 0 || dishAddons.some((addon) => !addon.required);
  const parts = item.includes
    .map((include) => menu.items.find((entry) => entry.number === include.number))
    .filter((part): part is MenuItem => Boolean(part));
  const label = `${item.number} ${primaryName(item.nameEn, item.nameZh, locale)}`;
  return (
    <li className={`py-4 ${item.soldOut ? "opacity-60" : ""}`} data-testid={`dish-${item.number}`}>
      <div className="flex items-start gap-3">
        <span className="w-10 shrink-0 font-display text-xl text-accent-ink">{item.number}</span>
        <div className="min-w-0 flex-1">
          <p className="flex items-baseline gap-2">
            <span className={`text-lg leading-snug ${item.soldOut ? "line-through" : ""}`}>{primaryName(item.nameEn, item.nameZh, locale)}</span>
          </p>
          <p className="font-zh text-ink-soft">{secondaryName(item.nameEn, item.nameZh, locale)}</p>
          {item.descriptionEn ? <p className="mt-1 text-sm text-ink-soft">{item.descriptionEn}</p> : null}
          {parts.length ? (
            <p className="mt-1 text-sm text-ink-soft">
              {t("setIncludes")}: {parts.map((part) => primaryName(part.nameEn, part.nameZh, locale)).join(", ")}
            </p>
          ) : null}
          {groups.length > 0 ? (
            <p className="mt-1 text-sm text-ink-soft" data-testid={`options-${item.number}`}>
              {t("optionsHint")}: {groups.map((group) => primaryName(group.nameEn, group.nameZh, locale)).join(" · ")}
            </p>
          ) : null}
          <p className="mt-1 text-xs tracking-wide text-ink-soft uppercase" data-testid={`allergens-${item.number}`}>
            {item.allergens.length ? `${t("allergens")}: ${item.allergens.map((a) => t(ALLERGEN_KEY[a])).join(" · ")}` : t("noAllergens")}
          </p>
          {/* What it carries from the shop's own groups (DAN-69): an age limit, say. Said here, and confirmed at checkout. */}
          {ownLabels(carried(item), constraintGroups, locale).map((group) => (
            <p key={group.id} className="mt-1 text-xs tracking-wide text-accent-ink uppercase" data-testid={`constraints-${item.number}`}>
              {group.name}: {group.names.join(" · ")}
            </p>
          ))}
        </div>
        {/* As wide as the count's buttons whether or not they are showing, so adding a dish never re-wraps its name. */}
        <div className="flex min-w-[7.75rem] shrink-0 flex-col items-end gap-2">
          <DishPhoto item={item} />
          <span className="font-display text-lg">{formatPence(item.pricePence)}</span>
          {item.soldOut ? (
            <span className="font-display text-sm tracking-[0.14em] text-accent-ink uppercase">{t("soldOut")}</span>
          ) : !canOrder ? null : asks ? (
            <>
              <button
                type="button"
                aria-label={`${t("choose")}: ${label}`}
                className="press min-h-11 cursor-pointer bg-ink px-4 font-display text-paper"
                onClick={() => setChoosing(true)}
                data-testid={`choose-${item.number}`}
              >
                <Roll variant="fade">{qty > 0 ? t("add") : t("choose")}</Roll>
              </button>
              {/* Taken more than one way, it has no single count to step: the checkout changes each line. */}
              {qty > 0 ? (
                <span className={`text-sm text-ink-soft ${arrived === "count" ? "arrive" : ""}`}>
                  <Figure value={`${qty} ${t("inOrder")}`} live testId={`in-order-${item.number}`} />
                </span>
              ) : null}
            </>
          ) : qty > 0 ? (
            <span className={`flex items-center gap-1 ${arrived === "count" ? "arrive" : ""}`}>
              <button
                type="button"
                aria-label={`${t("remove")}: ${label}`}
                className="press min-h-11 min-w-11 cursor-pointer border border-rule font-display text-lg active:bg-paper-deep"
                onClick={() => step(-1)}
              >
                −
              </button>
              <span className="w-7 text-center font-display">
                <Figure value={String(qty)} live />
              </span>
              <button
                type="button"
                aria-label={`${t("add")}: ${label}`}
                disabled={qty >= MAX_QTY}
                className="press min-h-11 min-w-11 cursor-pointer border border-rule font-display text-lg active:bg-paper-deep disabled:opacity-40"
                onClick={() => step(1)}
              >
                +
              </button>
            </span>
          ) : (
            <button
              type="button"
              aria-label={`${t("add")}: ${label}`}
              className={`press min-h-11 cursor-pointer bg-ink px-4 font-display text-paper ${arrived === "add" ? "arrive" : ""}`}
              onClick={() => step(1)}
            >
              {t("add")}
            </button>
          )}
        </div>
      </div>
      {choosing ? (
        <DishChooser
          item={item}
          dishAddons={dishAddons}
          onClose={() => setChoosing(false)}
          onAdd={(choice) => {
            if (qty === 0) setArrived("count");
            writeLocal({ basket: add(basket, { number: item.number, options: choice.options, addons: choice.addons }, choice.qty) });
          }}
        />
      ) : null}
    </li>
  );
}

/**
 * The dish's photo, if it has one: small in the list, large when tapped.
 * Nothing at all when there is none or it cannot load.
 */
function DishPhoto({ item }: { item: MenuItem }) {
  const { t, locale } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const [failed, setFailed] = useState(false);
  const thumb = photoUrl(item.photo, "thumb");
  const large = photoUrl(item.photo, "large");
  if (!thumb || !large || failed) return null;
  const name = primaryName(item.nameEn, item.nameZh, locale);
  return (
    <>
      <button
        type="button"
        className="block size-24 cursor-zoom-in overflow-hidden border border-rule"
        aria-label={`${t("photoOf")} ${name}`}
        onClick={() => dialog.current?.showModal()}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- sized by the cloud already */}
        <img src={thumb} alt="" loading="lazy" decoding="async" className="size-full object-cover" onError={() => setFailed(true)} data-testid={`photo-${item.number}`} />
      </button>
      <dialog
        ref={dialog}
        className="m-auto w-[min(40rem,calc(100%-2rem))] border border-rule bg-paper p-0 text-ink backdrop:bg-black/60"
        aria-label={`${t("photoOf")} ${name}`}
        onClick={(event) => {
          if (event.target === event.currentTarget) dialog.current?.close();
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- sized by the cloud already */}
        <img src={large} alt={name} loading="lazy" decoding="async" className="block h-auto w-full" />
        <div className="flex items-center justify-between gap-3 p-3">
          <p className="min-w-0">
            <span className="font-display text-accent-ink">{item.number}</span> {name}{" "}
            <span className="font-zh text-ink-soft">{secondaryName(item.nameEn, item.nameZh, locale)}</span>
          </p>
          <button type="button" className="min-h-11 shrink-0 cursor-pointer border border-rule px-4 font-display" onClick={() => dialog.current?.close()}>
            {t("close")}
          </button>
        </div>
      </dialog>
    </>
  );
}
