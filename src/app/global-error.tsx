"use client";

import { FailedAlone } from "@/components/failed-page";
import { useI18n } from "@/lib/i18n";
import "./globals.css";

/**
 * A fault in what stands around every page, the error page above among them
 * (DAN-276): the same words, in the site's own colours, in the language this
 * phone keeps or the browser's. This draws the whole document, so it says for
 * itself how wide a phone lays it out, and what it is called: the root
 * layout's word on both goes with the layout.
 */
export default function GlobalError({ retry }: { retry: () => void }) {
  const { locale, t } = useI18n();
  return (
    <html lang={locale} className="h-full antialiased">
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <title>{t("pageFailedTitle")}</title>
      </head>
      <body className="min-h-full">
        <FailedAlone again={retry} />
      </body>
    </html>
  );
}
