"use client";

import { ExternalLink } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { ApiError } from "@/lib/api";
import { clearAnswers } from "@/lib/checkout-answers";
import { loadErrorKey, useI18n } from "@/lib/i18n";
import { forgetLatestOrder } from "@/lib/placed";
import { addressNameOf, demoDashboardUrl, placeOf, sitePath } from "@/lib/site";
import { writeLocal } from "@/lib/storage";
import { joinDemoTable, setSeat } from "@/lib/table";
import { pillClass } from "./button-style";
import { BACK } from "./page-transition";
import { Button, LinkButton, Notice } from "./ui";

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
    clearAnswers();
    router.push(sitePath("/"), { transitionTypes: BACK });
  };
}

/** The word Demo, where the page speaks for the demo and not for the shop. */
function DemoTag() {
  const { t } = useI18n();
  return <span className="shrink-0 rounded-small bg-ink px-2.5 font-display text-[0.8125rem] leading-6 text-paper">{t("demoTitle")}</span>;
}

/** Above the bar on every page of a demo shop: it is a demo, no card is charged, and orders go after two hours. */
export function DemoRibbon() {
  const { t, locale } = useI18n();
  const again = useStartAgain();
  useEffect(forgetOldDemoOrders, []);
  // Under 360px the English sentence would stand four lines deep beside the button: it takes a row of its own
  // under the tag and the button, in two. It also breaks into even lines, so that no word is left alone. The
  // Chinese one is two lines beside them and breaks where it falls: made even, 訂單 was cut in two (DAN-230).
  const english = locale === "en";
  return (
    <div className="bg-ink text-paper" data-testid="demo-ribbon">
      <div className={`mx-auto flex max-w-shop items-center justify-between gap-3 px-clear-4 py-1.5 text-[0.8125rem] max-sm:min-h-11 ${english ? "max-[22.5rem]:flex-wrap max-[22.5rem]:gap-y-0.5" : ""}`}>
        <p className={`flex min-w-0 items-center gap-2 ${english ? "max-[22.5rem]:contents" : ""}`}>
          <span className="shrink-0 rounded-small bg-card px-2.5 font-display text-[0.8125rem] leading-6 text-ink">{t("demoTitle")}</span>
          <span className={`opacity-90 ${english ? "text-balance max-[22.5rem]:order-last max-[22.5rem]:basis-full" : ""}`}>{t("demoRibbon")}</span>
        </p>
        <button
          type="button"
          // 44px to hit, all of it inside the strip: the header under it would take what hangs out (DAN-230).
          className={`press relative z-10 shrink-0 cursor-pointer rounded-full px-2 py-1 font-medium underline decoration-1 underline-offset-4 after:absolute after:inset-x-0 after:-inset-y-2 max-sm:after:-inset-y-2.5 ${english ? "max-[22.5rem]:after:-top-1.5 max-[22.5rem]:after:-bottom-3.5" : ""}`}
          onClick={again} data-testid="demo-start-again">
          {t("demoStartAgain")}
        </button>
      </div>
    </div>
  );
}

/**
 * On the menu of a demo with table service, for a phone that is not at a
 * table (RK, 17 Dec 2026): a demo has no card to scan, so the cloud seats
 * the visitor at a table nobody is at, and they order from it as a guest
 * would. When every table is taken, it says so.
 */
export function DemoTable() {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const sit = () => {
    setBusy(true);
    setProblem(null);
    joinDemoTable().then(setSeat, (error: unknown) => {
      setProblem(error instanceof ApiError ? error.code : "error");
      setBusy(false);
    });
  };
  return (
    <div className="mb-4 space-y-3 card p-5" data-testid="demo-table">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex flex-wrap items-start gap-x-2.5 gap-y-1 leading-6">
          <DemoTag />
          <span className="min-w-0 flex-1 basis-52">{t("demoTableHint")}</span>
        </p>
        <Button className="shrink-0" onClick={sit} disabled={busy} data-testid="demo-table-sit">
          {t("demoTableSit")}
        </Button>
      </div>
      {problem ? (
        <Notice tone="warn" data-testid="demo-table-problem" data-code={problem}>
          {t(loadErrorKey(problem))}
        </Notice>
      ) : null}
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
    <div className="flex flex-col gap-3 rounded-panel bg-tint-1 p-5" data-testid="demo-note">
      {/* The words sit beside the tag, or under it where that leaves them too narrow a column. */}
      <p className="flex flex-wrap items-start gap-x-2.5 gap-y-1 type-hint text-ink-soft">
        <DemoTag />
        <span className="min-w-0 flex-1 basis-52 pt-0.5">{t(dashboard ? "demoSeeAsShop" : "demoMoves")}</span>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {dashboard ? (
          <a
            href={dashboard}
            target="_blank"
            rel="noopener noreferrer"
            className={pillClass()}
            data-testid="demo-dashboard"
          >
            {t("demoOpenDashboard")}
            <ExternalLink className="size-4 shrink-0" strokeWidth={2.25} aria-hidden />
            <span className="sr-only">{` (${t("demoNewTab")})`}</span>
          </a>
        ) : null}
        <LinkButton onClick={again}>{t("demoStartAgain")}</LinkButton>
      </div>
    </div>
  );
}
