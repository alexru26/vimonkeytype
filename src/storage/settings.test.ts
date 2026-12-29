import { describe, expect, it } from "vitest";
import { SOURCES } from "@/content/sources";
import {
  DEFAULT_SETTINGS,
  MAX_MAPPINGS,
  SETTINGS_VERSION,
  migrateSettings,
} from "./settings";

const v = SETTINGS_VERSION;

describe("migrateSettings", () => {
  it("defaults to basic and word motions, 30 seconds and hints on", () => {
    expect(migrateSettings(null)).toEqual({
      groups: ["basic-movement", "word-motions"],
      test: { mode: "time", seconds: 30 },
      hints: true,
      flavor: "neovim",
      sources: SOURCES.map((s) => s.id),
      mappings: "",
    });
  });

  it("reads every test type", () => {
    for (const test of [
      { mode: "time", seconds: 90 },
      { mode: "goal", kind: "tasks", count: 40 },
      { mode: "goal", kind: "document", count: 25 },
      { mode: "unlimited" },
    ]) {
      expect(migrateSettings({ version: v, test }).test).toEqual(test);
    }
  });

  it("falls back field by field on bad values", () => {
    const read = migrateSettings({
      version: v,
      groups: ["find-in-line", "bogus", "basic-movement", "find-in-line"],
      test: { mode: "goal", kind: "document", count: 12 },
      hints: "yes",
    });
    // Catalog order, unknown and duplicate groups dropped.
    expect(read.groups).toEqual(["basic-movement", "find-in-line"]);
    expect(read.test).toEqual(DEFAULT_SETTINGS.test);
    expect(read.hints).toBe(true);
    expect(migrateSettings({ version: v, groups: [] }).groups).toEqual(
      DEFAULT_SETTINGS.groups,
    );
    expect(
      migrateSettings({ version: v, test: { mode: "time", seconds: 0 } }).test,
    ).toEqual(DEFAULT_SETTINGS.test);
  });

  it("keeps the text sources known, in order, or none", () => {
    const read = (sources: unknown) =>
      migrateSettings({ version: v, sources }).sources;
    expect(read(["own", "bogus", "go", "own"])).toEqual(["go", "own"]);
    expect(read([])).toEqual([]);
    // Settings from before there were sources have them all.
    expect(read(undefined)).toEqual(DEFAULT_SETTINGS.sources);
  });

  it("keeps key mappings, up to their limit", () => {
    const read = (mappings: unknown) =>
      migrateSettings({ version: v, mappings }).mappings;
    expect(read("inoremap jk <Esc>")).toBe("inoremap jk <Esc>");
    expect(read("x".repeat(MAX_MAPPINGS + 1))).toBe("");
    expect(read(undefined)).toBe("");
  });

  it("ignores an unknown version", () => {
    expect(migrateSettings({ version: 99, hints: false })).toEqual(
      DEFAULT_SETTINGS,
    );
  });
});
