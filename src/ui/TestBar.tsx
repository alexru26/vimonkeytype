"use client";

import { useState, type ReactNode } from "react";
import { CATEGORIES, practiceGroups, type CategoryId } from "@/skills/catalog";
import { MAX_SECONDS, MAX_TASKS, type Settings } from "@/storage/settings";
import {
  GOAL_PRESETS,
  TIME_PRESETS,
  type DocumentSize,
  type TestConfig,
} from "@/tasks/session";

/** A bar button that leaves keyboard focus on the editor. */
function Option({
  active,
  onPick,
  children,
  label,
  title,
}: {
  active: boolean;
  onPick: () => void;
  children: ReactNode;
  label?: string;
  title?: string;
}) {
  return (
    <button
      type="button"
      className="bar-option"
      aria-pressed={active}
      aria-label={label}
      title={title}
      tabIndex={-1}
      onClick={onPick}
    >
      {children}
    </button>
  );
}

/**
 * Shows its children when open. Opening and closing animate the width, so
 * what follows slides instead of jumping.
 */
function Reveal({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <span className="reveal" data-open={open} aria-hidden={!open} inert={!open}>
      <span className="reveal-inner">{children}</span>
    </span>
  );
}

/** Types a custom number in place; Enter applies, Esc or leaving cancels. */
function CustomNumber({
  value,
  max,
  unit,
  active,
  onApply,
  onDone,
}: {
  value: number;
  max: number;
  unit: string;
  active: boolean;
  onApply: (value: number) => void;
  onDone: () => void;
}) {
  const [editing, setEditing] = useState(false);
  if (!editing) {
    return (
      <Option active={active} onPick={() => setEditing(true)}>
        {active ? `${value}${unit}` : "custom"}
      </Option>
    );
  }
  const close = (): void => {
    setEditing(false);
    onDone();
  };
  return (
    <input
      className="bar-input"
      type="number"
      min={1}
      max={max}
      defaultValue={value}
      aria-label={`custom ${unit === "s" ? "seconds" : "task count"}`}
      autoFocus
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape") close();
        if (event.key !== "Enter") return;
        const n = Number(event.currentTarget.value);
        if (Number.isInteger(n) && n >= 1 && n <= max) onApply(n);
        close();
      }}
      onBlur={close}
    />
  );
}

/**
 * Test settings. The test types stay in the middle whatever is chosen. The
 * skill categories sit to their left. To their right the chosen type's
 * options open and close, and the hints toggle slides along beside them.
 */
export function TestBar({
  settings,
  onChange,
  openCategory,
  onToggleCategory,
  onDone,
}: {
  settings: Settings;
  onChange: (change: Partial<Settings>) => void;
  /** The category whose skills panel is open, if any. */
  openCategory: CategoryId | null;
  onToggleCategory: (category: CategoryId) => void;
  /** Called when a control gives keyboard focus back. */
  onDone: () => void;
}) {
  const test = settings.test;
  const setTest = (next: TestConfig): void => onChange({ test: next });
  const time = test.mode === "time";
  const goal = test.mode === "goal";
  const document = goal && test.kind === "document";
  // Each type's options keep showing their default while another is chosen.
  const count = goal ? test.count : 25;
  const seconds = time ? test.seconds : 30;
  const preset = (n: number): n is DocumentSize =>
    (GOAL_PRESETS as readonly number[]).includes(n);

  return (
    <div
      className="test-bar"
      data-testid="test-bar"
      onMouseDown={(event) => {
        // Keep focus on the editor; only the custom number box takes it.
        if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
      }}
    >
      <div className="bar-side bar-left">
        <div className="bar-group bar-categories">
          {CATEGORIES.map((category) => {
            const groups = practiceGroups(category.id);
            const chosen = groups.filter((g) => settings.groups.includes(g.id));
            return (
              <button
                key={category.id}
                type="button"
                className="bar-option bar-category"
                aria-expanded={openCategory === category.id}
                aria-haspopup="dialog"
                data-chosen={chosen.length > 0}
                data-available={groups.length > 0}
                title={
                  groups.length === 0
                    ? "coming in a later milestone"
                    : chosen.map((g) => g.name).join(", ") || "none chosen"
                }
                tabIndex={-1}
                onClick={() => onToggleCategory(category.id)}
              >
                {category.name}
              </button>
            );
          })}
        </div>
      </div>
      <div className="bar-group bar-modes">
        <Option active={time} onPick={() => setTest({ mode: "time", seconds })}>
          time
        </Option>
        <Option
          active={goal}
          onPick={() => setTest({ mode: "goal", kind: "tasks", count })}
        >
          goal
        </Option>
        <Option
          active={test.mode === "unlimited"}
          onPick={() => setTest({ mode: "unlimited" })}
        >
          unlimited
        </Option>
      </div>
      <div className="bar-side bar-right">
        <div className="bar-group bar-options" data-empty={!time && !goal}>
          <span className="bar-stack">
            <Reveal open={time}>
              {TIME_PRESETS.map((s) => (
                <Option
                  key={s}
                  active={seconds === s}
                  onPick={() => setTest({ mode: "time", seconds: s })}
                >
                  {s}
                </Option>
              ))}
              <CustomNumber
                value={seconds}
                max={MAX_SECONDS}
                unit="s"
                active={!(TIME_PRESETS as readonly number[]).includes(seconds)}
                onApply={(s) => setTest({ mode: "time", seconds: s })}
                onDone={onDone}
              />
            </Reveal>
            <Reveal open={goal}>
              <Option
                active={!document}
                onPick={() => setTest({ mode: "goal", kind: "tasks", count })}
              >
                tasks
              </Option>
              <Option
                active={document}
                onPick={() =>
                  setTest({
                    mode: "goal",
                    kind: "document",
                    count: preset(count) ? count : 25,
                  })
                }
              >
                document
              </Option>
              <span className="bar-separator" />
              {GOAL_PRESETS.map((n) => (
                <Option
                  key={n}
                  active={count === n}
                  onPick={() =>
                    setTest(
                      document
                        ? { mode: "goal", kind: "document", count: n }
                        : { mode: "goal", kind: "tasks", count: n },
                    )
                  }
                >
                  {n}
                </Option>
              ))}
              <Reveal open={!document}>
                <CustomNumber
                  value={count}
                  max={MAX_TASKS}
                  unit=""
                  active={!preset(count)}
                  onApply={(n) =>
                    setTest({ mode: "goal", kind: "tasks", count: n })
                  }
                  onDone={onDone}
                />
              </Reveal>
            </Reveal>
          </span>
        </div>
        <div className="bar-group">
          <Option
            active={settings.hints}
            onPick={() => onChange({ hints: !settings.hints })}
          >
            hints
          </Option>
        </div>
      </div>
    </div>
  );
}
