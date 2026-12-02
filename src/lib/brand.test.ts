import { describe, expect, it } from "vitest";
import { brandLogo, brandTheme } from "./brand";
import { DEFAULT_THEME } from "./theme";

describe("the shop's colour and logo (DAN-92)", () => {
  it("paints in Dan's look with the shop's colour, and in Dan's own without one", () => {
    expect(brandTheme(null)).toEqual(DEFAULT_THEME);
    expect(brandTheme({ colour: null, logo: null })).toEqual(DEFAULT_THEME);
    const theme = brandTheme({ colour: "#1F6F4A", logo: null });
    expect(theme).toEqual({ preset: "custom", custom: { paper: "#f5eedc", ink: "#1b1916", accent: "#1f6f4a", chrome: "paper" }, typeface: "plex" });
  });

  it("takes only a hex colour and only a logo the cloud wrote", () => {
    expect(brandTheme({ colour: "red;}body{", logo: null })).toEqual(DEFAULT_THEME);
    const hash = "a".repeat(64);
    expect(brandLogo({ colour: null, logo: `images/${hash}` })).toBe(`images/${hash}`);
    expect(brandLogo({ colour: null, logo: "https://evil.example/x.png" })).toBeNull();
    expect(brandLogo(undefined)).toBeNull();
  });
});
