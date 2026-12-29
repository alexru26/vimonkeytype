import { describe, expect, it } from "vitest";
import { MUTED_SHARES, PALETTES, type ColorName } from "./palettes";

type Rgb = readonly [number, number, number];

/** `share` percent of `a` painted over `b`, blended in sRGB as browsers do. */
function tint(a: string, b: string, share: number): Rgb {
  const [r = 0, g = 0, blue = 0] = [1, 3, 5].map((i) => {
    const [over = 0, under = 0] = [a, b].map(
      (hex) => parseInt(hex.slice(i, i + 2), 16) / 255,
    );
    const c = (over * share + under * (100 - share)) / 100;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return [r, g, blue];
}

function linear(hex: string): Rgb {
  return tint(hex, hex, 100);
}

function luminance([r, g, b]: Rgb): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio. */
function contrast(a: Rgb, b: Rgb): number {
  const [low = 0, high = 0] = [luminance(a), luminance(b)].sort(
    (x, y) => x - y,
  );
  return (high + 0.05) / (low + 0.05);
}

/** `share` percent of `a` over `b`, mixed in Oklab as CSS does. */
function mix(a: Rgb, b: Rgb, share: number): Rgb {
  const lab = ([r, g, b]: Rgb): Rgb => {
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
  };
  const [x, y] = [lab(a), lab(b)];
  const [L = 0, A = 0, B = 0] = [0, 1, 2].map(
    (i) => ((x[i] ?? 0) * share + (y[i] ?? 0) * (100 - share)) / 100,
  );
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

describe.each(PALETTES.map((p) => [p.name, p] as const))("%s", (_, palette) => {
  it.each([
    ["light", 0],
    ["dark", 1],
  ] as const)("can be read when %s", (_, at) => {
    const color = (name: ColorName) => linear(palette.colors[name][at]);
    const tinted = (name: ColorName, share: number) =>
      tint(palette.colors[name][at], palette.colors.bg[at], share);
    const [fg, bg, panel] = [color("fg"), color("bg"), color("accent-bg")];
    const muted = mix(fg, bg, MUTED_SHARES[at]);
    const ratios: Record<string, number> = {};
    const check = (name: string, a: Rgb, b: Rgb, least: number): void => {
      const ratio = contrast(a, b);
      if (ratio < least) ratios[name] = Math.round(ratio * 100) / 100;
    };
    // Text needs 4.5 to 1 (WCAG AA).
    check("text", fg, bg, 4.5);
    check("text on a panel", fg, panel, 4.5);
    check("muted text", muted, bg, 4.5);
    check("muted text on a panel", muted, panel, 4.5);
    check("link", color("link"), bg, 4.5);
    check("link on a panel", color("link"), panel, 4.5);
    check("text on a link button", bg, color("link"), 4.5);
    check("error", color("error"), bg, 4.5);
    check("error on a panel", color("error"), panel, 4.5);
    check("deleted text", color("error"), tinted("error", 15), 4.5);
    check("ghost text", color("insert"), tinted("insert", 15), 4.5);
    check("text to select", fg, tinted("target", 22), 4.5);
    check("selected text", fg, color("selection"), 4.5);
    check("search match", fg, color("search"), 4.5);
    check("letter on the target", bg, color("target"), 4.5);
    check("notice on a panel", color("target"), panel, 4.5);
    check("current match", bg, color("incsearch"), 4.5);
    // Marks that are no text need 3 to 1.
    check("target", color("target"), bg, 3);
    expect(ratios).toEqual({});
  });
});
