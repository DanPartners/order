import { BRAND, DEFAULT_THEME, type ThemeChoice } from "./theme";

/**
 * The shop's colour and logo (RK, 1 Dec 2026, DAN-92). Its pages are in Dan's
 * look, with the shop's one colour as the accent; the logo shows beside its
 * name. `colour` is `#rrggbb`, or null for Dan's vermilion; `logo` is a path
 * the cloud keeps (`images/<hash>`), or null.
 */
export type Brand = { colour: string | null; logo: string | null };

/** Dan's look with the shop's colour: ivory paper, near-black ink, in Plex. The text on the colour is kept readable by the theme's own rules. */
export function brandTheme(brand: Brand | null | undefined): ThemeChoice {
  const colour = brand?.colour?.trim().toLowerCase();
  if (!colour || !/^#[0-9a-f]{6}$/.test(colour)) return DEFAULT_THEME;
  return { preset: "custom", custom: { paper: BRAND.ivory, ink: BRAND.ink, accent: colour, chrome: "paper" }, typeface: "plex" };
}

/** A logo path the cloud wrote, or null: anything else is not shown. */
export function brandLogo(brand: Brand | null | undefined): string | null {
  const logo = brand?.logo;
  return logo && /^images\/[0-9a-f]{64}$/.test(logo) ? logo : null;
}
