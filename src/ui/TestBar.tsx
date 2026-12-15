"use client";

import { useState, type ReactNode } from "react";
import { PRACTICE_GROUPS, group } from "@/skills/catalog";
import { MAX_SECONDS, MAX_TASKS, type Settings } from "@/storage/settings";
import { GOAL_PRESETS, TIME_PRESETS, type TestConfig } from "@/tasks/session";

/** A bar button that leaves keyboard focus on the editor. */
function Option({
  active,
  onPick,
  children,
  label,
}: {
  active: boolean;
  onPick: () => void;
  children: ReactNode;
  label?: string;
}) {
  return (
    <button
      type="button"
      className="bar-option"
      aria-pressed={active}
      aria-label={label}
      tabIndex={-1}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onPick}
    >
      {children}
    </button>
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

function summary(groups: Settings["groups"]): string {
  if (groups.length === 0) return "no skills";
  if (groups.length === PRACTICE_GROUPS.length) return "all movement";
  return groups.map((g) => group(g).short).join(", ");
}

/** Test type, its option, the skills and the hints toggle. */
export function TestBar({
  settings,
  onChange,
  onOpenSkills,
  onDone,
}: {
  settings: Settings;
  onChange: (change: Partial<Settings>) => void;
  onOpenSkills: () => void;
  /** Called when a control gives keyboard focus back. */
  onDone: () => void;
}) {
  const test = settings.test;
  const setTest = (next: TestConfig): void => onChange({ test: next });
  const isPreset = (presets: readonly number[], n: number) =>
    presets.includes(n);

  let options: ReactNode = null;
  if (test.mode === "time") {
    options = (
      <>
        {TIME_PRESETS.map((s) => (
          <Option
            key={s}
            active={test.seconds === s}
            onPick={() => setTest({ mode: "time", seconds: s })}
          >
            {s}
          </Option>
        ))}
        <CustomNumber
          value={test.seconds}
          max={MAX_SECONDS}
          unit="s"
          active={!isPreset(TIME_PRESETS, test.seconds)}
          onApply={(seconds) => setTest({ mode: "time", seconds })}
          onDone={onDone}
        />
      </>
    );
  } else if (test.mode === "goal") {
    const document = test.kind === "document";
    options = (
      <>
        <Option
          active={!document}
          onPick={() =>
            setTest({
              mode: "goal",
              kind: "tasks",
              count: test.count,
            })
          }
        >
          tasks
        </Option>
        <Option
          active={document}
          onPick={() =>
            setTest({
              mode: "goal",
              kind: "document",
              count: isPreset(GOAL_PRESETS, test.count)
                ? (test.count as (typeof GOAL_PRESETS)[number])
                : 25,
            })
          }
        >
          document
        </Option>
        <span className="bar-separator" />
        {GOAL_PRESETS.map((n) => (
          <Option
            key={n}
            active={test.count === n}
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
        {!document && (
          <CustomNumber
            value={test.count}
            max={MAX_TASKS}
            unit=""
            active={!isPreset(GOAL_PRESETS, test.count)}
            onApply={(count) => setTest({ mode: "goal", kind: "tasks", count })}
            onDone={onDone}
          />
        )}
      </>
    );
  }

  return (
    <div className="test-bar" data-testid="test-bar">
      <Option active={false} onPick={onOpenSkills} label="choose skills">
        <span className="bar-skills">{summary(settings.groups)}</span>
      </Option>
      <Option
        active={settings.hints}
        onPick={() => onChange({ hints: !settings.hints })}
      >
        hints
      </Option>
      <span className="bar-separator" />
      <Option
        active={test.mode === "time"}
        onPick={() => setTest({ mode: "time", seconds: 30 })}
      >
        time
      </Option>
      <Option
        active={test.mode === "goal"}
        onPick={() => setTest({ mode: "goal", kind: "tasks", count: 25 })}
      >
        goal
      </Option>
      <Option
        active={test.mode === "unlimited"}
        onPick={() => setTest({ mode: "unlimited" })}
      >
        unlimited
      </Option>
      {options && <span className="bar-separator" />}
      {options}
    </div>
  );
}
