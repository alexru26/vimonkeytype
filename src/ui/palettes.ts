/**
 * The site's colors, each as a light and a dark one. The first palette
 * follows the official neovim.io one (https://neovim.io/css/main.css), the
 * others popular Vim color schemes, with colors darkened or lightened where
 * text in them would be hard to read (see the test).
 */

/** What each color is for. Every one is a CSS custom property. */
export const COLOR_NAMES = [
  "fg",
  "bg",
  /** Panels and pills. */
  "accent-bg",
  "link",
  "border",
  /** The cell a task asks the cursor to reach, or the region to select. */
  "target",
  /** Text selected in Visual mode. */
  "selection",
  "error",
  /** Text an edit task still wants added. */
  "insert",
  /** Search matches ('hlsearch'), and the one 'incsearch' shows. */
  "search",
  "incsearch",
] as const;
export type ColorName = (typeof COLOR_NAMES)[number];

export interface Palette {
  readonly id: string;
  readonly name: string;
  /** The light color and the dark one. */
  readonly colors: Readonly<
    Record<ColorName, readonly [light: string, dark: string]>
  >;
}

export const PALETTES = [
  {
    id: "neovim",
    name: "neovim.io",
    colors: {
      fg: ["#29332f", "#a9d5c4"],
      bg: ["#e7eee8", "#0f191f"],
      "accent-bg": ["#d3e4db", "#0b151b"],
      link: ["#195174", "#5fb950"],
      border: ["#658fac", "#1174b1"],
      target: ["#d98e04", "#e5a50a"],
      selection: ["#9dc3de", "#1b5883"],
      error: ["#b3261e", "#ff6b5e"],
      insert: ["#2e7d32", "#5fb950"],
      search: ["#d9c9f2", "#3d2f63"],
      incsearch: ["#8e6bd6", "#9f7fea"],
    },
  },
  {
    id: "gruvbox",
    name: "gruvbox",
    colors: {
      fg: ["#3c3836", "#ebdbb2"],
      bg: ["#fbf1c7", "#282828"],
      "accent-bg": ["#f0e2b6", "#1d2021"],
      link: ["#076678", "#83a598"],
      border: ["#928374", "#7c6f64"],
      target: ["#d08a15", "#fabd2f"],
      selection: ["#d5c4a1", "#504945"],
      error: ["#9d0006", "#fb6a50"],
      insert: ["#6b660c", "#b8bb26"],
      search: ["#e6c9cf", "#54394a"],
      incsearch: ["#8f3f71", "#d3869b"],
    },
  },
  {
    id: "catppuccin",
    name: "catppuccin",
    colors: {
      fg: ["#43465f", "#cdd6f4"],
      bg: ["#eff1f5", "#1e1e2e"],
      "accent-bg": ["#e2e6ed", "#181825"],
      link: ["#1a5ce0", "#89b4fa"],
      border: ["#8c8fa1", "#6c7086"],
      target: ["#df8e1d", "#f9e2af"],
      selection: ["#bcc6e0", "#45475a"],
      error: ["#c10e36", "#f38ba8"],
      insert: ["#2a7a1d", "#a6e3a1"],
      search: ["#d9c8f5", "#43365e"],
      incsearch: ["#8839ef", "#cba6f7"],
    },
  },
  {
    id: "tokyo-night",
    name: "tokyo night",
    colors: {
      fg: ["#343b58", "#c0caf5"],
      bg: ["#e1e2e7", "#1a1b26"],
      "accent-bg": ["#d3d6e2", "#16161e"],
      link: ["#1f55b0", "#7aa2f7"],
      border: ["#7a83ad", "#565f89"],
      target: ["#b8790c", "#e0af68"],
      selection: ["#b0bee6", "#33467c"],
      error: ["#ad2338", "#f7768e"],
      insert: ["#42661d", "#9ece6a"],
      search: ["#d2c1ee", "#40345f"],
      incsearch: ["#7847bd", "#bb9af7"],
    },
  },
  {
    id: "rose-pine",
    name: "rosé pine",
    colors: {
      fg: ["#4f4a70", "#e0def4"],
      bg: ["#faf4ed", "#191724"],
      "accent-bg": ["#f2e9e1", "#1f1d2e"],
      link: ["#286983", "#9ccfd8"],
      border: ["#9893a5", "#6e6a86"],
      target: ["#dd8f22", "#f6c177"],
      selection: ["#d3d9dd", "#403d52"],
      error: ["#a53a55", "#eb6f92"],
      insert: ["#3a7046", "#95cf9f"],
      search: ["#e2d5ec", "#40345a"],
      incsearch: ["#7d5fa3", "#c4a7e7"],
    },
  },
  {
    id: "everforest",
    name: "everforest",
    colors: {
      fg: ["#465359", "#d3c6aa"],
      bg: ["#fdf6e3", "#2d353b"],
      "accent-bg": ["#f1ebd4", "#232a2e"],
      link: ["#1f6b94", "#7fbbb3"],
      border: ["#939f91", "#859289"],
      target: ["#dc9a00", "#dbbc7f"],
      selection: ["#d5dcc8", "#46535a"],
      error: ["#b8302e", "#ec8f8f"],
      insert: ["#59690a", "#a7c080"],
      search: ["#ecd3e2", "#523f52"],
      incsearch: ["#a5407f", "#d699b6"],
    },
  },
  {
    id: "solarized",
    name: "solarized",
    colors: {
      fg: ["#40545b", "#b4c2c2"],
      bg: ["#fdf6e3", "#002b36"],
      "accent-bg": ["#eee8d5", "#04303b"],
      link: ["#1b6299", "#55aee6"],
      border: ["#93a1a1", "#586e75"],
      target: ["#cb8a00", "#d9a514"],
      selection: ["#cfd8cf", "#0f4c5e"],
      error: ["#bd2320", "#ff8074"],
      insert: ["#566500", "#a2b51a"],
      search: ["#d8d5ef", "#2f3b66"],
      incsearch: ["#5d62b8", "#9a9fe8"],
    },
  },
] as const satisfies readonly Palette[];

export type PaletteId = (typeof PALETTES)[number]["id"];

/**
 * Text that steps back: how much of it is text color over the background, in
 * percent, for light and dark.
 */
export const MUTED_SHARES = [85, 73] as const;

function muted(share: number): string {
  return `color-mix(in oklab,var(--fg) ${share}%,var(--bg))`;
}

function rules(palette: Palette): string {
  return COLOR_NAMES.map((name) => {
    const [light, dark] = palette.colors[name];
    return `--${name}:light-dark(${light},${dark})`;
  }).join(";");
}

/** The palettes as CSS. The first applies unless `data-palette` names one. */
export const PALETTE_CSS = [
  ...PALETTES.map((palette, i) => {
    const selector = i === 0 ? ":root" : `:root[data-palette="${palette.id}"]`;
    return `${selector}{${rules(palette)}}`;
  }),
  `:root{--muted:light-dark(${MUTED_SHARES.map(muted).join(",")})}`,
].join("\n");
