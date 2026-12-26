"use client";

import { useEffect } from "react";
import { useI18n } from "@/lib/i18n";
import { dropHanded } from "@/lib/placed";
import { ORDER_PAGE } from "@/lib/slip";
import { buttonClass } from "./button-style";

/** It marks itself as the order's page does, so a paid bill lifting off (`liftSlip`) goes at once and does not lie over the words. */
const HERE = { [ORDER_PAGE]: "" };

/**
 * What a page that did not load says (DAN-276): that it did not, that an order
 * just sent is safe, and a way to load it again. Nothing of the fault itself,
 * and nobody to call: whose fault it was is not known. `again` is Next's own:
 * it asks for the page and its files once more and draws it anew.
 */
export function FailedPage({ again }: { again: () => void }) {
  const { t } = useI18n();
  // The copy of an order just sent that the bill hands to the order's page (`handOver`): that page did not come, so it is
  // dropped, and the menu's way to the order shows at once.
  useEffect(() => {
    dropHanded();
  }, []);
  return (
    <div className="arrive mx-auto card max-w-read space-y-stack p-6 text-center max-[22.5rem]:px-3" role="alert" data-testid="page-failed" {...HERE}>
      <h1 className="type-section">{t("pageFailedTitle")}</h1>
      <p className="text-ink-soft">{t("pageFailedBody")}</p>
      <button type="button" className={buttonClass("accent")} onClick={() => again()}>
        {t("retry")}
      </button>
    </div>
  );
}

/** The words with no shop around them: its name and colours are not to be had. */
export function FailedAlone({ again }: { again: () => void }) {
  return (
    <main className="mx-auto w-full max-w-shop px-clear-4 pt-4 pb-10">
      <FailedPage again={again} />
    </main>
  );
}
