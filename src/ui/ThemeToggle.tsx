"use client";

import { useSyncExternalStore } from "react";
import {
  THEMES,
  appliedTheme,
  applyTheme,
  localStore,
  readTheme,
  saveTheme,
  type Theme,
} from "./theme";

const listeners = new Set<() => void>();

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  // Another tab changed the theme.
  const onStorage = (): void => {
    applyTheme(document.documentElement, readTheme(localStore()));
    onChange();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}

function setTheme(theme: Theme): void {
  saveTheme(localStore(), theme);
  applyTheme(document.documentElement, theme);
  for (const listener of listeners) listener();
}

/** Switches between light, dark and the system theme. */
export function ThemeToggle() {
  const current = useSyncExternalStore(
    subscribe,
    () => appliedTheme(document.documentElement),
    // Unknown while prerendering; CSS marks the choice from `data-theme`.
    () => null,
  );
  return (
    <div className="toggle theme-toggle" role="radiogroup" aria-label="theme">
      {THEMES.map((theme) => (
        <button
          key={theme}
          type="button"
          role="radio"
          aria-checked={current === theme}
          data-value={theme}
          // Keep keyboard focus on the editor.
          tabIndex={-1}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setTheme(theme)}
        >
          {theme}
        </button>
      ))}
    </div>
  );
}
