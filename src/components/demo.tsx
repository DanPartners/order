"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { demoBackend } from "@/lib/demo/runtime";
import { formatPence } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { forgetLatestOrder } from "@/lib/placed";
import { sitePath } from "@/lib/site";
import { writeLocal } from "@/lib/storage";
import { BACK } from "./page-transition";
import { Button } from "./ui";

/**
 * The demo shop's own pieces (DAN-100): the strip that says it is a demo,
 * its pretend card step, and the way to skip ahead or start again. Nothing
 * here is sent anywhere.
 */

/** Every demo order and the basket forgotten, and back to the menu. */
function useStartAgain() {
  const router = useRouter();
  return () => {
    demoBackend().reset();
    writeLocal({ basket: [] });
    forgetLatestOrder();
    router.push(sitePath("/"), { transitionTypes: BACK });
  };
}

/** Above the bar on every page: this is a demo, and nothing is sent or charged. */
export function DemoRibbon() {
  const { t } = useI18n();
  const again = useStartAgain();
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

/**
 * The demo's card step: a card drawn on the page and one button. It asks for
 * no card details, never loads Stripe, and charges nothing; "paying" tells the
 * demo the order is paid, after a moment, as a real payment takes.
 */
export function DemoCard({ token, amountPence }: { token: string; amountPence: number }) {
  const { t } = useI18n();
  const [paying, setPaying] = useState(false);
  const pay = () => {
    setPaying(true);
    window.setTimeout(() => demoBackend().pay(token), 1100);
  };
  return (
    <section className="space-y-4" data-testid="card-payment" data-demo>
      <div className="relative mx-auto aspect-[1.586] w-full max-w-[22rem] overflow-hidden rounded-[1.1rem] bg-gradient-to-br from-accent via-accent-deep to-ink p-5 text-on-accent shadow-lift">
        <span aria-hidden className="absolute -top-16 -right-10 size-48 rounded-full bg-white/12" />
        <span aria-hidden className="absolute -bottom-20 -left-12 size-56 rounded-full bg-black/12" />
        <div className="relative flex h-full flex-col justify-between">
          <div className="flex items-start justify-between">
            <span className="font-display text-sm tracking-[0.18em] uppercase opacity-90">{t("demoCardTitle")}</span>
            <span aria-hidden className="h-7 w-10 rounded-md bg-gradient-to-br from-amber-200 to-amber-400 opacity-90 shadow-inner" />
          </div>
          <p className="font-display text-[1.35rem] tracking-[0.14em] tabular-nums" aria-label="Demo card ending 4242">
            •••• •••• •••• 4242
          </p>
          <div className="flex items-end justify-between text-sm opacity-90">
            <span>12 / 30</span>
            <span className="font-display tracking-[0.16em] uppercase">{t("demoTitle")}</span>
          </div>
        </div>
      </div>
      <p className="text-center type-hint text-ink-soft">{t("demoCardNote")}</p>
      <Button variant="accent" className="min-h-14 w-full text-lg" disabled={paying} onClick={pay} data-testid="pay-button">
        {paying ? (
          <>
            <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
            {t("confirming")}
          </>
        ) : (
          t("payAmount").replace("{amount}", formatPence(amountPence))
        )}
      </Button>
    </section>
  );
}

/** On a demo order's page: time runs fast, and the order can skip ahead or start again. */
export function DemoControls({ token, canSkip }: { token: string; canSkip: boolean }) {
  const { t } = useI18n();
  const again = useStartAgain();
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-dashed border-rule bg-card/60 px-4 py-3" data-testid="demo-controls">
      <p className="flex items-center gap-2 type-hint text-ink-soft">
        <span className="rounded-full bg-ink px-2 py-0.5 text-[0.7rem] font-bold tracking-wide text-paper uppercase">{t("demoTitle")}</span>
        {t("demoTime")}
      </p>
      <span className="flex gap-2">
        <Button variant="line" className="min-h-10 px-4 text-sm" disabled={!canSkip} onClick={() => demoBackend().skip(token)} data-testid="demo-skip">
          {t("demoSkip")}
        </Button>
        <Button variant="ghost" className="min-h-10 px-3 text-sm" onClick={again}>
          {t("demoStartAgain")}
        </Button>
      </span>
    </div>
  );
}
