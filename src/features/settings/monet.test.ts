import { describe, expect, it } from "vitest";
import {
  buildOrientalMonetPalette,
  deriveCardFallbackPrismRgb,
  harmonizeGlassTintRgb,
  hslToRgb,
  parseHexRgb,
  rgbToHsl,
} from "./monet";

describe("monet oriental palette engine", () => {
  it("converts RGB <-> HSL cleanly", () => {
    const [h, s, l] = rgbToHsl(45, 90, 61);
    const [r, g, b] = hslToRgb(h, s, l);
    expect(Math.abs(r - 45)).toBeLessThanOrEqual(2);
    expect(Math.abs(g - 90)).toBeLessThanOrEqual(2);
    expect(Math.abs(b - 61)).toBeLessThanOrEqual(2);
  });

  it("keeps light Monet paper high-luminance & restrained even for neon seeds", () => {
    const neonPink = buildOrientalMonetPalette("#ff00cc", "light");
    const [pr, pg, pb] = parseHexRgb(neonPink.paper);
    const [, ps, pl] = rgbToHsl(pr, pg, pb);
    expect(pl).toBeGreaterThanOrEqual(94);
    expect(ps).toBeLessThanOrEqual(26);

    const [ir, ig, ib] = parseHexRgb(neonPink.ink);
    const [, , il] = rgbToHsl(ir, ig, ib);
    expect(il).toBeLessThanOrEqual(16);
    expect(neonPink.accentRgb.split(",")).toHaveLength(3);
  });

  it("produces deep quiet ink surfaces for dark Monet mode", () => {
    const darkBlue = buildOrientalMonetPalette("#1d70f2", "dark");
    const [pr, pg, pb] = parseHexRgb(darkBlue.paper);
    const [, ps, pl] = rgbToHsl(pr, pg, pb);
    expect(pl).toBeLessThanOrEqual(16);
    expect(ps).toBeLessThanOrEqual(20);
  });

  it("derives valid RGB triples for cover tint and coverless fallback prism refraction", () => {
    const coverRgb = harmonizeGlassTintRgb(240, 120, 40, false);
    expect(coverRgb).toMatch(/^\d+, \d+, \d+$/);
    const fallbackRgb = deriveCardFallbackPrismRgb("note-abc", "#2d5a3d", false);
    expect(fallbackRgb).toMatch(/^\d+, \d+, \d+$/);
  });
});
