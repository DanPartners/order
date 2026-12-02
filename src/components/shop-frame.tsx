"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { primaryName, secondaryName } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { errorKey } from "@/lib/i18n";
import { useSitePath } from "@/lib/use-site-path";
import { adoptTableFromAddress, setTable, useTable } from "@/lib/table";
import { retryShop, useShop } from "@/lib/use-shop";
import { offerFor, orderingOf } from "@/lib/ordering";
import { isDemo, photoUrl } from "@/lib/api";
import { brandLogo } from "@/lib/brand";
import type { Menu, Shop } from "@/lib/types";
import { DemoRibbon } from "./demo";
import { DanMark } from "./mark";
import { BACK } from "./page-transition";
import { Button, LinkButton, Notice, Toggle } from "./ui";

/** The shop a page is for does not change while it is open. */
const noChanges = () => () => undefined;

/**
 * The page around every screen (DAN-100): a bar that stays at the top with
 * the shop's logo, its name and how it takes orders now, and the language;
 * then the screen; and a quiet credit at the foot. The bar keeps its place
 * while the pages slide under it (`site-bar`).
 */
export function ShopFrame({ children, home = false }: { children: (shop: Shop, menu: Menu) => React.ReactNode; home?: boolean }) {
  const { t, locale, setLocale } = useI18n();
  const path = useSitePath();
  const state = useShop();
  const table = useTable();
  const offer = state.status === "ready" ? offerFor(orderingOf(state.shop), table) : null;
  const ordering = !offer
    ? t("collectionOnly")
    : !offer.open
      ? t(offer.reason === "paused" ? "closedForNow" : "orderingClosed")
      : offer.ways.includes("eat_in")
        ? `${t("eatInAt")} ${table}`
        : offer.ways.includes("delivery")
          ? t(offer.ways.includes("collection") ? "collectionOrDelivery" : "deliveryOnly")
          : t("collectionOnly");
  const open = Boolean(offer?.open);
  // Known in the browser only: the address says which shop this is.
  const demo = useSyncExternalStore(noChanges, () => isDemo(), () => false);

  // A table's QR link (`/?table=3`) says where the customer is sitting.
  useEffect(() => adoptTableFromAddress(window.location.search), []);

  useEffect(() => {
    if (state.status === "ready") document.title = `${state.shop.name} · ${ordering}`;
    document.documentElement.lang = locale === "zh-Hant" ? "zh-Hant" : "en";
  }, [state, locale, ordering]);

  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50 focus:rounded-full focus:bg-card focus:px-4 focus:py-2 focus:shadow-card">
        {t("skip")}
      </a>
      {demo ? <DemoRibbon /> : null}
      <header className="sticky top-0 z-30 border-b border-rule/60 bg-paper/80 backdrop-blur-xl backdrop-saturate-150" style={{ viewTransitionName: "site-bar" }}>
        <div className="mx-auto flex h-16 max-w-shop items-center justify-between gap-3 px-4">
          <Link href={path("/")} prefetch={false} transitionTypes={home ? undefined : BACK} className="flex min-w-0 items-center gap-3 rounded-xl">
            {state.status === "ready" ? (
              <>
                <ShopLogo shop={state.shop} />
                <span className="min-w-0">
                  <span className="block truncate font-display text-[1.0625rem] leading-tight">
                    {primaryName(state.shop.name, state.shop.nameZh, locale)}
                    <span className="ml-1.5 font-zh text-sm font-normal text-ink-soft">{secondaryName(state.shop.name, state.shop.nameZh, locale)}</span>
                  </span>
                  <span className="mt-0.5 flex items-center gap-1.5 text-[0.8125rem] leading-tight text-ink-soft">
                    <span className={open ? "live-dot text-ok" : "inline-block size-2 rounded-full bg-ink-soft/50"} aria-hidden />
                    <span className="truncate" data-testid="ordering-for">
                      {ordering}
                    </span>
                  </span>
                </span>
              </>
            ) : (
              <span className="flex items-center gap-3" aria-hidden>
                <span className="shimmer size-10 rounded-xl" />
                <span className="shimmer h-4 w-32 rounded-full" />
              </span>
            )}
          </Link>
          <div className="flex shrink-0 rounded-full bg-paper-deep/70 p-1" role="group" aria-label="Language">
            <Toggle pressed={locale === "en"} className="min-h-9 text-sm" onClick={() => setLocale("en")}>
              EN
            </Toggle>
            <Toggle pressed={locale === "zh-Hant"} className="min-h-9 text-sm" onClick={() => setLocale("zh-Hant")}>
              <span className="font-zh font-medium">中文</span>
            </Toggle>
          </div>
        </div>
      </header>

      <main id="main" className="mx-auto w-full max-w-shop flex-1 px-4 pt-4 pb-10">
        {state.status === "loading" ? <Loading label={t("loading")} /> : null}
        {state.status === "error" ? (
          <div className="mx-auto max-w-form space-y-stack rounded-card bg-card p-6 text-center shadow-card" role="alert" data-testid="shop-error">
            <p className="type-sub">{t(errorKey(state.code))}</p>
            {state.code !== "not_configured" && state.code !== "no_shop" ? (
              <Button variant="line" onClick={retryShop}>
                {t("retry")}
              </Button>
            ) : null}
          </div>
        ) : null}
        {offer && !offer.open ? (
          <div className="mb-4" data-testid="not-ordering" data-reason={offer.reason}>
            <Notice tone="alert">{t(offer.reason === "paused" ? "shopClosedNow" : offer.reason === "table_off" ? "tableOff" : offer.reason === "table_only" ? "tableOnly" : "notTakingOrders")}</Notice>
          </div>
        ) : null}
        {offer?.open && offer.reason === "table_off" ? (
          <div className="mb-4 flex flex-wrap items-center gap-3" data-testid="table-off">
            <Notice className="flex-1">
              {t("tableOff")} {t("tableOffCollection")}
            </Notice>
            <Button variant="line" onClick={() => setTable(null)}>
              {t("collectionOnly")}
            </Button>
          </div>
        ) : null}
        {state.status === "ready" && table && offer?.ways.includes("eat_in") && (offer.ways.length > 1 || orderingOf(state.shop).collection) ? (
          <div className="mb-4">
            <LinkButton className="text-sm" onClick={() => setTable(null)} data-testid="not-at-table">
              {t("notAtTable")}
            </LinkButton>
          </div>
        ) : null}
        {state.status === "ready" ? children(state.shop, state.menu) : null}
      </main>

      <footer className="site-footer">
        <p className="mx-auto flex max-w-shop items-center justify-center gap-2 px-4 py-6 type-hint text-ink-soft">
          <DanMark size={18} />
          {t("poweredBy")} <span className="font-wordmark text-base text-ink">Dan</span>
        </p>
      </footer>
    </div>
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
        <div className="shimmer h-44 rounded-sheet" />
        <div className="flex gap-2">
          {[0, 1, 2].map((key) => (
            <span key={key} className="shimmer h-10 w-28 rounded-full" />
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((key) => (
            <div key={key} className="overflow-hidden rounded-card bg-card shadow-card">
              <div className="shimmer aspect-[4/3]" />
              <div className="space-y-2 p-3">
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
 * The shop's logo beside its name (DAN-92), on a white square so any logo
 * reads on the page. Kept by the Dan cloud like an item photo. Without one,
 * the first letter of the shop's name, in its colour.
 */
export function ShopLogo({ shop, size = "size-10" }: { shop: Shop; size?: string }) {
  const src = photoUrl(brandLogo(shop.brand), "thumb");
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src) {
    return (
      <span aria-hidden className={`${size} grid shrink-0 place-items-center rounded-xl bg-accent font-display text-lg text-on-accent shadow-glow`}>
        {(shop.name || shop.nameZh).trim().charAt(0).toUpperCase()}
      </span>
    );
  }
  return (
    // The cloud's own photo address, already sized; or the demo's own picture.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" className={`${size} shrink-0 rounded-xl border border-rule bg-white object-contain shadow-card`} onError={() => setFailed(src)} data-testid="shop-logo" />
  );
}
