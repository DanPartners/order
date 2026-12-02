"use client";

import { prefersStill } from "./use-media";

/** Where something added flies to: the basket bar, or the order beside the menu. The visible one is used. */
export const BASKET_TARGET = "data-basket-target";
/** Said by the basket when something has landed in it. */
export const LANDED = "dan:landed";

/**
 * A drop of the shop's colour that flies from what was tapped into the basket
 * (DAN-100), so the eye follows the item to where it went. Decoration only:
 * the basket has already changed, and with reduced motion nothing flies.
 */
export function flyToBasket(from: Element | null) {
  if (!from || prefersStill() || typeof document === "undefined") return;
  const targets = Array.from(document.querySelectorAll<HTMLElement>(`[${BASKET_TARGET}]`));
  const target = targets.find((element) => {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden";
  });
  const start = from.getBoundingClientRect();
  const size = 18;
  const x = start.left + start.width / 2 - size / 2;
  const y = start.top + start.height / 2 - size / 2;
  const end = target?.getBoundingClientRect();
  // With nowhere visible to land (the basket bar is still on its way up), it falls to the bottom of the screen.
  const dx = end ? end.left + end.width / 2 - size / 2 - x : window.innerWidth / 2 - x;
  const dy = end ? end.top + end.height / 2 - size / 2 - y : window.innerHeight - 40 - y;
  const drop = document.createElement("span");
  drop.setAttribute("aria-hidden", "true");
  Object.assign(drop.style, {
    position: "fixed",
    left: `${x}px`,
    top: `${y}px`,
    width: `${size}px`,
    height: `${size}px`,
    borderRadius: "9999px",
    background: "var(--dan-accent)",
    boxShadow: "0 6px 16px -4px color-mix(in oklab, var(--dan-accent) 75%, transparent)",
    zIndex: "70",
    pointerEvents: "none",
  });
  document.body.appendChild(drop);
  const flight = drop.animate(
    [
      { transform: "translate(0, 0) scale(0.6)", opacity: 0.9 },
      { transform: `translate(${dx * 0.45}px, ${dy * 0.45 - Math.min(140, Math.abs(dy) * 0.5 + 40)}px) scale(1.15)`, opacity: 1, offset: 0.45 },
      { transform: `translate(${dx}px, ${dy}px) scale(0.45)`, opacity: 0.5 },
    ],
    { duration: 640, easing: "cubic-bezier(0.45, 0, 0.1, 1)" },
  );
  flight.onfinish = () => {
    drop.remove();
    target?.dispatchEvent(new CustomEvent(LANDED));
  };
  flight.oncancel = () => drop.remove();
}
