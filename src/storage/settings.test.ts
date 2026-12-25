import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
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

  it("ignores an unknown version", () => {
    expect(migrateSettings({ version: 99, hints: false })).toEqual(
      DEFAULT_SETTINGS,
    );
  });
});
