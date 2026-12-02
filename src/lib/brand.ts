import { BRAND, DEFAULT_TYPEFACE, type ThemeChoice } from "./theme";

/**
 * The shop's colour and logo (RK, 1 Dec 2026, DAN-92). `colour` is `#rrggbb`,
 * or null for Dan's vermilion; `logo` is a path the cloud keeps
 * (`images/<hash>`), or null.
 */
export type Brand = { colour: string | null; logo: string | null };

/**
 * The ordering site's own look (RK, 2 Dec 2026, DAN-100): a warm, light paper
 * and a warm near-black, with the shop's colour leading. The theme's rules
 * (`theme.ts`) derive every other colour from these and keep text readable on
 * the shop's colour, whatever it is.
 */
export const SITE = { paper: "#f8f4ee", ink: "#1f1a16", accent: BRAND.vermilion } as const;

/** The site's look in the shop's colour, or in Dan's vermilion without one. */
export function brandTheme(brand: Brand | null | undefined): ThemeChoice {
  const colour = brand?.colour?.trim().toLowerCase();
  const accent = colour && /^#[0-9a-f]{6}$/.test(colour) ? colour : SITE.accent;
  return { preset: "custom", custom: { paper: SITE.paper, ink: SITE.ink, accent, chrome: "paper" }, typeface: DEFAULT_TYPEFACE };
}

/**
 * A logo path the cloud wrote, or the demo shop's own (DAN-100), or null:
 * anything else is not shown. A demo path draws only in the demo.
 */
export function brandLogo(brand: Brand | null | undefined): string | null {
  const logo = brand?.logo;
  return logo && (/^images\/[0-9a-f]{64}$/.test(logo) || /^demo\/[a-z0-9-]{1,40}$/.test(logo)) ? logo : null;
}
