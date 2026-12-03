import { describe, expect, it } from "vitest";
import { brandLogo, brandTheme, SITE } from "./brand";

describe("the shop's colour and logo (DAN-92), in the site's own look (DAN-100)", () => {
  it("paints the site's look in the shop's colour, and in Dan's vermilion without one", () => {
    const vermilion = { preset: "custom", custom: { paper: SITE.paper, ink: SITE.ink, accent: "#b83a2e", chrome: "paper" }, typeface: "plex" };
    expect(brandTheme(null)).toEqual(vermilion);
    expect(brandTheme({ colour: null, logo: null })).toEqual(vermilion);
    const theme = brandTheme({ colour: "#1F6F4A", logo: null });
    expect(theme).toEqual({ preset: "custom", custom: { paper: "#f8f4ee", ink: "#1f1a16", accent: "#1f6f4a", chrome: "paper" }, typeface: "plex" });
  });

  it("takes only a hex colour and only a logo the cloud wrote, a demo shop's too", () => {
    expect(brandTheme({ colour: "red;}body{", logo: null }).custom.accent).toBe("#b83a2e");
    const hash = "a".repeat(64);
    expect(brandLogo({ colour: null, logo: `images/${hash}` })).toBe(`images/${hash}`);
    // The demo shops built into the site drew their own (DAN-100); since DAN-110 their logos are the cloud's.
    expect(brandLogo({ colour: null, logo: "demo/logo" })).toBeNull();
    expect(brandLogo({ colour: null, logo: "https://evil.example/x.png" })).toBeNull();
    expect(brandLogo({ colour: null, logo: "demo/../x" })).toBeNull();
    expect(brandLogo(undefined)).toBeNull();
  });
});
