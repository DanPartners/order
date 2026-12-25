/**
 * Where this visit is, and so which shop it is for (DAN-45).
 *
 * - **Path mode.** On the shared ordering host (`NEXT_PUBLIC_DAN_ORDER_HOST`,
 *   `order.dan.partners`) the shop is the first path segment:
 *   `https://order.dan.partners/goldendragon/checkout`. The proxy rewrites that
 *   to `/checkout`, so the pages never see the prefix, and every link made here
 *   puts it back (`sitePath`).
 * - **Host mode.** On `<shop>.dan.partners` or a shop's own domain the shop is
 *   the host name and there is no prefix. `NEXT_PUBLIC_DAN_SHOP` (local work)
 *   always wins and also means host mode.
 */

/** Dan's own website. */
export const DAN_SITE = "https://dan.partners";

/** Dan's notice on personal information (DAN-286), in the reader's own language: `#order` is a customer's part, `#demo` a demo visitor's. */
export const DAN_NOTICE = "https://www.dan.partners/privacy/";

/** Where anyone can write to Dan. */
export const DAN_EMAIL = "hello@dan.partners";

/** The shared ordering host when none is configured. */
export const DEFAULT_ORDER_HOST = "order.dan.partners";

/** A shop's address name in a path: lowercase letters, digits and hyphens, not starting or ending with a hyphen. */
export const SHOP_SEGMENT = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * A shop's address name as a person types it from a leaflet or a friend's message (DAN-278), the way it is written:
 * small letters, a hyphen for a space or an underscore, and no dot or comma at the end. `segment` is as it stands in the
 * address, so a space is still "%20". What this gives may still be no address name.
 */
export function asWritten(segment: string): string {
  let typed: string;
  try {
    typed = decodeURIComponent(segment);
  } catch {
    return segment;
  }
  return typed
    .replace(/[\s.,]+$/, "")
    .replace(/[\s_]+/g, "-")
    .toLowerCase();
}

/** A shop named by its host (or by `NEXT_PUBLIC_DAN_SHOP`): a plain host name. */
export const SHOP_HOST = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/;

/** The shared ordering host, lowercase, with its port if one is given. */
export function orderHost(configured: string | undefined = process.env.NEXT_PUBLIC_DAN_ORDER_HOST): string {
  return (configured?.trim() || DEFAULT_ORDER_HOST).toLowerCase();
}

/** The shop named by a path's first segment, or null if it is not a valid address name. */
export function pathShop(pathname: string | undefined): string | null {
  const segment = (pathname ?? "").split("/")[1] ?? "";
  return SHOP_SEGMENT.test(segment) ? segment : null;
}

export type Place = {
  /** True on the shared ordering host, where the shop is in the path. */
  path: boolean;
  shop: string | null;
};

export type Where = {
  /** `NEXT_PUBLIC_DAN_SHOP`. */
  configured?: string;
  /** The address bar's host, with its port if it has one. */
  host?: string;
  pathname?: string;
  /** The shared ordering host. */
  shared?: string;
};

const here = () => (typeof window === "undefined" ? undefined : window.location);

export function placeOf(where: Where = {}): Place {
  const configured = "configured" in where ? where.configured : process.env.NEXT_PUBLIC_DAN_SHOP;
  const host = ("host" in where ? where.host : here()?.host)?.trim().toLowerCase() ?? "";
  const pathname = "pathname" in where ? where.pathname : here()?.pathname;
  const named = configured?.trim().toLowerCase();
  if (named) return { path: false, shop: SHOP_HOST.test(named) && !named.includes("..") ? named : null };
  if (host && host === orderHost(where.shared)) return { path: true, shop: pathShop(pathname) };
  const hostname = host.replace(/:\d{1,5}$/, "");
  return { path: false, shop: SHOP_HOST.test(hostname) && !hostname.includes("..") ? hostname : null };
}

/** What goes before every in-site address: `/goldendragon` in path mode, nothing otherwise. */
export function prefixOf(place: Place): string {
  return place.path && place.shop ? `/${place.shop}` : "";
}

/** Puts the shop's prefix on an in-site address (`/checkout`, `/order/<token>`, `/?table=3`). */
export function withPrefix(prefix: string, path: string): string {
  if (!prefix) return path;
  if (path === "/") return prefix;
  if (path.startsWith("/?") || path.startsWith("/#")) return prefix + path.slice(1);
  return prefix + path;
}

/** An in-site address for this visit, for event handlers (`router.push(sitePath("/checkout"))`). */
export function sitePath(path: string, place: Place = placeOf()): string {
  return withPrefix(prefixOf(place), path);
}

/** A storage key for this shop, so shops sharing one browser origin keep their own. */
export function shopKey(base: string, place: Place = placeOf()): string {
  return `${base}:${place.shop ?? ""}`;
}

/**
 * The shop's address name, as the dashboard takes it in `?demo=` (DAN-111):
 * the path's shop on the shared host, the shop itself when it is a plain
 * name (`NEXT_PUBLIC_DAN_SHOP=demo`), or `<name>` on `<name>.<the shared
 * host's domain>`. Null on a shop's own domain: the site cannot tell its
 * address name from there.
 */
export function addressNameOf(place: Place, shared: string = orderHost()): string | null {
  const shop = place.shop;
  if (!shop) return null;
  if (SHOP_SEGMENT.test(shop)) return shop;
  if (place.path) return null;
  const domain = shared.replace(/:\d{1,5}$/, "").split(".").slice(1).join(".");
  if (!domain.includes(".") || !shop.endsWith(`.${domain}`)) return null;
  const name = shop.slice(0, -domain.length - 1);
  return SHOP_SEGMENT.test(name) ? name : null;
}

/** The shop dashboard's address (`NEXT_PUBLIC_DAN_DASHBOARD_URL`, default `https://online.dan.partners`), with no slash at the end. */
export function dashboardBase(configured: string | undefined = process.env.NEXT_PUBLIC_DAN_DASHBOARD_URL): string {
  return (configured?.trim() || "https://online.dan.partners").replace(/\/+$/, "");
}

/** A demo shop's board in the dashboard, opened as that demo's visitor (DAN-111). */
export function demoDashboardUrl(addressName: string, base: string = dashboardBase()): string {
  return `${base}/shop/orders?demo=${encodeURIComponent(addressName)}`;
}
