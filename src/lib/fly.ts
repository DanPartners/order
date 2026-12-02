"use client";

import { prefersStill } from "./use-media";

/** Where something added flies to: the basket bar, or the order beside the menu. The visible one is used. */
export const BASKET_TARGET = "data-basket-target";
/** Said by the basket when something has landed in it. */
export const LANDED = "dan:landed";

/**
 * The item passes to the bill (DAN-100, DAN-101): its picture (or its number,
 * or a drop of the shop's colour) flies from what was tapped into the bill,
 * so the eye follows it to where it went. Decoration only: the bill has
 * already changed, and with reduced motion nothing flies.
 */
export function flyToBasket(from: Element | null, what: { image?: string | null; label?: string } = {}) {
  if (!from || prefersStill() || typeof document === "undefined") return;
  const targets = Array.from(document.querySelectorAll<HTMLElement>(`[${BASKET_TARGET}]`));
  const target = targets.find((element) => {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden";
  });
  const start = from.getBoundingClientRect();
  // The item itself, small, where there is a picture or a number to carry (DAN-101); otherwise a drop of colour.
  const carried = Boolean(what.image || what.label);
  const size = carried ? 44 : 18;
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
    borderRadius: carried ? "0.75rem" : "9999px",
    background: what.image ? `center / cover no-repeat url("${what.image.replace(/["\\]/g, "")}")` : "var(--dan-accent)",
    color: "var(--dan-on-accent)",
    display: "grid",
    placeItems: "center",
    font: "700 1rem var(--font-display)",
    border: carried ? "2px solid #fff" : "0",
    boxShadow: "0 10px 24px -8px color-mix(in oklab, var(--dan-ink) 55%, transparent)",
    zIndex: "70",
    pointerEvents: "none",
  });
  if (!what.image && what.label) drop.textContent = what.label;
  document.body.appendChild(drop);
  const flight = drop.animate(
    [
      { transform: "translate(0, 0) scale(0.6) rotate(0deg)", opacity: 0.9 },
      { transform: `translate(${dx * 0.45}px, ${dy * 0.45 - Math.min(140, Math.abs(dy) * 0.5 + 40)}px) scale(1.1) rotate(${carried ? -8 : 0}deg)`, opacity: 1, offset: 0.45 },
      { transform: `translate(${dx}px, ${dy}px) scale(${carried ? 0.3 : 0.45}) rotate(${carried ? 6 : 0}deg)`, opacity: 0.6 },
    ],
    { duration: carried ? 720 : 640, easing: "cubic-bezier(0.45, 0, 0.1, 1)" },
  );
  flight.onfinish = () => {
    drop.remove();
    target?.dispatchEvent(new CustomEvent(LANDED));
  };
  flight.oncancel = () => drop.remove();
}
