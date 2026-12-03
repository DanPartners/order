"use client";

import { useRouter } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
import { useI18n } from "@/lib/i18n";
import { forgetLatestOrder } from "@/lib/placed";
import { addressNameOf, demoDashboardUrl, placeOf, sitePath } from "@/lib/site";
import { writeLocal } from "@/lib/storage";
import { BACK } from "./page-transition";
import { Button } from "./ui";

/**
 * A demo shop's own pieces (DAN-110): the strip that says it is a demo, and
 * the note on its order page. A demo shop is a shop in the cloud like any
 * other (DAN-105): its orders are real orders in that demo, moved along by
 * its dashboard (or by the cloud, with none open), and gone after two hours.
 */

/**
 * Where the demo shops built into this site kept their orders, before they
 * came from the cloud (`dan.demo.v1:<address name>`). Forgotten once seen.
 */
const OLD_DEMO_KEY = "dan.demo.v1";

function forgetOldDemoOrders() {
  try {
    const old = Array.from({ length: window.localStorage.length }, (_, i) => window.localStorage.key(i)).filter((key): key is string => Boolean(key?.startsWith(OLD_DEMO_KEY)));
    for (const key of old) window.localStorage.removeItem(key);
  } catch {
    // No storage (private mode): nothing was kept.
  }
}

/** This browser's basket and order link for the shop forgotten, and back to the menu. The orders stay in the demo until it clears them. */
function useStartAgain() {
  const router = useRouter();
  return () => {
    writeLocal({ basket: [] });
    forgetLatestOrder();
    router.push(sitePath("/"), { transitionTypes: BACK });
  };
}

/** Above the bar on every page of a demo shop: it is a demo, no card is charged, and orders go after two hours. */
export function DemoRibbon() {
  const { t } = useI18n();
  const again = useStartAgain();
  useEffect(forgetOldDemoOrders, []);
  return (
    <div className="bg-ink text-paper" data-testid="demo-ribbon">
      <div className="mx-auto flex max-w-shop items-center justify-between gap-3 px-4 py-1.5 text-[0.8125rem]">
        <p className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 rounded-full bg-accent px-2 py-0.5 text-[0.7rem] font-bold tracking-wide text-on-accent uppercase">{t("demoTitle")}</span>
          <span className="truncate opacity-90">{t("demoRibbon")}</span>
        </p>
        <button type="button" className="press shrink-0 cursor-pointer rounded-full px-2 py-1 font-medium underline decoration-1 underline-offset-4" onClick={again} data-testid="demo-start-again">
          {t("demoStartAgain")}
        </button>
      </div>
    </div>
  );
}

const noChanges = () => () => {};

/**
 * The demo's board on the shop dashboard, opened as its visitor (DAN-111), or
 * null where the site cannot tell the shop's address name. Worked out in the
 * browser: the server's render, and so the first one here, has no link.
 */
function useDemoDashboard(): string | null {
  return useSyncExternalStore(
    noChanges,
    () => {
      const name = addressNameOf(placeOf());
      return name ? demoDashboardUrl(name) : null;
    },
    () => null,
  );
}

/** A box with an arrow out of it: the link opens a new tab. */
function NewTabIcon() {
  return (
    <svg viewBox="0 0 16 16" className="size-4 shrink-0" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 3h4v4M13 3 7.5 8.5M11.5 9.5V13h-8.5V4.5H6.5" />
    </svg>
  );
}

/**
 * On a demo order's page, while it is on its way: who moves it along, a way
 * to see it as the shop does (the demo's board, in a new tab, DAN-111), and
 * the way to start again.
 */
export function DemoNote() {
  const { t } = useI18n();
  const again = useStartAgain();
  const dashboard = useDemoDashboard();
  return (
    <div className="flex flex-col gap-3 rounded-card border border-dashed border-rule bg-card/60 px-4 py-3" data-testid="demo-note">
      <p className="flex items-start gap-2 type-hint text-ink-soft">
        <span className="mt-px shrink-0 rounded-full bg-ink px-2 py-0.5 text-[0.7rem] font-bold tracking-wide text-paper uppercase">{t("demoTitle")}</span>
        <span>{t(dashboard ? "demoSeeAsShop" : "demoMoves")}</span>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {dashboard ? (
          <a
            href={dashboard}
            target="_blank"
            rel="noopener noreferrer"
            className="press inline-flex min-h-10 items-center justify-center gap-2 rounded-full border-[1.5px] border-rule bg-card px-4 text-center font-display text-sm leading-none text-ink hover:border-ink/35"
            data-testid="demo-dashboard"
          >
            {t("demoOpenDashboard")}
            <NewTabIcon />
            <span className="sr-only">{` (${t("demoNewTab")})`}</span>
          </a>
        ) : null}
        <Button variant="ghost" className="min-h-10 px-3 text-sm" onClick={again}>
          {t("demoStartAgain")}
        </Button>
      </div>
    </div>
  );
}
