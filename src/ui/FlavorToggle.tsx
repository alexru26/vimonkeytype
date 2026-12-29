"use client";

import type { Flavor } from "@/vim";
import { Toggle } from "./Toggle";
import { updateSettings, useSettings } from "./settingsStore";

const FLAVORS: readonly Flavor[] = ["neovim", "vim"];

/** Switches between Neovim's defaults and Vim's, which tests follow. */
export function FlavorToggle({ keepFocus }: { keepFocus?: boolean }) {
  const { flavor } = useSettings();
  return (
    <Toggle
      name="flavor"
      label="editor"
      values={FLAVORS}
      current={flavor}
      keepFocus={keepFocus}
      onChange={(value) => updateSettings({ flavor: value })}
    />
  );
}
