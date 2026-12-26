import { useEffect, useRef } from "react";

/**
 * What is up over the page has the page to itself (DAN-303): the bill on a
 * phone, Call staff's sheet, the wallet's. While it is up, all that is beside
 * it or beside what it is in takes no press and no keyboard, and once it goes
 * the keyboard is where it was, on what opened it.
 *
 * `back`: what that is. It is asked for once the sheet has gone, and it is
 * named by the sheet because Safari does not give a button the keyboard when
 * it is pressed.
 *
 * Only what stood there when it opened is shut. Stripe's own check of a card
 * (3-D Secure) opens a window over the bill later, and that must take presses.
 */
export function useOver(sheet: React.RefObject<HTMLElement | null>, on: boolean, back?: () => HTMLElement | null | undefined) {
  const way = useRef(back);
  useEffect(() => {
    way.current = back;
  }, [back]);
  useEffect(() => {
    const element = sheet.current;
    if (!on || !element) return;
    const opener = document.activeElement;
    const shut: Element[] = [];
    for (let at: Element = element; at.parentElement && at !== document.body; at = at.parentElement) {
      // Beside the page itself are only other makers' frames: they are shut under a sheet that stands there too, and not under the bill.
      if (at !== element && at.parentElement === document.body) break;
      for (const beside of at.parentElement.children) {
        // The dim behind a sheet is a way to close it. What says over every sheet (that the party was moved) keeps its button.
        if (beside === at || beside.hasAttribute("inert") || beside.hasAttribute("data-over-stays") || beside.classList.contains("bill-dim")) continue;
        beside.setAttribute("inert", "");
        shut.push(beside);
      }
    }
    return () => {
      for (const beside of shut) beside.removeAttribute("inert");
      const now = document.activeElement;
      // Moved on by the customer, or by what came next: it stays there.
      if (now && now !== document.body && !element.contains(now)) return;
      const to = way.current?.() ?? opener;
      if (to instanceof HTMLElement) to.focus({ preventScroll: true });
    };
  }, [sheet, on]);
}
