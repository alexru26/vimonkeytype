/**
 * Settings kept in localStorage: the skill selection, the test type, the
 * hints toggle, the editor flavor, the text sources and the key mappings.
 * Stored with a schema version; anything unreadable falls back to the
 * default, field by field.
 */
import { SOURCES, type SourceId } from "@/content/sources";
import {
  DEFAULT_GROUPS,
  PRACTICE_GROUPS,
  isGroupId,
  type GroupId,
} from "@/skills/catalog";
import { isRecord, readTest } from "@/stats/record";
import { DEFAULT_TEST, type TestConfig } from "@/tasks/session";
import type { Flavor } from "@/vim";

export const SETTINGS_KEY = "vimonkeytype.settings";
export const SETTINGS_VERSION = 1;

/** Limits for custom durations and task counts. */
export const MAX_SECONDS = 3600;
export const MAX_TASKS = 500;

/** How long the key mappings may be, in characters. */
export const MAX_MAPPINGS = 10_000;

export interface Settings {
  readonly groups: readonly GroupId[];
  readonly test: TestConfig;
  readonly hints: boolean;
  /** Which editor's defaults to practice: Neovim's, or Vim's. */
  readonly flavor: Flavor;
  /** Where the texts to practice on come from. May be none. */
  readonly sources: readonly SourceId[];
  /** The person's own key mappings, as vimrc lines. */
  readonly mappings: string;
}

export const DEFAULT_SETTINGS: Settings = {
  groups: DEFAULT_GROUPS,
  test: DEFAULT_TEST,
  hints: true,
  flavor: "neovim",
  sources: SOURCES.map((s) => s.id),
  mappings: "",
};

/** Reads a test within the limits for custom sizes. */
function readLimitedTest(value: unknown): TestConfig | null {
  const test = readTest(value);
  if (test?.mode === "time" && test.seconds > MAX_SECONDS) return null;
  if (test?.mode === "goal" && test.count > MAX_TASKS) return null;
  return test;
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
    test: readLimitedTest(raw.test) ?? DEFAULT_SETTINGS.test,
    hints: typeof raw.hints === "boolean" ? raw.hints : DEFAULT_SETTINGS.hints,
    flavor:
      raw.flavor === "vim" || raw.flavor === "neovim"
        ? raw.flavor
        : DEFAULT_SETTINGS.flavor,
    sources: readSources(raw.sources) ?? DEFAULT_SETTINGS.sources,
    mappings:
      typeof raw.mappings === "string" && raw.mappings.length <= MAX_MAPPINGS
        ? raw.mappings
        : DEFAULT_SETTINGS.mappings,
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

/** The settings with their schema version, as they are stored. */
export function versioned(settings: Settings): Settings & { version: number } {
  return { version: SETTINGS_VERSION, ...settings };
}

export function saveSettings(settings: Settings): void {
  try {
    storage()?.setItem(SETTINGS_KEY, JSON.stringify(versioned(settings)));
  } catch {
    // Storage can be blocked or full; settings then last for this visit.
  }
}
