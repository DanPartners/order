"use client";

import { useI18n } from "@/lib/i18n";
import type { Shop } from "@/lib/types";
import { DanMark } from "./mark";
import { CallNumber, EmailDan, Filled, NoticeLink } from "./text-link";

/**
 * The foot of every page (DAN-286): whose service this is, as the law asks of
 * a company's own website, who helps a customer the page does not work for,
 * where to report what is on it, and the notice on personal information. A
 * demo has nobody to ring, so it names Dan alone, as a shop with no number does.
 */
export function SiteFoot({ shop }: { shop: Shop | null }) {
  const { t } = useI18n();
  const phone = shop && !shop.demo ? shop.phone.trim() : "";
  const dan = { email: <EmailDan /> };
  return (
    <footer className="site-footer">
      <div className="mx-auto max-w-shop space-y-3 px-clear-4 py-6 text-center type-hint text-ink-soft">
        <p className="flex items-center justify-center gap-2">
          <DanMark size={18} />
          {t("poweredBy")} <span className="font-wordmark text-base text-ink">Dan</span>
        </p>
        <p className="mx-auto max-w-[34rem] text-balance" data-testid="foot-company">
          {t("footCompany")}
        </p>
        <p data-testid="foot-help">{phone ? <Filled words={t("footHelp")} parts={{ ...dan, phone: <CallNumber phone={phone} /> }} /> : <Filled words={t("footHelpDan")} parts={dan} />}</p>
        <p data-testid="foot-report">
          <Filled words={t("footReport")} parts={dan} />
        </p>
        <p>
          <NoticeLink demo={shop?.demo} />
        </p>
      </div>
    </footer>
  );
}
