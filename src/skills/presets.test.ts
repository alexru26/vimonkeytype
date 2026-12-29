import { describe, expect, it } from "vitest";
import { idleGroups } from "@/tasks/edit";
import type { Flavor } from "@/vim";
import { GROUPS, flavorGroups, practiceGroups } from "./catalog";
import {
  BUILT_IN_PRESETS,
  presetOf,
  readPresets,
  skillsLabel,
} from "./presets";

const FLAVORS: readonly Flavor[] = ["neovim", "vim"];

describe("built-in presets", () => {
  it("leave no skill without tasks, in either flavor", () => {
    for (const preset of BUILT_IN_PRESETS) {
      for (const flavor of FLAVORS)
        expect(
          idleGroups(flavorGroups(preset.groups, flavor)),
          preset.name,
        ).toEqual([]);
    }
  });

  it("differ from each other in both flavors", () => {
    for (const flavor of FLAVORS) {
      for (const preset of BUILT_IN_PRESETS)
        expect(presetOf(preset.groups, flavor, [])).toBe(preset);
    }
  });

  it("have each skill once", () => {
    for (const { groups } of BUILT_IN_PRESETS)
      expect(new Set(groups).size).toBe(groups.length);
  });
});

describe("skillsLabel", () => {
  it("names the preset, own ones first, whatever the order", () => {
    const own = [
      { name: "mine", groups: ["word-motions", "basic-movement"] as const },
    ];
    const groups = ["basic-movement", "word-motions"] as const;
    expect(skillsLabel(groups, "neovim", own)).toBe("mine");
    expect(skillsLabel(groups, "neovim", [])).toBe("beginner movement");
  });

  it("ignores skills the flavor does not have", () => {
    const vim = GROUPS.filter((g) => !g.neovimOnly).map((g) => g.id);
    expect(skillsLabel(vim, "vim", [])).toBe("everything");
    expect(skillsLabel(vim, "neovim", [])).not.toBe("everything");
  });

  it("ignores skills that cannot be practiced here", () => {
    const kept = new Set(["insert-editing"] as const);
    const rest = GROUPS.map((g) => g.id).filter(
      (id) => id !== "insert-editing",
    );
    expect(skillsLabel(rest, "neovim", [])).not.toBe("everything");
    expect(skillsLabel(rest, "neovim", [], kept)).toBe("everything");
    const own = [{ name: "mine", groups: ["insert-editing"] as const }];
    expect(presetOf(["insert-editing"], "neovim", own, kept)).toBeNull();
  });

  it("names a skill or two, and counts more by category", () => {
    expect(skillsLabel(["macros", "join"], "neovim", [])).toBe("join, macros");
    const [movement, editing] = (["movement", "editing"] as const).map(
      (id) => practiceGroups(id, "neovim").length,
    );
    expect(skillsLabel(["join", "word-motions", "search"], "neovim", [])).toBe(
      `movement 2/${movement}, editing 1/${editing}`,
    );
    expect(skillsLabel(["surround"], "vim", [])).toBe("no skills");
  });

  it("counts a skill that cannot be practiced here only when chosen", () => {
    const kept = new Set(["insert-editing"] as const);
    const insertion = practiceGroups("insertion", "neovim").map((g) => g.id);
    const n = insertion.length;
    const rest = insertion.filter((id) => id !== "insert-editing");
    expect(skillsLabel(rest, "neovim", [])).toBe(`insertion ${n - 1}/${n}`);
    expect(skillsLabel(rest, "neovim", [], kept)).toBe(
      `insertion ${n - 1}/${n - 1}`,
    );
    expect(skillsLabel(insertion, "neovim", [], kept)).toBe(
      `insertion ${n}/${n}`,
    );
  });
});

describe("readPresets", () => {
  it("keeps known skills in catalog order and drops what is of no use", () => {
    expect(
      readPresets([
        { id: 1, name: " a ", groups: ["macros", "nope", "join", "join"] },
        { id: 2, name: "", groups: ["join"] },
        { id: 3, name: "b", groups: ["nope"] },
        { name: "c", groups: ["join"] },
        { id: 4, name: "x".repeat(41), groups: ["join"] },
        null,
        "text",
      ]),
    ).toEqual([{ id: 1, name: "a", groups: ["join", "macros"] }]);
  });
});
