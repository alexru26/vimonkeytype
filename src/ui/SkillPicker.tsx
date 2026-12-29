"use client";

import { useState } from "react";
import type { TextChoice } from "@/content/sources";
import {
  CATEGORIES,
  PRACTICE_GROUPS,
  practiceGroups,
  type CategoryId,
  type GroupId,
  type SkillGroup,
} from "@/skills/catalog";
import type { Flavor } from "@/vim";
import { CheatSheet } from "./CheatSheet";
import { useShortcutCapture } from "./FullscreenControl";
import { Panel, PanelCheck, PanelHeader } from "./Panel";
import { shortcutNote, unavailableSkills } from "./fullscreen";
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

/** The skills of one category, in a panel below the test bar. */
export function SkillPicker({
  category,
  selected,
  flavor,
  texts,
  onChange,
  onClose,
}: {
  /** The open category, or null when closed. */
  category: CategoryId | null;
  selected: readonly GroupId[];
  /** The editor flavor, which decides the skills offered. */
  flavor: Flavor;
  /** The chosen texts, which may have nothing for a skill. */
  texts: TextChoice;
  onChange: (groups: GroupId[]) => void;
  onClose: () => void;
}) {
  const [last, setLast] = useState(category);
  const [explained, setExplained] = useState<GroupId | null>(null);
  if (category !== null && category !== last) setLast(category);
  const shown = CATEGORIES.find((c) => c.id === (category ?? last));
  const groups = shown ? practiceGroups(shown.id, flavor) : [];
  const chosen = new Set(selected);
  const capture = useShortcutCapture();
  const unavailable = unavailableSkills(capture);
  const idle = idleNotice(
    selected.filter((id) => !unavailable.has(id)),
    flavor,
    texts,
  );
  const ordered = (ids: Set<GroupId>): GroupId[] =>
    PRACTICE_GROUPS.map((g) => g.id).filter((id) => ids.has(id));

  return (
    <Panel
      view={category}
      label={shown ? `${shown.name} skills` : "skills"}
      onClose={onClose}
    >
      {shown && (
        <div className="picker-body" key={shown.id}>
          <PanelHeader
            title={shown.name}
            onAll={() =>
              onChange(
                ordered(new Set([...selected, ...groups.map((g) => g.id)])),
              )
            }
            onNone={() =>
              onChange(
                selected.filter((id) => !groups.some((g) => g.id === id)),
              )
            }
          />
          {sections(groups).map(([section, list]) => (
            <section key={section} className="picker-section">
              <h3>{section}</h3>
              <ul className="picker-grid">
                {list.map((g) => (
                  <li key={g.id} data-explained={explained === g.id}>
                    <PanelCheck
                      name={g.name}
                      checked={chosen.has(g.id) && !unavailable.has(g.id)}
                      disabled={unavailable.has(g.id)}
                      onChange={(checked) => {
                        const next = new Set(selected);
                        if (checked) next.add(g.id);
                        else next.delete(g.id);
                        onChange(ordered(next));
                      }}
                    >
                      <span className="picker-keys">
                        {g.keys.map((k) => (
                          <kbd key={k}>{k}</kbd>
                        ))}
                      </span>
                      {shortcutNote(g.id, capture) && (
                        <span className="picker-note">
                          {shortcutNote(g.id, capture)}
                        </span>
                      )}
                    </PanelCheck>
                    <button
                      type="button"
                      className="picker-link cheat-toggle"
                      aria-expanded={explained === g.id}
                      aria-label={`${explained === g.id ? "hide" : "explain"} ${g.name}`}
                      onClick={() =>
                        setExplained(explained === g.id ? null : g.id)
                      }
                    >
                      {explained === g.id ? "hide" : "explain"}
                    </button>
                    {explained === g.id && (
                      <CheatSheet id={g.id} flavor={flavor} />
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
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
    </Panel>
  );
}
