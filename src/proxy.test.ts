import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { apiOrigins, proxy, routeFor, visitedAddress } from "./proxy";

describe("security policy addresses", () => {
  it("allows the Dan cloud the site was built with, and its live channel", () => {
    expect(apiOrigins("https://cloud.dan.partners")).toEqual(["https://cloud.dan.partners", "wss://cloud.dan.partners"]);
    expect(apiOrigins("http://localhost:2290")).toEqual(["http://localhost:2290", "ws://localhost:2290"]);
  });

  it("allows no API at all when the site was built without one", () => {
    expect(apiOrigins(undefined)).toEqual([]);
    expect(apiOrigins("")).toEqual([]);
    expect(apiOrigins("  ")).toEqual([]);
    expect(apiOrigins("not an address")).toEqual([]);
    const response = proxy(new NextRequest("https://goldendragon.dan.partners/", { headers: { host: "goldendragon.dan.partners" } }));
    expect(response.headers.get("content-security-policy")).not.toContain("wss://goldendragon.dan.partners");
  });

  it("reads the visitor's address behind a proxy", () => {
    const behindProxy = visitedAddress(new Headers({ host: "front", "x-forwarded-host": "order.goldendragon.example", "x-forwarded-proto": "https" }), "http:");
    expect(behindProxy).toEqual({ secure: true, host: "order.goldendragon.example" });
    expect(visitedAddress(new Headers({ host: "localhost:3001" }), "http:")).toEqual({ secure: false, host: "localhost:3001" });
  });

  it("never takes a forged host", () => {
    for (const host of ["evil.example; script-src *", "a b", "x'y", "", "évil.example"]) {
      expect(visitedAddress(new Headers({ "x-forwarded-host": host }), "https:").host).toBeNull();
    }
  });
});

