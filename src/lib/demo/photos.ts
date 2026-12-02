/**
 * The demo shop's pictures, served from this site under `/_demo/` (a path no
 * shop can have, so the shared host never takes it for one). An item whose
 * photo is not here simply has none, as with a real shop.
 *
 * The item photos are crops of the takoyaki menu Ryan shared (RK, 2 Dec 2026,
 * DAN-101): the food only, without the menu's printed names and prices. The
 * source is small, so each is about 340px wide; the menu's cards show them
 * at about that size.
 */
const items = Object.fromEntries(
  [1, 2, 3, 4, 5, 6, 7, 8, 9].map((number) => [`demo/takoyaki-${number}`, { thumb: `/_demo/takoyaki-${number}.webp`, large: `/_demo/takoyaki-${number}.webp` }]),
);

const PHOTOS: Record<string, { thumb: string; large: string }> = {
  "demo/logo": { thumb: "/_demo/logo.svg", large: "/_demo/logo.svg" },
  ...items,
};

/** A demo photo's address, or null when the demo has no such picture. */
export function demoPhoto(photo: string | null | undefined, size: "thumb" | "large"): string | null {
  if (!photo) return null;
  return PHOTOS[photo]?.[size] ?? null;
}
