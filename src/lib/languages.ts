/** Dan's further languages for a menu's names (DAN-137), as the cloud names them. */
export const MENU_LANGUAGES = ["zh_hans", "ja", "ko", "es", "fr", "de", "it", "pt", "pl", "ro"] as const;
export type MenuLanguage = (typeof MENU_LANGUAGES)[number];

/** A saved reading language, if it is one of Dan's. */
export function readingOf(value: unknown): MenuLanguage | null {
  return typeof value === "string" && (MENU_LANGUAGES as readonly string[]).includes(value) ? (value as MenuLanguage) : null;
}
