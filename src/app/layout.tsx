import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { Bodoni_Moda, Bricolage_Grotesque, Inter } from "next/font/google";
import { LANGUAGE_BOOT_SCRIPT } from "@/lib/language";
import { THEME_BOOT_SCRIPT } from "@/lib/theme";
import "./globals.css";

// The site's own look (DAN-100): Bricolage Grotesque for what is read at a glance, Inter for reading.
// Both are served from this site, so the Content Security Policy needs no font host.
const bricolage = Bricolage_Grotesque({ subsets: ["latin"], variable: "--font-bricolage", display: "swap", axes: ["opsz"] });
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
// The word "Dan" in the footer is the brand's wordmark.
const bodoni = Bodoni_Moda({ subsets: ["latin"], weight: ["500"], variable: "--font-bodoni", display: "swap", preload: false });

export const metadata: Metadata = {
  // Until the shop has loaded: how it takes orders is the shop's to say.
  title: "Order online",
  description: "Order from the shop online.",
  referrer: "no-referrer",
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: "#F4EFE4",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Each request has its own nonce (see proxy.ts); the theme script needs it to run.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en" className={`${bricolage.variable} ${inter.variable} ${bodoni.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        {/* Paints the shop's last-seen theme before first paint. Accepts only hex colours and known typefaces. */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
        {/* Says before first paint that the page will be Traditional Chinese, where it will be (DAN-231). */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: LANGUAGE_BOOT_SCRIPT }} />
      </head>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
