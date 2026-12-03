"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useI18n } from "@/lib/i18n";
import { forgetLatestOrder } from "@/lib/placed";
import { sitePath } from "@/lib/site";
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

/** On a demo order's page, while it is on its way: who moves it along, and the way to start again. */
export function DemoNote() {
  const { t } = useI18n();
  const again = useStartAgain();
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-dashed border-rule bg-card/60 px-4 py-3" data-testid="demo-note">
      <p className="flex items-center gap-2 type-hint text-ink-soft">
        <span className="shrink-0 rounded-full bg-ink px-2 py-0.5 text-[0.7rem] font-bold tracking-wide text-paper uppercase">{t("demoTitle")}</span>
        {t("demoMoves")}
      </p>
      <Button variant="ghost" className="min-h-10 px-3 text-sm" onClick={again}>
        {t("demoStartAgain")}
      </Button>
    </div>
  );
}
