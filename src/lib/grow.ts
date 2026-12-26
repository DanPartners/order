import { prefersStill } from "./use-media";

/**
 * On a screen wide enough for the item's sheet to stand in the middle, it opens
 * out of the card that was pressed and closes back into it (DAN-303). It has its
 * full size before the first frame: the box alone grows, over what it holds,
 * which is never stretched. Only where the two lie on each other does the one
 * hand over to the other, so nothing is seen through it on the way.
 *
 * On a phone it rises from the foot of the screen and leaves by it (globals.css).
 */
const OPEN = 380;
/* The dim goes in the same time (`dan-dim-out`). */
const SHUT = 280;

const inPlace = () => window.matchMedia("(width >= 40rem)").matches && !prefersStill();

/** The sheet as large as the card and where it is, to grow from. None where the card is not on the screen. */
function asCard(sheet: HTMLElement, from: Element | null): Keyframe | null {
  const card = from?.isConnected ? from.getBoundingClientRect() : null;
  if (!card || card.width === 0 || card.bottom <= 0 || card.top >= window.innerHeight) return null;
  const full = sheet.getBoundingClientRect();
  const x = card.left + card.width / 2 - (full.left + full.width / 2);
  const y = card.top + card.height / 2 - (full.top + full.height / 2);
  return { width: `${card.width}px`, height: `${card.height}px`, translate: `${x}px ${y}px` };
}

/** Holds what is in the sheet at its full size while the sheet itself is smaller. */
function hold(sheet: HTMLElement, held: HTMLElement): { full: Keyframe; free: () => void } {
  const { width, height } = sheet.getBoundingClientRect();
  held.style.width = `${width}px`;
  held.style.height = `${height}px`;
  return {
    full: { width: `${width}px`, height: `${height}px`, translate: "0 0" },
    free: () => {
      held.style.width = "";
      held.style.height = "";
    },
  };
}

/** Opens the sheet out of what was pressed. `held` is all that is in it. */
export function growFrom(sheet: HTMLElement, held: HTMLElement, from: Element | null) {
  if (!inPlace()) return;
  // Its other way in is put aside first, so that it is measured where it will stand.
  sheet.dataset.grown = "true";
  const small = asCard(sheet, from);
  if (!small) return void delete sheet.dataset.grown;
  const { full, free } = hold(sheet, held);
  const growing = sheet.animate([small, full], { duration: OPEN, easing: "cubic-bezier(0.45, 0, 0.1, 1)" });
  sheet.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 80 });
  held.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, delay: 60, fill: "backwards" });
  growing.addEventListener("finish", free);
}

/** Closes it back into the card. Says so with the movement, or with nothing where it goes the other way. */
export function shrinkInto(sheet: HTMLElement, held: HTMLElement, from: Element | null): Animation | null {
  if (!inPlace() || !sheet.dataset.grown) return null;
  // Still opening: it turns round where it is, a little quicker.
  const opening = sheet.getAnimations().find((each) => each.playState === "running" && each.effect?.getTiming().duration === OPEN);
  if (opening) {
    opening.updatePlaybackRate(-OPEN / SHUT);
    return opening;
  }
  const small = asCard(sheet, from);
  if (!small) {
    delete sheet.dataset.grown;
    return null;
  }
  const { full } = hold(sheet, held);
  held.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, delay: SHUT - 180, fill: "forwards" });
  sheet.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 60, delay: SHUT - 60, fill: "forwards" });
  return sheet.animate([full, small], { duration: SHUT, easing: "cubic-bezier(0.45, 0, 0.1, 1)", fill: "forwards" });
}
