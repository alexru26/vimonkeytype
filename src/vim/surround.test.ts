import { describe, expect, it } from "vitest";
import {
  NEOVIM_OPTIONS,
  createState,
  feedKeys,
  formatKeys,
  searchHighlights,
  selectionRows,
  step,
  surroundHighlights,
  type EditorState,
  type NormalCommand,
  type Position,
} from "./index";

const OPTIONS = { ...NEOVIM_OPTIONS, surround: true };

function start(
  lines: readonly string[],
  cursor: Position = { line: 0, col: 0 },
): EditorState {
  return createState(lines, cursor, OPTIONS);
}

/** The first line after typing `keys` on `line` from `col`. */
function typed(line: string, keys: string, col = 0): string | undefined {
  return feedKeys(start([line], { line: 0, col }), keys).lines[0];
}

// The differential tests compare every command with the plugin itself. These
// show what each one is for, without Neovim.
describe("surrounds", () => {
  it.each([
    ["ysiw)", "one two", "(one) two"],
    ["ysiw(", "one two", "( one ) two"],
    ["ys2w]", "one two three", "[one two] three"],
    ['yss"', "  one two  ", '  "one two"  '],
    ["ysiwtem<CR>", "one two", "<em>one</em> two"],
    ['ysiwta href="x"<CR>', "one", '<a href="x">one</a>'],
    ["ysiwflen<CR>", "one two", "len(one) two"],
  ])("adds with %s", (keys, line, want) => {
    expect(typed(line, keys)).toBe(want);
  });

  it.each([
    ["ds)", "f(one two)", "fone two"],
    ["ds(", "( one )", "one"],
    ['ds"', 'say "one two"', "say one two"],
    ["dst", "<b>one</b> two", "one two"],
    ["dsf", "len(one) + 1", "one + 1"],
    ["2ds)", "((one))", "one"],
  ])("deletes with %s", (keys, line, want) => {
    expect(typed(line, keys, 2)).toBe(want);
  });

  it.each([
    [`cs"'`, 'say "one"', "say 'one'"],
    ["cs)]", "(one)", "[one]"],
    ["cs]{", "[one]", "{ one }"],
    ["cs)tb<CR>", "(one)", "<b>one</b>"],
    ["cstem<CR>", '<b id="x">one</b>', '<em id="x">one</em>'],
    ["csfmax<CR>", "len(one)", "max(one)"],
  ])("changes with %s", (keys, line, want) => {
    expect(typed(line, keys, 1)).toBe(want);
  });

  it("repeats each kind with .", () => {
    expect(typed("one two", "ysiw)W.")).toBe("(one) (two)");
    expect(typed("(one) [(two)]", "ds)f(.")).toBe("one [two]");
    expect(typed('"one" "two"', 'cs"\'f".')).toBe("'one' 'two'");
  });

  it("goes around a selection with S", () => {
    expect(typed("one two three", "veeS)")).toBe("(one two) three");
    const lines = ["one", "two", "three"];
    expect(feedKeys(start(lines), "VjS}").lines).toEqual([
      "{",
      "one",
      "two",
      "}",
      "three",
    ]);
    expect(feedKeys(start(lines), "<C-v>jS|").lines).toEqual([
      "|o|ne",
      "|t|wo",
      "three",
    ]);
  });

  it("asks for a name on the command line, and Escape leaves it", () => {
    const asking = feedKeys(start(["one two"]), "ysiwt");
    expect(asking.mode).toBe("cmdline");
    expect(asking.cmdline?.prompt).toBe("Enter the HTML tag: ");
    // The name typed is not taken for a search.
    expect(searchHighlights(feedKeys(asking, "one"), 0, 0).size).toBe(0);
    const left = feedKeys(asking, "em<Esc>");
    expect(left.mode).toBe("normal");
    expect(left.lines).toEqual(["one two"]);
    expect(left.surround.prompt).toBeNull();
  });

  it.each([
    ["2ysiw", "2ysiw"],
    ["ys/two<CR>", "ys/two<CR>"],
    ["$2ys?one<CR>", "2ys?one<CR>"],
    ["ys/two<CR><Esc>.", "."],
    ["ys2w<Esc>.", "."],
  ])("keeps what was typed while it waits after %s", (keys, pending) => {
    const state = feedKeys(start(["one two one two"]), keys);
    expect(state.surround.prompt).not.toBeNull();
    expect(formatKeys(state.pending)).toBe(pending);
    expect(feedKeys(state, ")").pending).toEqual([]);
    expect(feedKeys(state, "<Esc>").pending).toEqual([]);
  });

  it("ends one that :norm leaves waiting after a search", () => {
    const lines = ["one two", "one two"];
    const state = feedKeys(start(lines), ":%norm ys/two<C-v><CR><CR>");
    expect(state.lines).toEqual(lines);
    expect(state.surround.prompt).toBeNull();
    expect(feedKeys(state, "x").lines).not.toEqual(lines);
  });

  it("is undone in one step", () => {
    const state = feedKeys(start(["one two"]), "ysiw)");
    expect(feedKeys(state, "u").lines).toEqual(["one two"]);
  });

  it("shows what it waits to surround or change", () => {
    const shown = (keys: string) => {
      const state = feedKeys(start(['say "one"'], { line: 0, col: 5 }), keys);
      return surroundHighlights(state).map((selection) =>
        selectionRows(state.lines, selection, 4).get(0),
      );
    };
    expect(shown("ysiw")).toEqual([{ from: 5, to: 8, lineBreak: false }]);
    expect(shown('cs"')).toEqual([
      { from: 4, to: 5, lineBreak: false },
      { from: 8, to: 9, lineBreak: false },
    ]);
    expect(shown("ds")).toEqual([]);
    expect(shown("ysiw)")).toEqual([]);
  });

  it("checks the command and what it works on against the skills", () => {
    const run = (keys: string[], allowed: NormalCommand[]) => {
      let state = start(["one two"]);
      for (const key of keys) {
        const result = step(state, key, (c) => allowed.includes(c));
        if (result.blocked) return result.blocked;
        state = result.state;
      }
      return state.lines[0];
    };
    const keys = [..."ysiw)"];
    expect(run(keys, ["ys"])).toBe("iw");
    expect(run(keys, ["iw"])).toBe("ys");
    expect(run(keys, ["ys", "iw"])).toBe("(one) two");
    // The whole line is part of the command, not a skill of its own.
    expect(run([..."yss)"], ["ys"])).toBe("(one two)");
  });

  it("leaves S and the other keys alone without the plugin", () => {
    const plain = createState(["(one) two"], { line: 0, col: 0 });
    expect(feedKeys(plain, "veS").mode).toBe("insert");
    expect(feedKeys(plain, "ds)").lines).toEqual(["(one) two"]);
  });
});
