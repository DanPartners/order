import type { DemoShop } from "./common";

/**
 * A demo shop's pictures, served from this site under `/_demo/` (a path no
 * shop can have, so the shared host never takes it for one). Each demo shop
 * has its own (`DemoShop.pictures`), as each real shop's photos are its own,
 * so one demo's `demo/logo` is not another's. An item whose photo is not
 * there simply has none, as with a real shop.
 */
export function demoPhoto(demo: DemoShop, photo: string | null | undefined, size: "thumb" | "large"): string | null {
  if (!photo || !Object.hasOwn(demo.pictures, photo)) return null;
  return demo.pictures[photo][size];
}
