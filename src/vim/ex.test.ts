import { describe, expect, it } from "vitest";
import {
  createState,
  feedKeys,
  parseKeys,
  searchHighlights,
  step,
  substitutePreview,
  type EditorState,
  type NormalCommand,
} from ".";

const lines = ["one two", "two two", "three", "two"];

function open(options: Parameters<typeof createState>[2] = {}): EditorState {
  return createState(lines, { line: 0, col: 0 }, options);
}

/** Types `keys` with only `allowed` commands, and says what was blocked. */
function typed(keys: string, allowed: readonly NormalCommand[]) {
  const blocked: NormalCommand[] = [];
  let state = open();
  for (const key of parseKeys(keys)) {
    const result = step(state, key, (c) => allowed.includes(c));
    state = result.state;
    if (result.blocked) blocked.push(result.blocked);
  }
  return { state, blocked };
}

describe("ex commands with commands filtered", () => {
  it("blocks a whole line for one command in it", () => {
    const { state, blocked } = typed(":s/one/1<CR>", [":", ":d"]);
    expect(blocked).toEqual([":s"]);
    expect(state.lines).toEqual(lines);
    expect(state.mode).toBe("normal");
    expect(typed(":d|s/two/2<CR>", [":", ":d"]).state.lines).toEqual(lines);
  });

  it("checks the command that :g runs", () => {
    expect(typed(":g/two/s/two/2<CR>", [":", ":g"]).blocked).toEqual([":s"]);
    const { state, blocked } = typed(":g/two/s/two/2<CR>", [":", ":g", ":s"]);
    expect(blocked).toEqual([]);
    expect(state.lines).toEqual(["one 2", "2 two", "three", "2"]);
  });

  it("lets :g and :v delete on their own", () => {
    const { state, blocked } = typed(":g/two/d<CR>", [":", ":g"]);
    expect(blocked).toEqual([]);
    expect(state.lines).toEqual(["three"]);
    expect(typed(":v/two/d<CR>", [":", ":v"]).blocked).toEqual([]);
    expect(typed(":d<CR>", [":", ":g"]).blocked).toEqual([":d"]);
  });

  it("checks the keys of :norm, and undoes what ran before one", () => {
    const { state, blocked } = typed(":%norm xD<CR>", [":", ":norm", "x"]);
    expect(blocked).toEqual(["D"]);
    expect(state.lines).toEqual(lines);
    expect(typed(":%norm x<CR>", [":", ":norm", "x"]).state.lines[0]).toBe(
      "ne two",
    );
  });

  it("checks the insert-mode keys of :norm", () => {
    const allowed = [":", ":norm", "A"] as const;
    for (const key of ["<C-w>", "<C-u>", "<C-h>", "<C-r>"] as const) {
      const keys = `:%norm A foo bar<C-v>${key}x<CR>`;
      const { state, blocked } = typed(keys, allowed);
      expect(blocked).toEqual([`i_${key}`]);
      expect(state.lines).toEqual(lines);
      expect(state.mode).toBe("normal");
      expect(typed(keys, [...allowed, `i_${key}`]).blocked).toEqual([]);
    }
  });

  it("checks the commands that :g and :norm run inside each other", () => {
    const keys = ":g/two/norm A!<C-v><C-w>x<CR>";
    const { state, blocked } = typed(keys, [":", ":g", ":norm", "A"]);
    expect(blocked).toEqual(["i_<C-w>"]);
    expect(state.lines).toEqual(lines);
    const nested = typed(":g/two/norm :d<C-v><CR><CR>", [":", ":g", ":norm"]);
    expect(nested.blocked).toEqual([":d"]);
    expect(nested.state.lines).toEqual(lines);
  });

  it("checks the command after a search address with a delimiter in []", () => {
    const from = createState(["a", "b/c", "d"], { line: 0, col: 0 });
    for (const [command, part] of [
      ["d", ":d"],
      ["s/b/x/", ":s"],
      ["g/b/d", ":g"],
    ] as const) {
      const run = (allowed: (c: NormalCommand) => boolean) => {
        const blocked: NormalCommand[] = [];
        let state = from;
        for (const key of parseKeys(`:/[/]/${command}<CR>`)) {
          const result = step(state, key, allowed);
          state = result.state;
          if (result.blocked) blocked.push(result.blocked);
        }
        return { state, blocked };
      };
      const { state, blocked } = run((c) => c !== part);
      expect(blocked).toEqual([part]);
      expect(state.lines).toEqual(from.lines);
      expect(run(() => true).state.lines).not.toEqual(from.lines);
    }
  });

  it("checks the register that :d names", () => {
    for (const keys of [":d a<CR>", ":g/two/d A<CR>"]) {
      const allowed = [":", ":d", ":g"] as const;
      const { state, blocked } = typed(keys, allowed);
      expect(blocked).toEqual(['"']);
      expect(state.lines).toEqual(lines);
      expect(state.registers).toEqual(open().registers);
      expect(typed(keys, [...allowed, '"']).blocked).toEqual([]);
    }
    expect(typed(":d 2<CR>", [":", ":d"]).blocked).toEqual([]);
  });

  it("allows a bare range as a jump", () => {
    const { state, blocked } = typed(":3<CR>", [":"]);
    expect(blocked).toEqual([]);
    expect(state.cursor.line).toBe(2);
  });
});

