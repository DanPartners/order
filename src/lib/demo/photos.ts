/**
 * The demo shop's pictures, served from this site under `/_demo/` (a path no
 * shop can have, so the shared host never takes it for one). An item whose
 * photo is not here simply has none, as with a real shop.
 */
const PHOTOS: Record<string, { thumb: string; large: string }> = {
  "demo/logo": { thumb: "/_demo/logo.svg", large: "/_demo/logo.svg" },
};

/** A demo photo's address, or null when the demo has no such picture. */
export function demoPhoto(photo: string | null | undefined, size: "thumb" | "large"): string | null {
  if (!photo) return null;
  return PHOTOS[photo]?.[size] ?? null;
}
