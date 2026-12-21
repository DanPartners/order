/**
 * Hide the shop bar on a phone while the menu is scrolled down, and bring it
 * back on the way up (or near the top). A small delta ignores finger jitter
 * so the bar does not flicker.
 */

export const BAR_HIDE_AFTER = 56;
export const BAR_SCROLL_DELTA = 8;

export type BarScroll = { hidden: boolean; lastY: number; acc: number };

export function startBarScroll(y = 0): BarScroll {
  return { hidden: false, lastY: y, acc: 0 };
}

export function stepBarScroll(
  state: BarScroll,
  y: number,
  opts: { enabled: boolean; after?: number; delta?: number } = { enabled: true },
): BarScroll {
  if (!opts.enabled) return { hidden: false, lastY: y, acc: 0 };
  const after = opts.after ?? BAR_HIDE_AFTER;
  const delta = opts.delta ?? BAR_SCROLL_DELTA;
  const nextY = Math.max(0, y);
  if (nextY <= after) return { hidden: false, lastY: nextY, acc: 0 };
  const acc = state.acc + (nextY - state.lastY);
  if (Math.abs(acc) < delta) return { hidden: state.hidden, lastY: nextY, acc };
  return { hidden: acc > 0, lastY: nextY, acc: 0 };
}

/**
 * How far to scroll so a category's title comes to rest just under the bars
 * (DAN-180). On a phone the shop bar is gone after a scroll down and back
 * after a scroll up, so which bars the title must clear depends on the way
 * the page is about to move, not on what is showing when the tab is tapped.
 * `sectionY` is the title's place on the page; `tabs` is the tabs' height,
 * with the search field when it is open.
 */
export function landingY({ sectionY, fromY, bar, tabs, hides, gap = 16, after = BAR_HIDE_AFTER }: { sectionY: number; fromY: number; bar: number; tabs: number; hides: boolean; gap?: number; after?: number }): number {
  const underTabs = sectionY - tabs - gap;
  if (hides && underTabs > fromY && underTabs > after) return underTabs;
  return Math.max(0, underTabs - bar);
}
