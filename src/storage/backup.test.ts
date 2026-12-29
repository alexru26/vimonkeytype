import { describe, expect, it } from "vitest";
import { MAX_OWN_TEXTS, type OwnText } from "@/content/own";
import type { Preset } from "@/skills/presets";
import type { ResultRecord } from "@/stats/record";
import {
  additions,
  readBackup,
  writeBackup,
  type BackupData,
  type ReadBackup,
} from "./backup";
import { DEFAULT_SETTINGS } from "./settings";

const PRESET: Preset = { name: "mine", groups: ["join", "macros"] };
const TEXT: OwnText = { name: "a", language: "english", lines: ["one two"] };
const RESULT: ResultRecord = {
  schema: 1,
  date: "2026-01-02T03:04:05.678Z",
  test: { mode: "time", seconds: 30 },
  groups: ["word-motions"],
  hints: true,
  flavor: "neovim",
  sources: ["go", "own"],
  results: {
    tasks: 1,
    durationMs: 30_000,
    tasksPerMinute: 2,
    efficiency: 1,
    keystrokes: 2,
    optimal: 2,
    msPerTask: 30_000,
    mistakes: 0,
    byGroup: [
      { group: "word-motions", tasks: 1, efficiency: 1, msPerTask: 900 },
    ],
  },
  tasks: [
    {
      task: 0,
      kind: "move",
      optimal: 2,
      keystrokes: 2,
      ms: 900,
      groups: ["word-motions"],
      mistakes: 0,
    },
  ],
};
const DATA: BackupData = {
  settings: { ...DEFAULT_SETTINGS, hints: false, mappings: "nnoremap a b" },
  theme: "dark",
  palette: "gruvbox",
  presets: [PRESET],
  texts: [TEXT],
  results: [RESULT],
};
const NOTHING = { presets: [], texts: [], results: [] };

function read(source: string): ReadBackup {
  const backup = readBackup(source);
  if (typeof backup === "string") throw new Error(backup);
  return backup;
}

describe("backups", () => {
  it("read back as they were written, without the ids of this browser", () => {
    const stored = {
      ...DATA,
      presets: [{ id: 7, ...PRESET }],
      texts: [{ id: 8, ...TEXT }],
      results: [{ id: 9, ...RESULT }],
    };
    const backup = read(writeBackup(stored, new Date(0)));
    expect(backup).toEqual({ data: DATA, unreadable: 0 });
  });

  it("are told from other files and from newer ones", () => {
    expect(readBackup("not json")).toBe("not a backup");
    expect(readBackup("null")).toBe("not a backup");
    expect(readBackup('{"version":1}')).toBe("not a backup");
    expect(readBackup('{"app":"vimonkeytype","version":2}')).toBe(
      "newer version",
    );
  });

  it("leave out and count what cannot be read", () => {
    const source = JSON.stringify({
      app: "vimonkeytype",
      version: 1,
      presets: [PRESET, { name: "x" }],
      texts: [TEXT, { ...TEXT, lines: ["y".repeat(80)] }, 5],
      results: "none",
    });
    const { data, unreadable } = read(source);
    expect(data).toMatchObject({
      presets: [PRESET],
      texts: [TEXT],
      results: [],
    });
    expect(data.settings).toBeNull();
    expect(unreadable).toBe(3);
  });
});

describe("settings in a backup", () => {
  const settingsOf = (settings: unknown) => {
    const { data, unreadable } = read(
      JSON.stringify({ app: "vimonkeytype", version: 1, settings }),
    );
    return [data.settings, unreadable];
  };

  it("are left out and counted when of another version or damaged", () => {
    expect(settingsOf({ version: 99, hints: false })).toEqual([null, 1]);
    expect(settingsOf({ hints: false })).toEqual([null, 1]);
    expect(settingsOf({ version: 1, hints: "no" })).toEqual([null, 1]);
    expect(settingsOf("none")).toEqual([null, 1]);
  });

  it("hold only the ones that can be read, never a default", () => {
    expect(
      settingsOf({ version: 1, hints: false, mappings: 5, test: {} }),
    ).toEqual([{ hints: false }, 0]);
  });
});

describe("additions", () => {
  it("add everything once, and nothing the second time", () => {
    const twice = { ...DATA, texts: [TEXT, TEXT] };
    expect(additions(NOTHING, twice)).toMatchObject({
      presets: [PRESET],
      texts: [TEXT],
      results: [RESULT],
      textsLeftOut: 0,
    });
    expect(additions(DATA, twice)).toMatchObject(NOTHING);
  });

  it("stop at the limits and say how many are left out", () => {
    const many = Array.from({ length: 5 }, (_, i) => ({
      ...TEXT,
      name: `new ${i}`,
    }));
    const current = {
      ...NOTHING,
      texts: Array.from({ length: MAX_OWN_TEXTS - 2 }, (_, i) => ({
        ...TEXT,
        name: `old ${i}`,
      })),
    };
    const added = additions(current, { ...NOTHING, texts: many });
    expect(added.texts).toEqual(many.slice(0, 2));
    expect(added.textsLeftOut).toBe(3);
  });
});
