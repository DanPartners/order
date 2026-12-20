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
