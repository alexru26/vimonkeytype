"use client";

import {
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import {
  practiceCategories,
  practiceGroups,
  type CategoryId,
} from "@/skills/catalog";
import { SOURCES } from "@/content/sources";
import { MAX_SECONDS, MAX_TASKS, type Settings } from "@/storage/settings";
import {
  GOAL_PRESETS,
  TIME_PRESETS,
  type DocumentSize,
  type TestConfig,
} from "@/tasks/session";

/** The panels that drop down from the bar: a skill category's or another. */
export type PanelId = CategoryId | "texts" | "presets";

/** A bar button. A mouse click on it leaves keyboard focus on the editor. */
function Option({
  active,
  onPick,
  children,
  label,
  title,
  autoFocus,
}: {
  active: boolean;
  onPick: (event: MouseEvent) => void;
  children: ReactNode;
  label?: string;
  title?: string;
  autoFocus?: boolean;
}) {
  return (
    <button
      type="button"
      className="bar-option"
      aria-pressed={active}
      aria-label={label}
      title={title}
      autoFocus={autoFocus}
      onClick={onPick}
    >
      {children}
    </button>
  );
}

/**
 * Options that fade in when open and out when closed. They keep their full
 * width either way; the stack around them decides how much shows.
 */
function Shown({
  open,
  className,
  children,
}: {
  open: boolean;
  className: string;
  children: ReactNode;
}) {
  return (
    <span
      className={className}
      data-open={open}
      aria-hidden={!open}
      inert={!open}
    >
      {children}
    </span>
  );
}

/**
 * How wide the option stack should be: the open set's width, less a closed
 * tail at its end, or nothing when no set is open.
 */
function stackWidth(stack: HTMLElement): number {
  const set = stack.querySelector<HTMLElement>(':scope > [data-open="true"]');
  if (!set) return 0;
  const tail = set.querySelector<HTMLElement>('.bar-tail[data-open="false"]');
  const width = (el: HTMLElement | null): number =>
    el?.getBoundingClientRect().width ?? 0;
  return width(set) - width(tail);
}

/**
 * Sizes the option stack to what it should show. The width animates in CSS
 * straight from the old size to the new one, so the hints pill after it
 * slides in one smooth motion rather than following each set's fade.
 */
function useStackWidth(shown: string) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const stack = ref.current;
    if (!stack) return;
    const size = (): void => {
      stack.style.width = `${stackWidth(stack)}px`;
    };
    size();
    // A custom number box or a late font changes the sets' widths.
    const observer = new ResizeObserver(size);
    for (const set of stack.children) observer.observe(set);
    return () => observer.disconnect();
  }, [shown]);
  return ref;
}

/**
 * Types a custom number in place; Enter applies, Esc or leaving cancels. Enter
 * goes back to the button when the keyboard opened it.
 */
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
  const [field, setField] = useState<
    "closed" | "applied" | "by-mouse" | "by-keyboard"
  >("closed");
  if (field === "closed" || field === "applied") {
    return (
      <Option
        active={active}
        autoFocus={field === "applied"}
        onPick={(event) =>
          setField(event.detail > 0 ? "by-mouse" : "by-keyboard")
        }
      >
        {active ? `${value}${unit}` : "custom"}
      </Option>
    );
  }
  const close = (): void => {
    setField("closed");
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
        event.preventDefault();
        const n = Number(event.currentTarget.value);
        if (Number.isInteger(n) && n >= 1 && n <= max) onApply(n);
        if (field === "by-keyboard") setField("applied");
        else close();
      }}
      onBlur={(event) => (event.relatedTarget ? setField("closed") : close())}
    />
  );
}

/**
 * Test settings, in two centered rows, so neither outweighs the other
 * however many skills there are. On top the test types, the chosen type's
 * options, which open and close, and the hints toggle and texts panel, which
 * slide along beside them. Below, the skill presets and categories, right
 * above the panel they open.
 */
export function TestBar({
  settings,
  preset,
  onChange,
  openPanel,
  onTogglePanel,
  onDone,
}: {
  settings: Settings;
  /** The name of the preset with the chosen skills, or null. */
  preset: string | null;
  onChange: (change: Partial<Settings>) => void;
  openPanel: PanelId | null;
  onTogglePanel: (panel: PanelId) => void;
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
  const isPreset = (n: number): n is DocumentSize =>
    (GOAL_PRESETS as readonly number[]).includes(n);
  const stackRef = useStackWidth(`${test.mode} ${document}`);

  return (
    <div
      className="test-bar"
      data-testid="test-bar"
      onMouseDown={(event) => {
        // Keep focus on the editor; only the custom number box takes it.
        if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
      }}
    >
      <div className="bar-settings">
        <div className="bar-group bar-modes">
          <Option
            active={time}
            onPick={() => setTest({ mode: "time", seconds })}
          >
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
        <div className="bar-group bar-options" data-empty={!time && !goal}>
          <span className="bar-stack" ref={stackRef}>
            <Shown open={time} className="bar-set">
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
            </Shown>
            <Shown open={goal} className="bar-set">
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
                    count: isPreset(count) ? count : 25,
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
              <Shown open={!document} className="bar-tail">
                <CustomNumber
                  value={count}
                  max={MAX_TASKS}
                  unit=""
                  active={!isPreset(count)}
                  onApply={(n) =>
                    setTest({ mode: "goal", kind: "tasks", count: n })
                  }
                  onDone={onDone}
                />
              </Shown>
            </Shown>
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
        <div className="bar-group">
          <button
            type="button"
            className="bar-option bar-category"
            aria-expanded={openPanel === "texts"}
            aria-haspopup="dialog"
            data-chosen={settings.sources.length > 0}
            title={
              SOURCES.filter((s) => settings.sources.includes(s.id))
                .map((s) => s.name)
                .join(", ") || "none chosen"
            }
            onClick={() => onTogglePanel("texts")}
          >
            texts
          </button>
        </div>
      </div>
      <div className="bar-group bar-categories">
        <button
          type="button"
          className="bar-option bar-category"
          aria-expanded={openPanel === "presets"}
          aria-haspopup="dialog"
          data-chosen={preset !== null}
          title={preset ?? "named sets of skills"}
          onClick={() => onTogglePanel("presets")}
        >
          presets
        </button>
        <span className="bar-separator" />
        {practiceCategories(settings.flavor).map((category) => {
          const groups = practiceGroups(category.id, settings.flavor);
          const chosen = groups.filter((g) => settings.groups.includes(g.id));
          return (
            <button
              key={category.id}
              type="button"
              className="bar-option bar-category"
              aria-expanded={openPanel === category.id}
              aria-haspopup="dialog"
              data-chosen={chosen.length > 0}
              title={chosen.map((g) => g.name).join(", ") || "none chosen"}
              onClick={() => onTogglePanel(category.id)}
            >
              {category.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}
