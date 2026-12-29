/**
 * The color theme: light, dark, or the system preference. The page's colors
 * use CSS `light-dark()`, so a theme only sets `data-theme` on the root
 * element, which pins `color-scheme`. "system" removes it. The palette those
 * colors come from is `data-palette`, which the default one leaves out.
 */
import { PALETTES, type PaletteId } from "./palettes";

export const THEMES = ["light", "dark", "system"] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_KEY = "theme";

export function isTheme(value: unknown): value is Theme {
  return THEMES.includes(value as Theme);
}

export const PALETTE_KEY = "palette";
export const DEFAULT_PALETTE: PaletteId = PALETTES[0].id;

export function isPalette(value: unknown): value is PaletteId {
  return PALETTES.some((p) => p.id === value);
}

/** `localStorage`, or null where the browser blocks site data. */
export function localStore(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** The saved theme, or "system" when none is saved or storage is blocked. */
export function readTheme(storage: Pick<Storage, "getItem"> | null): Theme {
  try {
    const value = storage?.getItem(THEME_KEY);
    return isTheme(value) ? value : "system";
  } catch {
    return "system";
  }
}

/** The saved palette, or the default one. */
export function readPalette(
  storage: Pick<Storage, "getItem"> | null,
): PaletteId {
  try {
    const value = storage?.getItem(PALETTE_KEY);
    return isPalette(value) ? value : DEFAULT_PALETTE;
  } catch {
    return DEFAULT_PALETTE;
  }
}

type Writable = Pick<Storage, "setItem" | "removeItem">;

/** Saves a choice. The default one clears the saved value. */
function save(
  storage: Writable | null,
  key: string,
  value: string,
  isDefault: boolean,
): void {
  try {
    if (isDefault) storage?.removeItem(key);
    else storage?.setItem(key, value);
  } catch {
    // Storage can be blocked; the choice still applies to this page.
  }
}

export function saveTheme(storage: Writable | null, theme: Theme): void {
  save(storage, THEME_KEY, theme, theme === "system");
}

export function savePalette(
  storage: Writable | null,
  palette: PaletteId,
): void {
  save(storage, PALETTE_KEY, palette, palette === DEFAULT_PALETTE);
}

export function applyTheme(root: HTMLElement, theme: Theme): void {
  if (theme === "system") delete root.dataset.theme;
  else root.dataset.theme = theme;
}

/** The theme applied to the page, which may differ from the saved one. */
export function appliedTheme(root: HTMLElement): Theme {
  const value = root.dataset.theme;
  return isTheme(value) ? value : "system";
}

export function applyPalette(root: HTMLElement, palette: PaletteId): void {
  if (palette === DEFAULT_PALETTE) delete root.dataset.palette;
  else root.dataset.palette = palette;
}

/** The palette applied to the page, which may differ from the saved one. */
export function appliedPalette(root: HTMLElement): PaletteId {
  const value = root.dataset.palette;
  return isPalette(value) ? value : DEFAULT_PALETTE;
}

/**
 * Runs in the document head before the first paint, so a saved theme shows
 * without a flash of the other one. It repeats `readTheme` and `applyTheme`
 * because it runs before any bundle loads. A palette that is not known has
 * no colors, so it need not be checked.
 */
export const THEME_SCRIPT = `try{var d=document.documentElement.dataset,t=localStorage.getItem(${JSON.stringify(
  THEME_KEY,
)}),p=localStorage.getItem(${JSON.stringify(
  PALETTE_KEY,
)});if(t==="light"||t==="dark")d.theme=t;if(p)d.palette=p}catch(e){}`;
