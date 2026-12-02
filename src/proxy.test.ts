import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { HOME_ADDRESS, apiOrigins, proxy, routeFor, visitedAddress } from "./proxy";

describe("security policy addresses", () => {
  it("allows the site's own live channel when the API shares its address", () => {
    const behindTunnel = visitedAddress(new Headers({ host: "front", "x-forwarded-host": "order.goldendragon.example", "x-forwarded-proto": "https" }), "http:");
    expect(behindTunnel).toEqual({ secure: true, host: "order.goldendragon.example" });
    expect(apiOrigins(undefined, behindTunnel)).toEqual(["wss://order.goldendragon.example"]);
    const onTheShopNetwork = visitedAddress(new Headers({ host: "192.168.1.20:8080" }), "http:");
    expect(apiOrigins("", onTheShopNetwork)).toEqual(["wss://192.168.1.20:8080", "ws://192.168.1.20:8080"]);
  });

  it("uses a configured API address instead", () => {
    const visited = visitedAddress(new Headers({ host: "order.goldendragon.example" }), "https:");
    expect(apiOrigins("https://api.goldendragon.example", visited)).toEqual(["https://api.goldendragon.example", "wss://api.goldendragon.example"]);
  });

  it("never lets a forged host into the policy", () => {
    for (const host of ["evil.example; script-src *", "a b", "x'y", "", "évil.example"]) {
      const visited = visitedAddress(new Headers({ "x-forwarded-host": host }), "https:");
      expect(apiOrigins(undefined, visited).join(" ")).not.toMatch(/[;'\s]/);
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
  });

  it("sends the old demo QR code to /demo for collection: the table is left out, every other parameter kept", () => {
    expect(route("/?table=5")).toEqual({ kind: "redirect", to: "/demo" });
    expect(route("/?utm=qr&table=Patio%202")).toEqual({ kind: "redirect", to: "/demo?utm=qr" });
    expect(route("/?table=5&utm=a%20b&x")).toEqual({ kind: "redirect", to: "/demo?utm=a%20b&x" });
  });

  it("sends a plain / to the Dan website", () => {
    expect(route("/")).toEqual({ kind: "redirect", to: HOME_ADDRESS });
    expect(route("/?utm=x")).toEqual({ kind: "redirect", to: "https://dan.partners" });
  });

  it("never treats _next or files as a shop, and refuses names that are not valid", () => {
    expect(route("/_next/data/x.json")).toEqual({ kind: "pass" });
    expect(route("/robots.txt")).toEqual({ kind: "pass" });
    expect(route("/icon.svg")).toEqual({ kind: "pass" });
    // The demo shop's own pictures (DAN-100): `_demo` can never be a shop's name.
    expect(route("/_demo/logo.svg")).toEqual({ kind: "pass" });
    for (const bad of ["/Bad", "/under_score", "/-x", "/Bad%20x"]) expect(route(bad)).toEqual({ kind: "rewrite", pathname: "/_unknown" });
    expect(route("/goldendragon/_next/static/x.js")).toEqual({ kind: "rewrite", pathname: "/_unknown" });
  });

  it("changes nothing on a shop's own address or when NEXT_PUBLIC_DAN_SHOP is set", () => {
    expect(route("/checkout", "goldendragon.dan.partners")).toEqual({ kind: "pass" });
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
    const home = proxy(new NextRequest(`https://${shared}/`, { headers: { host: shared } }));
    expect(home.status).toBe(307);
    expect(home.headers.get("location")).toBe("https://dan.partners/");
  });

  it("still allows the cloud and its live channel when the shop is in the path", () => {
    const visited = visitedAddress(new Headers({ host: shared }), "https:");
    expect(apiOrigins("https://cloud.dan.partners", visited)).toEqual(["https://cloud.dan.partners", "wss://cloud.dan.partners"]);
    const response = proxy(new NextRequest(`https://${shared}/goldendragon`, { headers: { host: shared } }));
    const policy = response.headers.get("content-security-policy") ?? "";
    expect(policy).toContain("https://api.stripe.com");
    // Stripe's wallet buttons and frames on its other origins (DAN-101), and the phone's wallet sheet from them.
    expect(policy).toMatch(/frame-src https:\/\/js\.stripe\.com https:\/\/\*\.js\.stripe\.com https:\/\/hooks\.stripe\.com/);
    expect(response.headers.get("permissions-policy")).toContain('payment=(self "https://js.stripe.com" "https://*.js.stripe.com")');
  });
});
