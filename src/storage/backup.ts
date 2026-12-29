/**
 * A backup of everything the site keeps in the browser, as JSON, and adding
 * one back. Presets, texts and results are only ever added: what is already
 * there stays, and importing the same backup twice adds nothing. The settings,
 * theme and palette are replaced (see `restoreBackup`).
 */
import {
  MAX_NAME,
  MAX_OWN_TEXTS,
  readTexts,
  type OwnText,
} from "@/content/own";
import { MAX_PRESETS, readPreset, type Preset } from "@/skills/presets";
import { isRecord, readRecords, type ResultRecord } from "@/stats/record";
import { readSettings, versioned, type Settings } from "./settings";

const APP = "vimonkeytype";
const VERSION = 1;

/** What people make and earn, besides their settings. */
export interface Kept {
  readonly presets: readonly Preset[];
  readonly texts: readonly OwnText[];
  readonly results: readonly ResultRecord[];
}

export interface BackupData extends Kept {
  readonly settings: Settings;
  /** Light, dark or system, and the colors. */
  readonly theme: string;
  readonly palette: string;
}

/** The backup file's text. */
export function writeBackup(data: BackupData, date: Date): string {
  return JSON.stringify({
    app: APP,
    version: VERSION,
    date: date.toISOString(),
    settings: versioned(data.settings),
    theme: data.theme,
    palette: data.palette,
    presets: data.presets.map(({ name, groups }) => ({ name, groups })),
    texts: data.texts.map(({ name, language, lines }) => ({
      name,
      language,
      lines,
    })),
    // `readRecords` leaves out the ids, which belong to this browser.
    results: readRecords(data.results),
  });
}

/** What is wrong with a file that is no backup this version can read. */
export type BackupProblem = "not a backup" | "newer version";

/** A backup read, and how many of its items could not be. */
export interface ReadBackup {
  readonly data: Omit<BackupData, "settings"> & {
    /** Those that can be read, or null when none can. */
    readonly settings: Partial<Settings> | null;
  };
  readonly unreadable: number;
}

function list(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

/** Reads a backup file. Items it cannot read are left out and counted. */
export function readBackup(source: string): ReadBackup | BackupProblem {
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch {
    return "not a backup";
  }
  if (!isRecord(raw) || raw.app !== APP || typeof raw.version !== "number")
    return "not a backup";
  if (raw.version > VERSION) return "newer version";
  const presets = list(raw.presets)
    .map(readPreset)
    .filter((p) => p !== null);
  const texts = readTexts(
    list(raw.texts).map((t, id) => (isRecord(t) ? { ...t, id } : t)),
  )
    .filter((t) => t.name.length <= MAX_NAME)
    .map(({ name, language, lines }) => ({ name, language, lines }));
  const results = readRecords(list(raw.results));
  const settings = readSettings(raw.settings);
  const lostSettings = raw.settings !== undefined && settings === null;
  const given =
    (lostSettings ? 1 : 0) +
    list(raw.presets).length +
    list(raw.texts).length +
    list(raw.results).length;
  return {
    data: {
      settings,
      theme: typeof raw.theme === "string" ? raw.theme : "",
      palette: typeof raw.palette === "string" ? raw.palette : "",
      presets,
      texts,
      results,
    },
    unreadable: given - presets.length - texts.length - results.length,
  };
}

/** The items of `incoming` that are not in `current`, each once. */
function missing<T>(
  current: readonly T[],
  incoming: readonly T[],
  key: (item: T) => string,
): T[] {
  const known = new Set(current.map(key));
  return incoming.filter((item) => {
    const mine = key(item);
    if (known.has(mine)) return false;
    known.add(mine);
    return true;
  });
}

/** What an import adds, and how much the limits keep out. */
export interface Additions extends Kept {
  readonly presetsLeftOut: number;
  readonly textsLeftOut: number;
}

/** What `backup` has that `current` does not, within the limits. */
export function additions(current: Kept, backup: Kept): Additions {
  const presets = missing(current.presets, backup.presets, (p) =>
    JSON.stringify([p.name, [...p.groups].sort()]),
  );
  const texts = missing(current.texts, backup.texts, (t) =>
    JSON.stringify([t.name, t.language, t.lines]),
  );
  const presetRoom = Math.max(0, MAX_PRESETS - current.presets.length);
  const textRoom = Math.max(0, MAX_OWN_TEXTS - current.texts.length);
  return {
    presets: presets.slice(0, presetRoom),
    texts: texts.slice(0, textRoom),
    // Two tests cannot end in the same millisecond with the same results.
    results: missing(current.results, backup.results, (r) =>
      JSON.stringify([r.date, r.test, r.results]),
    ),
    presetsLeftOut: Math.max(0, presets.length - presetRoom),
    textsLeftOut: Math.max(0, texts.length - textRoom),
  };
}
