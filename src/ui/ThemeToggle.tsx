"use client";

import { Toggle } from "./Toggle";
import { THEMES } from "./theme";
import { setTheme, useTheme } from "./themeStore";

/** Switches between light, dark and the system theme. */
export function ThemeToggle({ keepFocus }: { keepFocus?: boolean }) {
  // Unknown while prerendering; CSS marks the choice from `data-theme`.
  const current = useTheme();
  return (
    <Toggle
      name="theme"
      label="theme"
      values={THEMES}
      current={current}
      keepFocus={keepFocus}
      onChange={setTheme}
    />
  );
}
