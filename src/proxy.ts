import { NextResponse, type NextRequest } from "next/server";
import { STRIPE_FRAMES } from "./lib/frames";
import { asWritten, orderHost, SHOP_SEGMENT } from "./lib/site";

/**
 * Security headers for every page, with a fresh nonce per request so that the
 * only scripts that can run are this site's own, and Stripe's or Square's
 * card form.
 *
 * - Scripts: only those carrying this request's nonce, and what they load (Stripe.js, Square's, Google Pay's).
 * - Connections: this site, the Dan cloud (HTTPS and its live WebSocket), Stripe, Square and Google Pay.
 * - Frames: a card form and the bank's check behind it, narrowed to Stripe's on a shop that is not on Square
 *   (`lib/frames.ts`). Nobody may frame this site.
 * - Workers: this site's own service worker only.
 * - No referrer is sent, so an order's private link never leaks to another site.
 */
/** The address the visitor used, as the host (or a proxy in front of it) passes it on. Only a plain host[:port] is accepted, so nothing can be slipped into the policy. */
export function visitedAddress(headers: Headers, fallbackProtocol: string): { secure: boolean; host: string | null } {
  const first = (value: string | null) => value?.split(",")[0]?.trim().toLowerCase() ?? "";
  const host = first(headers.get("x-forwarded-host")) || first(headers.get("host"));
  const protocol = first(headers.get("x-forwarded-proto")) || fallbackProtocol.replace(/:$/, "");
  return {
    secure: protocol === "https",
    host: /^[a-z0-9.-]{1,253}(:\d{1,5})?$/.test(host) ? host : null,
  };
}

/** The Dan cloud's address and its live channel. None when the site was built without it: it then calls nothing. */
export function apiOrigins(configured: string | undefined): string[] {
  const raw = configured?.trim();
  if (!raw) return [];
  try {
    const url = new URL(raw);
    const ws = url.protocol === "https:" ? "wss:" : "ws:";
    return [url.origin, `${ws}//${url.host}`];
  } catch {
    return [];
  }
}

/**
 * What Square's card form and its wallets need (DAN-98, DAN-243): Square's own
 * list, for its test system and the real one, as the shop's cloud says which;
 * and Google's for its button and sheet.
 */
const SQUARE = {
  scripts: "https://web.squarecdn.com https://sandbox.web.squarecdn.com",
  connect:
    "https://web.squarecdn.com https://sandbox.web.squarecdn.com https://pci-connect.squareup.com https://pci-connect.squareupsandbox.com https://o160250.ingest.sentry.io https://pay.google.com https://google.com/pay https://www.google.com/pay",
  fonts: "https://square-fonts-production-f.squarecdn.com https://cash-f.squarecdn.com https://d1g145x70srn7h.cloudfront.net",
};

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
 * - `/` alone is the page that tells a customer to add the shop's name (DAN-278).
 * - A shop's name typed with a capital, a space, an underscore, or a dot or comma at the end goes on to the name as it is
 *   written, with the rest of the path and the query as they came, so a table's link keeps its table (DAN-278).
 * - `_next` and anything else with a dot (a file) is never a shop.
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
    return new URLSearchParams(search).has("table") ? { kind: "redirect", to: `/demo${withoutTable(search)}` } : { kind: "pass" };
  }
  const [, segment = "", ...rest] = pathname.split("/");
  if (segment === "_next") return { kind: "pass" };
  const name = asWritten(segment);
  if (name !== segment && SHOP_SEGMENT.test(name)) return { kind: "redirect", to: `/${[name, ...rest].join("/")}${search}` };
  if (segment.includes(".")) return { kind: "pass" };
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
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://js.stripe.com https://*.js.stripe.com ${SQUARE.scripts} https://pay.google.com${dev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' 'unsafe-inline' ${SQUARE.scripts}`,
    // Dish photos and the shop's logo come from the Dan cloud; the card forms bring their own icons.
    `img-src 'self' data: blob: ${apiOrigins(process.env.NEXT_PUBLIC_DAN_CLOUD_URL).filter((origin) => origin.startsWith("http")).join(" ")} https://*.stripe.com https://*.link.com ${SQUARE.scripts} https://www.gstatic.com`,
    `font-src 'self' ${SQUARE.fonts}`,
    `connect-src 'self' ${apiOrigins(process.env.NEXT_PUBLIC_DAN_CLOUD_URL).join(" ")} https://api.stripe.com https://*.stripe.com https://link.com https://*.link.com ${SQUARE.connect}${dev ? " ws:" : ""}`,
    // Stripe's payment form and its wallet buttons (Apple Pay, Google Pay, DAN-101), a bank's 3-D Secure check, and Link,
    // Stripe's own fast checkout, which signs the customer in from its own address (DAN-242, Stripe's security guide).
    // Square's script opens a bank's check on this page from whichever bank it is (DAN-243): narrowed on every other
    // shop, see lib/frames.ts.
    `frame-src https: ${STRIPE_FRAMES}`,
    // The site's own service worker (public/sw.js), for the notification when an order is ready (DAN-187).
    // Named, so a worker can only ever come from this site: left out, a worker falls back to the scripts' rule,
    // where 'strict-dynamic' lets a running script start one from anywhere, and browsers have not always agreed on that.
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    // Square's script sends the bank's check a form too.
    "form-action 'self' https:",
    "frame-ancestors 'none'",
    // Only when the visitor came over HTTPS: a local `next start` may be opened over plain HTTP to test it.
    ...(!dev && visited.secure ? ["upgrade-insecure-requests"] : []),
  ].join("; ");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", policy);
  const action = routeFor(visited.host, request.nextUrl.pathname, request.nextUrl.search);
  let response: NextResponse;
  if (action.kind === "redirect") {
    // Relative, so it stays on the address the visitor used.
    response = NextResponse.redirect(new URL(action.to, request.nextUrl), 307);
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
  // The phone's wallet sheet is opened from Stripe's, Square's or Google's frames, wherever they serve them (DAN-101, DAN-243).
  response.headers.set("Permissions-Policy", 'camera=(), microphone=(), geolocation=(), payment=(self "https://js.stripe.com" "https://*.js.stripe.com" "https://web.squarecdn.com" "https://sandbox.web.squarecdn.com" "https://pay.google.com")');
  return response;
}

export const config = {
  // A page fetched ahead comes through here too (DAN-276): on the shared ordering host only this takes the shop's name
  // off the path, so a prefetch that skipped it was answered "not found".
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"],
};
