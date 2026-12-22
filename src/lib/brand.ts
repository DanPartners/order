import { BRAND, DEFAULT_TYPEFACE, type ThemeChoice } from "./theme";

/**
 * The shop's colour and logo (RK, 1 Dec 2026, DAN-92). `colour` is `#rrggbb`,
 * or null for Dan's vermilion; `logo` is a path the cloud keeps
 * (`images/<hash>`), or null.
 */
export type Brand = { colour: string | null; logo: string | null };

/**
 * The ordering site's own look (RK, 2 Dec 2026, DAN-100), with the shop's
 * colour leading. Its canvas and its ink are Dan's, as the dashboard's are, so
 * a card stands out on the page with no line round it (RK, 22 Dec 2026,
 * DAN-191). The theme's rules (`theme.ts`) derive every other colour from
 * these and keep text readable on the shop's colour, whatever it is.
 */
export const SITE = { paper: BRAND.canvas, ink: BRAND.ink, accent: BRAND.vermilion } as const;

/** The site's look in the shop's colour, or in Dan's vermilion without one. */
export function brandTheme(brand: Brand | null | undefined): ThemeChoice {
  const colour = brand?.colour?.trim().toLowerCase();
  const accent = colour && /^#[0-9a-f]{6}$/.test(colour) ? colour : SITE.accent;
  return { preset: "custom", custom: { paper: SITE.paper, ink: SITE.ink, accent, chrome: "paper" }, typeface: DEFAULT_TYPEFACE };
}

/** A logo path the cloud wrote, or null: anything else is not shown. A demo shop's logo is the cloud's too (DAN-110). */
export function brandLogo(brand: Brand | null | undefined): string | null {
  const logo = brand?.logo;
  return logo && /^images\/[0-9a-f]{64}$/.test(logo) ? logo : null;
}
