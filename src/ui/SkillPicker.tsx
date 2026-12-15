"use client";

import { useEffect, useRef } from "react";
import { CATEGORIES, PRACTICE_GROUPS, type GroupId } from "@/skills/catalog";

/** Picks the skill groups to practice, by category. */
export function SkillPicker({
  open,
  selected,
  onChange,
  onClose,
}: {
  open: boolean;
  selected: readonly GroupId[];
  onChange: (groups: GroupId[]) => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // Start on the dialog itself rather than ringing its first button.
      dialog.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const chosen = new Set(selected);
  const ordered = (ids: Set<GroupId>): GroupId[] =>
    PRACTICE_GROUPS.map((g) => g.id).filter((id) => ids.has(id));
  const categories = CATEGORIES.map((category) => ({
    category,
    groups: PRACTICE_GROUPS.filter((g) => g.category === category.id),
  })).filter((c) => c.groups.length > 0);

  return (
    <dialog
      ref={dialogRef}
      className="skill-picker"
      aria-label="skills"
      tabIndex={-1}
      onClose={onClose}
      onClick={(event) => {
        // A click on the backdrop lands on the dialog itself.
        if (event.target === event.currentTarget) onClose();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="picker-body">
        {categories.map(({ category, groups }) => (
          <section key={category.id} className="picker-category">
            <header className="picker-header">
              <h2>{category.name}</h2>
              <button
                type="button"
                className="picker-link"
                onClick={() =>
                  onChange(
                    ordered(new Set([...selected, ...groups.map((g) => g.id)])),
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
            </header>
            <ul>
              {groups.map((g) => (
                <li key={g.id}>
                  <label className="picker-group">
                    <input
                      type="checkbox"
                      checked={chosen.has(g.id)}
                      onChange={(event) => {
                        const next = new Set(selected);
                        if (event.target.checked) next.add(g.id);
                        else next.delete(g.id);
                        onChange(ordered(next));
                      }}
                    />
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
        ))}
        <footer className="picker-footer">
          <span>counts, esc, u and ctrl+r always work</span>
          <button type="button" className="picker-done" onClick={onClose}>
            done
          </button>
        </footer>
      </div>
    </dialog>
  );
}
