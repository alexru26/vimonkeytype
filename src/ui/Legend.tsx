"use client";

import { useState, type ReactNode } from "react";

/** What each color in the editor asks for, drawn as the editor draws it. */
const COLORS: readonly (readonly [ReactNode, string])[] = [
  [
    <span key="target" className="mark target">
      a
    </span>,
    "go here",
  ],
  [
    <span key="upcoming" className="mark upcoming">
      a
    </span>,
    "go here later",
  ],
  [
    <span key="region" className="region">
      abc
    </span>,
    "select this",
  ],
  [
    <span key="selected" className="selected">
      abc
    </span>,
    "selected now",
  ],
  [
    <span key="deleted" className="deleted">
      abc
    </span>,
    "take this out",
  ],
  [
    <span key="ghost" className="ghost">
      abc
    </span>,
    "put this in",
  ],
];

/** Explains the editor's colors, while pointed at, focused or clicked open. */
export function Legend() {
  const [pinned, setPinned] = useState(false);
  const [pointed, setPointed] = useState(false);
  const [focused, setFocused] = useState(false);
  const open = pinned || pointed || focused;
  return (
    <span
      className="legend"
      // A touch only clicks.
      onPointerEnter={(event) => setPointed(event.pointerType === "mouse")}
      onPointerLeave={() => setPointed(false)}
    >
      <button
        type="button"
        className="legend-button"
        aria-expanded={open}
        aria-describedby={open ? "legend" : undefined}
        // Keep keyboard focus on the editor.
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setPinned(!pinned)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      >
        colors
      </button>
      {open && (
        <span className="legend-box" id="legend" role="tooltip">
          {COLORS.map(([sample, meaning]) => (
            <span key={meaning} className="legend-row">
              <span className="legend-sample">{sample}</span> {meaning}
            </span>
          ))}
        </span>
      )}
    </span>
  );
}
