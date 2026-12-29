"use client";

import { Toggle } from "./Toggle";
import { THEMES } from "./theme";
import { setTheme, useTheme } from "./themeStore";

/** Switches between light, dark and the system theme. */
export function ThemeToggle({ focusable }: { focusable: boolean }) {
  // Unknown while prerendering; CSS marks the choice from `data-theme`.
  const current = useTheme();
  return (
    <Toggle
      name="theme"
      label="theme"
      values={THEMES}
      current={current}
      focusable={focusable}
      onChange={setTheme}
    />
  );
}
