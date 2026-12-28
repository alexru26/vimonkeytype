/**
 * Settings kept in localStorage: the skill selection, the test type, the
 * hints toggle, the editor flavor and the text sources. Stored with a schema version; anything
 * unreadable falls back to the default, field by field.
 */
import { SOURCES, type SourceId } from "@/content/sources";
import {
  DEFAULT_GROUPS,
  PRACTICE_GROUPS,
  isGroupId,
  type GroupId,
} from "@/skills/catalog";
import {
  DEFAULT_TEST,
  GOAL_PRESETS,
  type DocumentSize,
  type TestConfig,
} from "@/tasks/session";
import type { Flavor } from "@/vim";

export const SETTINGS_KEY = "vimonkeytype.settings";
export const SETTINGS_VERSION = 1;

/** Limits for custom durations and task counts. */
export const MAX_SECONDS = 3600;
export const MAX_TASKS = 500;

export interface Settings {
  readonly groups: readonly GroupId[];
  readonly test: TestConfig;
  readonly hints: boolean;
  /** Which editor's defaults to practice: Neovim's, or Vim's. */
  readonly flavor: Flavor;
  /** Where the texts to practice on come from. May be none. */
  readonly sources: readonly SourceId[];
}

export const DEFAULT_SETTINGS: Settings = {
  groups: DEFAULT_GROUPS,
  test: DEFAULT_TEST,
  hints: true,
  flavor: "neovim",
  sources: SOURCES.map((s) => s.id),
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function wholeIn(value: unknown, min: number, max: number): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
  );
}

function readTest(value: unknown): TestConfig | null {
  if (!isRecord(value)) return null;
  switch (value.mode) {
    case "time":
      return wholeIn(value.seconds, 1, MAX_SECONDS)
        ? { mode: "time", seconds: value.seconds }
        : null;
    case "goal":
      if (value.kind === "document") {
        return GOAL_PRESETS.includes(value.count as DocumentSize)
          ? {
              mode: "goal",
              kind: "document",
              count: value.count as DocumentSize,
            }
          : null;
      }
      return value.kind === "tasks" && wholeIn(value.count, 1, MAX_TASKS)
        ? { mode: "goal", kind: "tasks", count: value.count }
        : null;
    case "unlimited":
      return { mode: "unlimited" };
    default:
      return null;
  }
}

function readGroups(value: unknown): GroupId[] | null {
  if (!Array.isArray(value)) return null;
  const offered = new Set(PRACTICE_GROUPS.map((g) => g.id));
  const groups = value.filter(
    (g): g is GroupId => isGroupId(g) && offered.has(g),
  );
  // Keep catalog order and drop duplicates.
  const ordered = PRACTICE_GROUPS.map((g) => g.id).filter((id) =>
    groups.includes(id),
  );
  return ordered.length > 0 ? ordered : null;
}

function readSources(value: unknown): SourceId[] | null {
  if (!Array.isArray(value)) return null;
  return SOURCES.map((s) => s.id).filter((id) => value.includes(id));
}

/** Reads stored settings of any known version into the current shape. */
export function migrateSettings(raw: unknown): Settings {
  if (!isRecord(raw) || raw.version !== SETTINGS_VERSION) {
    return DEFAULT_SETTINGS;
  }
  return {
    groups: readGroups(raw.groups) ?? DEFAULT_SETTINGS.groups,
    test: readTest(raw.test) ?? DEFAULT_SETTINGS.test,
    hints: typeof raw.hints === "boolean" ? raw.hints : DEFAULT_SETTINGS.hints,
    flavor:
      raw.flavor === "vim" || raw.flavor === "neovim"
        ? raw.flavor
        : DEFAULT_SETTINGS.flavor,
    sources: readSources(raw.sources) ?? DEFAULT_SETTINGS.sources,
  };
}

/** `localStorage`, or null where the browser blocks site data. */
function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadSettings(): Settings {
  try {
    const text = storage()?.getItem(SETTINGS_KEY);
    return text ? migrateSettings(JSON.parse(text)) : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: Settings): void {
  try {
    storage()?.setItem(
      SETTINGS_KEY,
      JSON.stringify({ version: SETTINGS_VERSION, ...settings }),
    );
  } catch {
    // Storage can be blocked or full; settings then last for this visit.
  }
}
