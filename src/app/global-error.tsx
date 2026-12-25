"use client";

import { FailedAlone } from "@/components/failed-page";
import { useI18n } from "@/lib/i18n";
import "./globals.css";

/**
 * A fault in what stands around every page, the error page above among them
 * (DAN-276): the same words, in the site's own colours, in the language this
 * phone keeps or the browser's. This draws the whole document.
 */
export default function GlobalError({ retry }: { retry: () => void }) {
  const { locale } = useI18n();
  return (
    <html lang={locale} className="h-full antialiased">
      <body className="min-h-full">
        <FailedAlone again={retry} />
      </body>
    </html>
  );
}
