import { describe, expect, it } from "vitest";
import {
  OPERATORS,
  createState,
  parseKeys,
  step,
  type NormalCommand,
} from "@/vim";
import { COMMANDS, GROUPS, hintable } from "./catalog";
import { CHEAT_SHEET, playExample } from "./cheatsheet";

/** A command as the cheat sheet lists it: `v_I` as `I`. */
function listed(command: NormalCommand): string {
  const name = command.replace(/^[vi]_/, "");
  return name === "<Tab>" ? "<C-i>" : name;
}

describe("the cheat sheet", () => {
  it("lists every command hints or the picker name", () => {
    for (const { id, keys } of GROUPS) {
      const lines = CHEAT_SHEET[id].map((e) => e.keys);
      const has = (key: string) =>
        lines.some((line) =>
          line.replace("{range}", "").includes(key.replace("{motion}", "")),
        );
      const commands = (Object.keys(COMMANDS) as NormalCommand[]).filter(
        (c) => COMMANDS[c].group === id && hintable(c),
      );
      // Sequential counting is only for blocks, and rare.
      const missing = commands
        .filter((c) => !c.startsWith("g<C-") && c !== "v_O")
        .map(listed)
        .filter((c) => !has(c));
      expect(missing, id).toEqual([]);
      expect(keys.length).toBeGreaterThan(0);
    }
  });

  it("has examples that run to their end without an error", () => {
    for (const { id, neovimOnly } of GROUPS) {
      for (const { keys, example } of CHEAT_SHEET[id]) {
        if (!example) continue;
        for (const flavor of ["neovim", "vim"] as const) {
          if (neovimOnly && flavor === "vim") continue;
          const { before, after } = playExample(example, flavor);
          const name = `${flavor} ${id} ${keys}`;
          expect(after.message, name).toBeNull();
          expect(after.pending, name).toEqual([]);
          expect(after.cmdline, name).toBeNull();
          let state = createState(before.lines, before.cursor, before.options);
          for (const key of parseKeys(example.keys)) {
            const result = step(state, key);
            expect(result.failed, `${name} at ${key}`).toBe(false);
            state = result.state;
          }
        }
      }
    }
  });

  it("shows the examples as expected", () => {
    const shown = Object.fromEntries(
      GROUPS.map(({ id }) => [
        id,
        CHEAT_SHEET[id].flatMap(({ example }) => {
          if (!example) return [];
          const { after } = playExample(example, "neovim");
          const lines = [...after.lines];
          const { line, col } = after.cursor;
          const text = lines[line] ?? "";
          lines[line] = `${text.slice(0, col)}|${text.slice(col)}`;
          return [`${example.before} ${example.keys} ${lines.join("\n")}`];
        }),
      ]),
    );
    expect(shown).toMatchSnapshot();
  });

  it("covers every operator", () => {
    const lines = Object.values(CHEAT_SHEET).flatMap((e) =>
      e.map((x) => x.keys),
    );
    for (const op of OPERATORS)
      expect(lines.some((line) => line.startsWith(op))).toBe(true);
  });
});
