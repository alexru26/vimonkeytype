/**
 * The color theme: light, dark, or the system preference. The page's colors
 * use CSS `light-dark()`, so a theme only sets `data-theme` on the root
 * element, which pins `color-scheme`. "system" removes it.
 */
export const THEMES = ["light", "dark", "system"] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_KEY = "theme";

function isTheme(value: unknown): value is Theme {
  return THEMES.includes(value as Theme);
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

/** Saves the theme. "system" clears the saved value. */
export function saveTheme(
  storage: Pick<Storage, "setItem" | "removeItem"> | null,
  theme: Theme,
): void {
  try {
    if (theme === "system") storage?.removeItem(THEME_KEY);
    else storage?.setItem(THEME_KEY, theme);
  } catch {
    // Storage can be blocked; the theme still applies to this page.
  }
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

/**
 * Runs in the document head before the first paint, so a saved theme shows
 * without a flash of the other one. It repeats `readTheme` and `applyTheme`
 * because it runs before any bundle loads.
 */
export const THEME_SCRIPT = `try{var t=localStorage.getItem(${JSON.stringify(
  THEME_KEY,
)});if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;
