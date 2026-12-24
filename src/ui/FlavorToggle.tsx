"use client";

import type { Flavor } from "@/vim";
import { updateSettings, useSettings } from "./settingsStore";

const FLAVORS: readonly Flavor[] = ["neovim", "vim"];

/** Switches between Neovim's defaults and Vim's, which tests follow. */
export function FlavorToggle() {
  const { flavor } = useSettings();
  return (
    <div
      className="toggle flavor-toggle"
      role="radiogroup"
      aria-label="editor"
      data-testid="flavor-toggle"
    >
      {FLAVORS.map((value) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={flavor === value}
          data-value={value}
          // Keep keyboard focus on the editor.
          tabIndex={-1}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => updateSettings({ flavor: value })}
        >
          {value}
        </button>
      ))}
    </div>
  );
}
