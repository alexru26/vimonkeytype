"use client";

import { useSyncExternalStore } from "react";
import type { PaletteId } from "./palettes";
import {
  appliedPalette,
  appliedTheme,
  applyPalette,
  applyTheme,
  localStore,
  readPalette,
  readTheme,
  savePalette,
  saveTheme,
  type Theme,
} from "./theme";

const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  // Another tab changed the theme.
  const onStorage = (): void => {
    applyTheme(document.documentElement, readTheme(localStore()));
    applyPalette(document.documentElement, readPalette(localStore()));
    onChange();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** The theme on the page, or null while prerendering. */
export function useTheme(): Theme | null {
  return useSyncExternalStore(
    subscribe,
    () => appliedTheme(document.documentElement),
    () => null,
  );
}

/** The palette on the page, or null while prerendering. */
export function usePalette(): PaletteId | null {
  return useSyncExternalStore(
    subscribe,
    () => appliedPalette(document.documentElement),
    () => null,
  );
}

export function setTheme(theme: Theme): void {
  saveTheme(localStore(), theme);
  applyTheme(document.documentElement, theme);
  notify();
}

export function setPalette(palette: PaletteId): void {
  savePalette(localStore(), palette);
  applyPalette(document.documentElement, palette);
  notify();
}
