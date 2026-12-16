"use client";

import { useEffect, useRef, useState } from "react";
import {
  CATEGORIES,
  PRACTICE_GROUPS,
  practiceGroups,
  type CategoryId,
  type GroupId,
  type SkillGroup,
} from "@/skills/catalog";
import { idleNotice } from "./idle";

/** The groups of a category under their section headings, in catalog order. */
function sections(groups: readonly SkillGroup[]): [string, SkillGroup[]][] {
  const bySection = new Map<string, SkillGroup[]>();
  for (const g of groups) {
    const list = bySection.get(g.section) ?? [];
    list.push(g);
    bySection.set(g.section, list);
  }
  return [...bySection];
}

/**
 * The skills of one category, dropped down below the test bar. Escape, a
 * click outside or the category's button again closes it.
 */
export function SkillPicker({
  category,
  selected,
  onChange,
  onClose,
}: {
  /** The open category, or null when closed. */
  category: CategoryId | null;
  selected: readonly GroupId[];
  onChange: (groups: GroupId[]) => void;
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const open = category !== null;

  // Take focus from the editor, so keys work the panel rather than vim.
  useEffect(() => {
    if (category !== null) panelRef.current?.focus({ preventScroll: true });
  }, [category]);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (event: MouseEvent): void => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target)) return;
      // The category buttons switch or close the panel themselves.
      if (target instanceof Element && target.closest(".bar-categories")) {
        return;
      }
      // Focus goes back to the editor, not to whatever was clicked.
      if (!(target instanceof HTMLInputElement)) event.preventDefault();
      onClose();
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [open, onClose]);

  const [last, setLast] = useState(category);
  if (category !== null && category !== last) setLast(category);
  const shown = CATEGORIES.find((c) => c.id === (category ?? last));
  const groups = shown ? practiceGroups(shown.id) : [];
  const chosen = new Set(selected);
  const idle = idleNotice(selected);
  const ordered = (ids: Set<GroupId>): GroupId[] =>
    PRACTICE_GROUPS.map((g) => g.id).filter((id) => ids.has(id));

  return (
    <div
      ref={panelRef}
      className="skill-picker"
      role="dialog"
      aria-label={shown ? `${shown.name} skills` : "skills"}
      data-open={open}
      inert={!open}
      tabIndex={-1}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Tab") {
          event.preventDefault();
          const items = [
            ...event.currentTarget.querySelectorAll<HTMLElement>(
              "button, input",
            ),
          ];
          const at = items.indexOf(document.activeElement as HTMLElement);
          const step = event.shiftKey ? -1 : 1;
          const next =
            at === -1
              ? event.shiftKey
                ? items.length - 1
                : 0
              : (at + step + items.length) % items.length;
          items[next]?.focus();
          return;
        }
        if (event.key !== "Escape") return;
        event.preventDefault();
        onClose();
      }}
    >
      {shown && (
        <div className="picker-body" key={shown.id}>
          <header className="picker-header">
            <h2>{shown.name}</h2>
            {groups.length > 0 && (
              <span className="picker-links">
                <button
                  type="button"
                  className="picker-link"
                  onClick={() =>
                    onChange(
                      ordered(
                        new Set([...selected, ...groups.map((g) => g.id)]),
                      ),
                    )
                  }
                >
                  all
                </button>
                <button
                  type="button"
                  className="picker-link"
                  onClick={() =>
                    onChange(
                      selected.filter((id) => !groups.some((g) => g.id === id)),
                    )
                  }
                >
                  none
                </button>
              </span>
            )}
          </header>
          {groups.length === 0 ? (
            <p className="picker-coming">
              {shown.name} tasks come in a later milestone
            </p>
          ) : (
            sections(groups).map(([section, list]) => (
              <section key={section} className="picker-section">
                <h3>{section}</h3>
                <ul className="picker-grid">
                  {list.map((g) => (
                    <li key={g.id}>
                      <label className="picker-group">
                        <input
                          type="checkbox"
                          className="picker-input"
                          checked={chosen.has(g.id)}
                          onChange={(event) => {
                            const next = new Set(selected);
                            if (event.target.checked) next.add(g.id);
                            else next.delete(g.id);
                            onChange(ordered(next));
                          }}
                        />
                        <span className="picker-check" aria-hidden="true" />
                        <span className="picker-name">{g.name}</span>
                        <span className="picker-keys">
                          {g.keys.map((k) => (
                            <kbd key={k}>{k}</kbd>
                          ))}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
          {idle && (
            <p className="picker-notice" data-testid="picker-notice">
              {idle}
            </p>
          )}
          <footer className="picker-footer">
            counts, <kbd>esc</kbd>, <kbd>u</kbd> and <kbd>ctrl</kbd>+
            <kbd>r</kbd> always work. <kbd>esc</kbd> closes
          </footer>
        </div>
      )}
    </div>
  );
}
