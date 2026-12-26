"use client";

import { gap } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { sellerLine } from "@/lib/seller";
import type { Shop } from "@/lib/types";
import { DanMark } from "./mark";
import { CallNumber, EmailDan, Filled, NoticeLink, TextLink } from "./text-link";

/** Who sells, first in the foot of every page (DAN-312), with how to reach them as links. Nothing for a demo, or until the owner has said. */
function SoldBy({ shop }: { shop: Shop }) {
  const { t, locale } = useI18n();
  if (!shop.seller) return null;
  const { said, email, phone } = sellerLine(shop.seller, shop, locale, t);
  return (
    <p className="mx-auto max-w-[34rem] text-balance wrap-anywhere" data-testid="foot-seller">
      {said}
      {gap(locale)}
      <TextLink href={`mailto:${email}`}>{email}</TextLink>
      {phone ? (
        <>
          {" "}
          <CallNumber phone={phone} />
        </>
      ) : null}
    </p>
  );
}

/**
 * The foot of every page (DAN-286): who sells (DAN-312), whose service this
 * is, as the law asks of a company's own website, who helps a customer the
 * page does not work for, where to report what is on it, and the notice on
 * personal information. A demo has nobody to ring, so it names Dan alone, as a
 * shop with no number does.
 */
export function SiteFoot({ shop }: { shop: Shop | null }) {
  const { t } = useI18n();
  const phone = shop && !shop.demo ? shop.phone.trim() : "";
  const dan = { email: <EmailDan /> };
  return (
    <footer className="site-footer">
      <div className="mx-auto max-w-shop space-y-3 px-clear-4 py-6 text-center type-hint text-ink-soft">
        {shop ? <SoldBy shop={shop} /> : null}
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
