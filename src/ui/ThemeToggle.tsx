"use client";

import { THEMES } from "./theme";
import { setTheme, useTheme } from "./themeStore";

/** Switches between light, dark and the system theme. */
export function ThemeToggle() {
  // Unknown while prerendering; CSS marks the choice from `data-theme`.
  const current = useTheme();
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
