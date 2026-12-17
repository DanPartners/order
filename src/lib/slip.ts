/**
 * The paid bill leaving (DAN-114), as on the website's demo: the slip goes up
 * and away with the order's own page already under it, so the menu is never
 * seen again on the way and no frame is blank.
 *
 * The bill belongs to the menu's page, which the order's page replaces. So
 * what leaves is a copy of it, held over both: made where the bill stands,
 * kept while the page under it changes, and lifted once the order's page is
 * there. The copy is a picture: nothing in it can be pressed or read out, and
 * nothing in it moves but the whole of it. The bill itself, and the dim
 * behind it on a phone, are hidden from the moment the copy is up.
 */

/** What a copy must not carry: names the page's own parts answer to. */
const NAMES = ["id", "name", "for", "form", "data-testid", "aria-labelledby", "aria-controls", "aria-describedby"];

/** The order's page marks itself with this once it is on the page. */
export const ORDER_PAGE = "data-order-page";

/** A page change in flight (the pages slide under the bar): the slip waits for it to land. */
function pageMoving(): boolean {
  try {
    return document.getAnimations().some((animation) => (animation.effect as KeyframeEffect | null)?.pseudoElement?.startsWith("::view-transition"));
  } catch {
    return false;
  }
}

/** Lifts `slip` off the page. `dim`: the dim behind it, where it has one. Call it just before going to the order's page. */
export function liftSlip(slip: HTMLElement, dim: HTMLElement | null) {
  const box = slip.getBoundingClientRect();
  const holder = document.createElement("div");
  holder.className = "slip-away";
  holder.inert = true;
  holder.setAttribute("aria-hidden", "true");
  if (dim) {
    const shade = document.createElement("div");
    shade.className = "slip-dim";
    holder.append(shade);
  }
  const paper = document.createElement("div");
  paper.className = "slip-paper";
  Object.assign(paper.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`, filter: getComputedStyle(slip).filter });
  for (const child of Array.from(slip.children)) paper.append(child.cloneNode(true));
  for (const element of Array.from(paper.querySelectorAll("*"))) for (const name of NAMES) element.removeAttribute(name);
  holder.append(paper);
  document.body.append(holder);
  slip.style.visibility = "hidden";
  if (dim) dim.style.visibility = "hidden";

  const from = performance.now();
  let seen = 0;
  const lift = () => {
    const gone = () => holder.remove();
    paper.addEventListener("transitionend", (event) => {
      if (event.target === paper && event.propertyName === "transform") gone();
    });
    window.setTimeout(gone, 1400);
    holder.dataset.go = "";
  };
  const wait = () => {
    const now = performance.now();
    // The order's page is there, and has been for a moment (its arrival has started): up it goes. A page that never comes does not keep the slip.
    if (!seen && document.querySelector(`[${ORDER_PAGE}]`)) seen = now;
    if ((seen && now - seen > 90 && !pageMoving()) || now - from > 3000) lift();
    else window.requestAnimationFrame(wait);
  };
  window.requestAnimationFrame(wait);
}
