import { NextResponse, type NextRequest } from "next/server";
import { orderHost, SHOP_SEGMENT } from "./lib/site";

/**
 * Security headers for every page, with a fresh nonce per request so that the
 * only scripts that can run are this site's own and Stripe's card form.
 *
 * - Scripts: only those carrying this request's nonce, and what they load (Stripe.js).
 * - Connections: this site, this shop's API (HTTPS and its live WebSocket), and Stripe.
 *   On the shop's machine the API shares this site's address, so that is its
 *   own address and its WebSocket.
 * - Frames: Stripe's card form only. Nobody may frame this site.
 * - No referrer is sent, so an order's private link never leaks to another site.
 */
/** The address the visitor used, as the shop's web front passes it on. Only a plain host[:port] is accepted, so nothing can be slipped into the policy. */
export function visitedAddress(headers: Headers, fallbackProtocol: string): { secure: boolean; host: string | null } {
  const first = (value: string | null) => value?.split(",")[0]?.trim().toLowerCase() ?? "";
  const host = first(headers.get("x-forwarded-host")) || first(headers.get("host"));
  const protocol = first(headers.get("x-forwarded-proto")) || fallbackProtocol.replace(/:$/, "");
  return {
    secure: protocol === "https",
    host: /^[a-z0-9.-]{1,253}(:\d{1,5})?$/.test(host) ? host : null,
  };
}

export function apiOrigins(configured: string | undefined, visited: { secure: boolean; host: string | null }): string[] {
  const raw = configured?.trim();
  if (!raw) {
    // Same address as this site: 'self' covers the HTTPS calls; name the WebSocket too, for older
    // browsers. The secure one always, in case a proxy on the way did not say the visit was HTTPS.
    if (!visited.host) return [];
    return visited.secure ? [`wss://${visited.host}`] : [`wss://${visited.host}`, `ws://${visited.host}`];
  }
  try {
    const url = new URL(raw);
    const ws = url.protocol === "https:" ? "wss:" : "ws:";
    return [url.origin, `${ws}//${url.host}`];
  } catch {
    return [];
  }
}

/** Where the shared ordering host sends a visitor with no shop in the address. */
export const HOME_ADDRESS = "https://dan.partners";

/** A path no page has, so the app answers it with its not-found page. */
const NOT_FOUND_PATH = "/_unknown";

export type Route = { kind: "pass" } | { kind: "rewrite"; pathname: string } | { kind: "redirect"; to: string };

/** The query with every `table` left out, the rest exactly as given. */
function withoutTable(search: string): string {
  const kept = search
    .replace(/^\?/, "")
    .split("&")
    .filter((part) => part && !new URLSearchParams(part).has("table"));
  return kept.length ? `?${kept.join("&")}` : "";
}

/**
 * What to do with a request. Only the shared ordering host (`order.dan.partners`)
 * is special: the shop is the first path segment, and the pages are served
 * without it (`/goldendragon/checkout` is the page `/checkout`). Everywhere
 * else, and whenever `NEXT_PUBLIC_DAN_SHOP` is set, nothing changes.
 *
 * - `/` with `?table=` is the website's old demo QR code: it goes to `/demo` without
 *   the table, since the demo takes collection orders only. Any other part of the query is kept.
 * - `/` alone goes to the Dan website.
 * - `_next`, `_demo` (the demo shop's own pictures, DAN-100) and anything with a dot (a file) is never a shop.
 * - Any other first segment that is not a valid address name, or a rewrite into `_next`, is not found.
 */
export function routeFor(
  host: string | null,
  pathname: string,
  search: string,
  shared: string = orderHost(),
  configuredShop: string | undefined = process.env.NEXT_PUBLIC_DAN_SHOP,
): Route {
  if (configuredShop?.trim() || !host || host !== shared) return { kind: "pass" };
  if (pathname === "/") {
    return new URLSearchParams(search).has("table") ? { kind: "redirect", to: `/demo${withoutTable(search)}` } : { kind: "redirect", to: HOME_ADDRESS };
  }
  const [, segment = "", ...rest] = pathname.split("/");
  if (segment === "_next" || segment === "_demo" || segment.includes(".")) return { kind: "pass" };
  if (!SHOP_SEGMENT.test(segment)) return { kind: "rewrite", pathname: NOT_FOUND_PATH };
  const inside = `/${rest.join("/")}`;
  if (inside.split("/")[1] === "_next") return { kind: "rewrite", pathname: NOT_FOUND_PATH };
  return { kind: "rewrite", pathname: inside };
}

export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const dev = process.env.NODE_ENV === "development";
  const visited = visitedAddress(request.headers, request.nextUrl.protocol);
  const policy = [
    "default-src 'self'",
    // Stripe.js, and the frames it may start on its own other origins (Stripe's security guide).
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://js.stripe.com https://*.js.stripe.com${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    // Dish photos come from the shop's API address (the same address, unless set apart for development).
    `img-src 'self' data: blob: ${apiOrigins(process.env.NEXT_PUBLIC_DAN_CLOUD_URL, visited).filter((origin) => origin.startsWith("http")).join(" ")} https://*.stripe.com`,
    "font-src 'self'",
    `connect-src 'self' ${apiOrigins(process.env.NEXT_PUBLIC_DAN_CLOUD_URL, visited).join(" ")} https://api.stripe.com https://*.stripe.com${dev ? " ws:" : ""}`,
    // Stripe's card form and its wallet buttons (Apple Pay, Google Pay, DAN-101), and a bank's 3-D Secure check.
    "frame-src https://js.stripe.com https://*.js.stripe.com https://hooks.stripe.com",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    // Only when the visitor came over HTTPS: on the shop's own network the site may be opened over plain HTTP to test it.
    ...(!dev && visited.secure ? ["upgrade-insecure-requests"] : []),
  ].join("; ");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", policy);
  const action = routeFor(visited.host, request.nextUrl.pathname, request.nextUrl.search);
  let response: NextResponse;
  if (action.kind === "redirect") {
    // Relative, so it stays on the address the visitor used; the Dan website is absolute.
    response = NextResponse.redirect(action.to.startsWith("/") ? new URL(action.to, request.nextUrl) : action.to, 307);
  } else if (action.kind === "rewrite") {
    const target = request.nextUrl.clone();
    target.pathname = action.pathname;
    response = NextResponse.rewrite(target, { request: { headers: requestHeaders } });
  } else {
    response = NextResponse.next({ request: { headers: requestHeaders } });
  }
  response.headers.set("Content-Security-Policy", policy);
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  // The phone's wallet sheet is opened from Stripe's frames, wherever Stripe serves them (DAN-101).
  response.headers.set("Permissions-Policy", 'camera=(), microphone=(), geolocation=(), payment=(self "https://js.stripe.com" "https://*.js.stripe.com")');
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!_next/static|_next/image|_demo/|favicon.ico|icon.svg).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
