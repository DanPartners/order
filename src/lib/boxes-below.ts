import type { CopyKey } from "./i18n";

/** The line under the total while this many boxes to tick are further down the checkout's second step (DAN-211, text 75). */
export function boxesBelowWords(count: number, t: (key: CopyKey) => string): string {
  return count === 1 ? t("boxBelow") : t("boxesBelow").replace("{n}", String(count));
}
