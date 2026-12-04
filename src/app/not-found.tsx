"use client";

import Link from "next/link";
import { BACK } from "@/components/page-transition";
import { ShopFrame } from "@/components/shop-frame";
import { ArrowIcon } from "@/components/ui";
import { useI18n } from "@/lib/i18n";
import { useSitePath } from "@/lib/use-site-path";

/**
 * An address that is no page of the shop's site. It is said inside the
 * shop's own frame, in the shop's colours and the visitor's language, with
 * the way back to the menu as a button (DAN-114). Where the address names no
 * shop at all, the frame says that instead.
 */
export default function NotFound() {
  return <ShopFrame>{() => <Missing />}</ShopFrame>;
}

function Missing() {
  const { t } = useI18n();
  const path = useSitePath();
  return (
    <div className="arrive mx-auto max-w-read space-y-stack rounded-sheet border border-rule bg-card p-6 text-center" data-testid="page-missing">
      <h1 className="type-section">{t("pageMissingTitle")}</h1>
      <p className="text-ink-soft">{t("pageMissingBody")}</p>
      <Link href={path("/")} prefetch={false} transitionTypes={BACK} className="press inline-flex min-h-12 items-center gap-2 rounded-full bg-accent px-6 font-display text-on-accent hover:bg-accent-deep">
        {t("pageMissingBack")}
        <ArrowIcon />
      </Link>
    </div>
  );
}