describe("messages of ex commands", () => {
  const message = (keys: string) => feedKeys(open(), keys).message;

  it("names what went wrong as Neovim does", () => {
    expect(message(":s/none/x<CR>")).toBe("E486: Pattern not found: none");
    expect(message(":foo<CR>")).toBe("E492: Not an editor command here: foo");
    expect(message(":99d<CR>")).toBe("E16: Invalid range");
  });

  it("refuses to confirm, and says so", () => {
    const state = feedKeys(open(), ":%s/two/2/gc<CR>");
    expect(state.lines).toEqual(lines);
    expect(state.message).not.toBeNull();
  });
});

describe("substitutePreview", () => {
  const preview = (keys: string, options = {}) =>
    substitutePreview(feedKeys(open(options), keys));

  it("shows the text as the :s being typed leaves it", () => {
    const shown = preview(":%s/two/2");
    expect(shown?.lines).toEqual(["one 2", "2 two", "three", "2"]);
    expect(shown?.changed).toEqual([
      { start: { line: 0, col: 4 }, end: { line: 0, col: 5 } },
      { start: { line: 1, col: 0 }, end: { line: 1, col: 1 } },
      { start: { line: 3, col: 0 }, end: { line: 3, col: 1 } },
    ]);
    expect(preview(":%s/two/2/g")?.lines[1]).toBe("2 2");
  });

  it("keeps the text until a replacement is typed", () => {
    expect(preview(":%s/two")?.lines).toEqual(lines);
    expect(preview(":%s/two/")?.lines[0]).toBe("one ");
  });

  it("changes nothing in the state", () => {
    const state = feedKeys(open(), ":%s/two/2");
    substitutePreview(state);
    expect(state.lines).toEqual(lines);
    expect(feedKeys(state, "<Esc>").lines).toEqual(lines);
  });

  it("shows nothing for other lines, no match, or in Vim", () => {
    expect(preview(":%d")).toBeNull();
    expect(preview(":s/none/x")).toBeNull();
    expect(preview("/two")).toBeNull();
    expect(preview(":%s/two/2", { flavor: "vim" })).toBeNull();
  });
});

describe("searchHighlights while an ex command is typed", () => {
  it("shows the matches in the range", () => {
    const rowsFor = (keys: string) => [
      ...searchHighlights(feedKeys(open(), keys), 0, 3).keys(),
    ];
    expect(rowsFor(":g/two")).toEqual([0, 1, 3]);
    expect(rowsFor(":2,3s/two")).toEqual([1]);
    expect(rowsFor(":d")).toEqual([]);
  });
});
