import type { Page } from "@playwright/test";

/**
 * What can be read on the page and runs out of the box it sits in, is cut off by it, or runs off the page.
 * Each as the words and how far. A box is anything with a colour or a border of its own: a card, a pill, a button.
 */
export function spills(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found = new Set<string>();
    const wide = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > wide + 1) found.add(`the page scrolls sideways by ${document.documentElement.scrollWidth - wide}px`);
    const isBox = (style: CSSStyleDeclaration) =>
      (style.backgroundColor !== "rgba(0, 0, 0, 0)" && style.backgroundColor !== "transparent") || parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth) > 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const words = (node.textContent ?? "").replace(/\s+/g, " ").trim();
      const holder = node.parentElement;
      if (!words || !holder || holder.closest("script, style, noscript, .sr-only, option")) continue;
      if (!holder.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (rect.width < 1 || rect.height < 1) continue;
        let shown = true;
        let out = Math.max(0, rect.right - wide, -rect.left);
        let why = out > 1 ? "off the page" : "";
        for (let up: HTMLElement | null = holder; up && up !== document.body; up = up.parentElement) {
          const style = getComputedStyle(up);
          const box = up.getBoundingClientRect();
          const clips = style.overflowX !== "visible" || style.clipPath !== "none";
          // Rolled or scrolled out of sight: not on show.
          if (clips && (rect.bottom <= box.top + 1 || rect.top >= box.bottom - 1)) shown = false;
          // Made to scroll sideways: what is past its edge is reached by scrolling.
          if (style.overflowX === "auto" || style.overflowX === "scroll") break;
          const past = Math.max(rect.right - box.right, box.left - rect.left);
          if (past > 1 && clips && style.textOverflow !== "ellipsis" && past > out) [out, why] = [past, "cut off"];
          if (past > 1 && !clips && isBox(style) && past > out) [out, why] = [past, "out of its box"];
        }
        if (shown && out > 1) found.add(`"${words.slice(0, 48)}" ${why} by ${Math.round(out)}px`);
      }
    }
    return [...found];
  });
}