describe("the shared ordering host", () => {
  const shared = "order.dan.partners";
  const route = (path: string, host = shared, configured = "") => {
    const url = new URL(path, "https://x.example");
    return routeFor(host, url.pathname, url.search, shared, configured);
  };

  it("rewrites /<shop>/rest to /rest, keeping the query", () => {
    expect(route("/goldendragon")).toEqual({ kind: "rewrite", pathname: "/" });
    expect(route("/goldendragon/")).toEqual({ kind: "rewrite", pathname: "/" });
    expect(route("/goldendragon/checkout")).toEqual({ kind: "rewrite", pathname: "/checkout" });
    expect(route("/goldendragon/order/0123")).toEqual({ kind: "rewrite", pathname: "/order/0123" });
    // A table's card (DAN-130).
    expect(route("/goldendragon/t/k7m2x9ab")).toEqual({ kind: "rewrite", pathname: "/t/k7m2x9ab" });
  });

  it("sends the old demo QR code to /demo for collection: the table is left out, every other parameter kept", () => {
    expect(route("/?table=5")).toEqual({ kind: "redirect", to: "/demo" });
    expect(route("/?utm=qr&table=Patio%202")).toEqual({ kind: "redirect", to: "/demo?utm=qr" });
    expect(route("/?table=5&utm=a%20b&x")).toEqual({ kind: "redirect", to: "/demo?utm=a%20b&x" });
  });

  it("answers a plain / with a page for customers, who are told to add the shop's name (DAN-278)", () => {
    expect(route("/")).toEqual({ kind: "pass" });
    expect(route("/?utm=x")).toEqual({ kind: "pass" });
  });

  it("sends a shop's name typed with a capital, a space or a dot at the end on to the shop, the rest of the address kept (DAN-278)", () => {
    for (const typed of [
      "/Golden-Dragon",
      "/GOLDEN-DRAGON",
      "/golden dragon",
      "/golden%20dragon",
      "/Golden_Dragon",
      "/golden-dragon.",
      "/golden-dragon,",
      "/Golden  Dragon.,",
      "/golden-dragon%20",
    ]) {
      expect(route(typed), typed).toEqual({ kind: "redirect", to: "/golden-dragon" });
    }
    // A table's card and a table's own link keep the table.
    expect(route("/Golden-Dragon/t/K7m2x9ab")).toEqual({ kind: "redirect", to: "/golden-dragon/t/K7m2x9ab" });
    expect(route("/Golden-Dragon?t=Window%207&k=AbC")).toEqual({ kind: "redirect", to: "/golden-dragon?t=Window%207&k=AbC" });
    expect(route("/golden%20dragon/Checkout%20x?a=B.")).toEqual({ kind: "redirect", to: "/golden-dragon/Checkout%20x?a=B." });
    // An address that is right already is not sent anywhere.
    expect(route("/golden-dragon")).toEqual({ kind: "rewrite", pathname: "/" });
  });

  it("never sends a visitor off the site by the way an address is typed", () => {
    for (const odd of ["/%2F%2Fevil.example", "/%5Cevil", "/Evil%2Fx", "/%E0%A4%A", "/./%20", "/,"]) {
      const to = route(odd);
      expect(to.kind, odd).not.toBe("redirect");
    }
    expect(route("/Shop//evil.example")).toEqual({ kind: "redirect", to: "/shop//evil.example" });
  });

  it("never treats _next or files as a shop, and refuses names that are not valid", () => {
    expect(route("/_next/data/x.json")).toEqual({ kind: "pass" });
    expect(route("/robots.txt")).toEqual({ kind: "pass" });
    expect(route("/icon.svg")).toEqual({ kind: "pass" });
    expect(route("/sw.js")).toEqual({ kind: "pass" });
    expect(route("/Robots.TXT")).toEqual({ kind: "pass" });
    // The demo shops' pictures are the cloud's (DAN-110), and the Dan website takes its own from there too (DAN-115).
    expect(route("/_demo/logo.svg")).toEqual({ kind: "rewrite", pathname: "/_unknown" });
    for (const bad of ["/-x", "/-Bad", "/金龍", "/golden\u2011dragon", "/___", `/${"x".repeat(64)}`]) expect(route(bad)).toEqual({ kind: "rewrite", pathname: "/_unknown" });
    expect(route("/goldendragon/_next/static/x.js")).toEqual({ kind: "rewrite", pathname: "/_unknown" });
  });

  it("changes nothing on a shop's own address or when NEXT_PUBLIC_DAN_SHOP is set", () => {
    expect(route("/checkout", "goldendragon.dan.partners")).toEqual({ kind: "pass" });
    expect(route("/Checkout.", "goldendragon.dan.partners")).toEqual({ kind: "pass" });
    expect(route("/", "goldendragon.dan.partners")).toEqual({ kind: "pass" });
    expect(route("/?table=5", "order.goldendragon.co.uk")).toEqual({ kind: "pass" });
    expect(route("/goldendragon/checkout", shared, "goldendragon")).toEqual({ kind: "pass" });
    expect(routeFor(null, "/x", "", shared, "")).toEqual({ kind: "pass" });
  });

  it("rewrites the response and keeps the security headers and a nonce", () => {
    const make = (path: string) => new NextRequest(`https://${shared}${path}`, { headers: { host: shared } });
    const first = proxy(make("/goldendragon/checkout?table=3"));
    const second = proxy(make("/goldendragon"));
    expect(first.headers.get("x-middleware-rewrite")).toBe("https://order.dan.partners/checkout?table=3");
    expect(second.headers.get("x-middleware-rewrite")).toBe("https://order.dan.partners/");
    const policy = first.headers.get("content-security-policy") ?? "";
    expect(policy).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
    expect(policy).toContain("frame-ancestors 'none'");
    // A worker can only come from this site: its own service worker, for the notification when an order is ready (DAN-187).
    expect(policy.split("; ")).toContain("worker-src 'self'");
    expect(first.headers.get("referrer-policy")).toBe("no-referrer");
    expect(first.headers.get("x-frame-options")).toBe("DENY");
    expect(first.headers.get("x-content-type-options")).toBe("nosniff");
    const nonce = (value: string | null) => value?.match(/'nonce-([^']+)'/)?.[1];
    expect(nonce(first.headers.get("content-security-policy"))).not.toBe(nonce(second.headers.get("content-security-policy")));
    // The rewritten request carries the same nonce to the page.
    expect(first.headers.get("x-middleware-request-x-nonce")).toBe(nonce(policy));
  });

  it("redirects with the headers too", () => {
    const demo = proxy(new NextRequest(`https://${shared}/?table=5&a=b`, { headers: { host: shared } }));
    expect(demo.status).toBe(307);
    expect(demo.headers.get("location")).toBe("https://order.dan.partners/demo?a=b");
    expect(demo.headers.get("x-frame-options")).toBe("DENY");
    const typed = proxy(new NextRequest(`https://${shared}/Golden%20Dragon/t/k7m2x9ab?a=b`, { headers: { host: shared } }));
    expect(typed.status).toBe(307);
    expect(typed.headers.get("location")).toBe("https://order.dan.partners/golden-dragon/t/k7m2x9ab?a=b");
  });

  it("still allows the cloud and its live channel when the shop is in the path", () => {
    expect(apiOrigins("https://cloud.dan.partners")).toEqual(["https://cloud.dan.partners", "wss://cloud.dan.partners"]);
    const response = proxy(new NextRequest(`https://${shared}/goldendragon`, { headers: { host: shared } }));
    const policy = response.headers.get("content-security-policy") ?? "";
    expect(policy).toContain("https://api.stripe.com");
    // Stripe's wallet buttons and frames on its other origins (DAN-101), and the phone's wallet sheet from them.
    expect(policy).toMatch(/frame-src https: https:\/\/js\.stripe\.com https:\/\/\*\.js\.stripe\.com https:\/\/hooks\.stripe\.com/);
    // Link, in Stripe's payment form (DAN-242): its sign-in, its calls and its pictures, and never its scripts.
    const of = (name: string) => policy.split("; ").find((rule) => rule.startsWith(`${name} `)) ?? "";
    for (const rule of ["frame-src", "connect-src"]) expect(of(rule), rule).toContain("https://link.com https://*.link.com");
    expect(of("img-src")).toContain("https://*.link.com");
    expect(of("script-src")).not.toContain("link.com");
    expect(response.headers.get("permissions-policy")).toContain('payment=(self "https://js.stripe.com" "https://*.js.stripe.com"');
  });

  it("lets Square's card form in, with its wallets and the bank's check, and no other script (DAN-243)", () => {
    const response = proxy(new NextRequest(`https://${shared}/goldendragon`, { headers: { host: shared } }));
    const rule = (name: string) => (response.headers.get("content-security-policy") ?? "").split("; ").find((part) => part.startsWith(`${name} `)) ?? "";
    for (const host of ["https://web.squarecdn.com", "https://sandbox.web.squarecdn.com"]) {
      for (const name of ["script-src", "style-src", "img-src", "connect-src"]) expect(rule(name)).toContain(host);
      expect(response.headers.get("permissions-policy")).toContain(`"${host}"`);
    }
    expect(rule("connect-src")).toContain("https://pci-connect.squareup.com https://pci-connect.squareupsandbox.com");
    expect(rule("font-src")).toContain("https://square-fonts-production-f.squarecdn.com https://cash-f.squarecdn.com");
    expect(rule("form-action")).toBe("form-action 'self' https:");
    // Scripts stay as strict as they were: named, and with this request's nonce.
    expect(rule("script-src")).toMatch(/'nonce-[^']+' 'strict-dynamic'/);
    expect(rule("script-src")).not.toMatch(/ https:( |$)|unsafe-inline/);
    expect(rule("frame-ancestors")).toBe("frame-ancestors 'none'");
  });
});
