import { describe, expect, it } from "vitest";
import { createState, feed, feedKeys, parseNormal, step } from ".";

describe("createState", () => {
  it("rejects an empty buffer and a cursor outside it", () => {
    expect(() => createState([], { line: 0, col: 0 })).toThrow();
    expect(() => createState(["a"], { line: 1, col: 0 })).toThrow();
  });

  it("clamps the column into the line, as vim does", () => {
    expect(createState(["abc"], { line: 0, col: 9 }).cursor).toEqual({
      line: 0,
      col: 2,
    });
  });

  it("rejects a 'tabstop' or 'shiftwidth' below 1", () => {
    const options = { tabstop: 4, shiftwidth: 4, expandtab: true };
    const at = { line: 0, col: 0 };
    expect(() => createState(["a"], at, { ...options, tabstop: 0 })).toThrow();
    expect(() =>
      createState(["a"], at, { ...options, shiftwidth: 2.5 }),
    ).toThrow();
  });

  it("indents with spaces under 'expandtab'", () => {
    const options = { tabstop: 4, shiftwidth: 4, expandtab: true };
    const state = feedKeys(
      createState(["    x"], { line: 0, col: 4 }, options),
      "o<Tab>y<Esc>",
    );
    expect(state.lines).toEqual(["    x", "        y"]);
  });
});

describe("feed", () => {
  it("never changes the state it is given", () => {
    const before = createState(["hello world"], { line: 0, col: 0 });
    const snapshot = structuredClone(before);
    const after = feedKeys(before, "wiX<Esc>");
    expect(before).toEqual(snapshot);
    expect(after.lines).toEqual(["hello Xworld"]);
  });

  it("keeps a partly typed command pending until it completes", () => {
    let state = createState(["one two three"], { line: 0, col: 0 });
    state = feed(state, "2");
    expect(state.pending).toEqual(["2"]);
    state = feed(state, "w");
    expect(state.pending).toEqual([]);
    expect(state.cursor.col).toBe(8);
  });

  it("drops an invalid command without moving", () => {
    const state = feedKeys(createState(["abc"], { line: 0, col: 1 }), "gz");
    expect(state.pending).toEqual([]);
    expect(state.cursor).toEqual({ line: 0, col: 1 });
  });

  it("enters and leaves insert mode", () => {
    const inserting = feedKeys(createState(["abc"], { line: 0, col: 1 }), "a");
    expect(inserting.mode).toBe("insert");
    expect(inserting.cursor.col).toBe(2);
    const done = feedKeys(inserting, "xy<Esc>");
    expect(done.mode).toBe("normal");
    expect(done.lines).toEqual(["abxyc"]);
    expect(done.cursor.col).toBe(3);
  });

  it("undoes and redoes a change as a whole", () => {
    const start = createState(["abc"], { line: 0, col: 0 });
    const changed = feedKeys(start, "Ax<CR>y<Esc>");
    expect(changed.lines).toEqual(["abcx", "y"]);
    expect(feedKeys(changed, "u").lines).toEqual(["abc"]);
    expect(feedKeys(changed, "u<C-r>").lines).toEqual(["abcx", "y"]);
  });
});

describe("counted inserts", () => {
  // Each repeat used to recurse and re-measure the whole line, so a large
  // count overflowed the stack or took minutes.
  it("handles a large count on a line with wide characters", () => {
    const state = feedKeys(
      createState(["é日"], { line: 0, col: 0 }),
      "20000ix<Esc>",
    );
    expect(state.lines).toEqual(["x".repeat(20000) + "é日"]);
    expect(state.cursor).toEqual({ line: 0, col: 19999 });
    expect(state.mode).toBe("normal");
  });

  it("handles a large count of opened lines", () => {
    const state = feedKeys(
      createState(["a"], { line: 0, col: 0 }),
      "5000oé<Esc>",
    );
    expect(state.lines).toEqual(["a", ...Array<string>(5000).fill("é")]);
    expect(state.cursor).toEqual({ line: 5000, col: 0 });
  });
});

describe("parseNormal", () => {
  it("reads counts, multi-key commands and arguments", () => {
    expect(parseNormal(["1", "2", "g", "g"])).toEqual({
      status: "complete",
      parsed: { count0: 12, command: "gg" },
    });
    expect(parseNormal(["f", "<Tab>"])).toEqual({
      status: "complete",
      parsed: { count0: 0, command: "f", char: "\t" },
    });
    expect(parseNormal(["0"])).toEqual({
      status: "complete",
      parsed: { count0: 0, command: "0" },
    });
  });

  it("knows when more keys are needed and when a command can never complete", () => {
    const waiting = { status: "incomplete", operator: false };
    expect(parseNormal(["3"])).toEqual(waiting);
    expect(parseNormal(["g"])).toEqual(waiting);
    expect(parseNormal(["t"])).toEqual(waiting);
    // An operator waits for what it works on.
    const operating = { status: "incomplete", operator: true };
    expect(parseNormal(["d"])).toEqual(operating);
    expect(parseNormal(["2", "g", "U", "i"])).toEqual(operating);
    expect(parseNormal(["d", "2"])).toEqual(operating);
    // `r` after an operator cancels it, as in Neovim.
    expect(parseNormal(["d", "r"])).toEqual({ status: "invalid" });
    expect(parseNormal(["g", "x"])).toEqual({ status: "invalid" });
    expect(parseNormal(["f", "<Esc>"])).toEqual({ status: "invalid" });
    expect(parseNormal(["K"])).toEqual({ status: "invalid" });
  });

  it("caps the count like Neovim", () => {
    const keys = Array.from("9999999999w");
    expect(parseNormal(keys)).toEqual({
      status: "complete",
      parsed: { count0: 99_999_999, command: "w" },
    });
  });
});

describe("recording a macro with commands filtered", () => {
  it("leaves a blocked command out of the recording", () => {
    const noDelete = (c: string) => c !== "dw" && c !== "d";
    let state = createState(["one two three"], { line: 0, col: 0 });
    for (const key of ["q", "a", "2", "d", "w", "w", "q"]) {
      state = step(state, key, (c) => noDelete(c)).state;
    }
    expect(state.registers.values.a?.lines).toEqual(["w"]);
  });

  it("leaves a blocked insert-mode key out, but keeps the rest", () => {
    let state = createState(["one"], { line: 0, col: 0 });
    for (const key of ["q", "a", "A", "x", "<C-w>", "y", "<Esc>", "q"]) {
      state = step(state, key, (c) => c !== "i_<C-w>").state;
    }
    expect(state.registers.values.a?.lines).toEqual(["Axy\u001b"]);
  });
});

describe("macros that run on and on", () => {
  const at = { line: 0, col: 0 };
  const lines = ["one two", "three four", "five"];

  it("stops a macro that runs itself and never fails", () => {
    for (const body of ["A;<Esc>", "x", "~"]) {
      const state = feedKeys(createState(lines, at), `qaqqa${body}@aq@a`);
      expect(state.mode).toBe("normal");
      expect(state.pending).toEqual([]);
      expect(state.lines.slice(1)).toEqual(lines.slice(1));
      expect(feedKeys(state, "j0x").lines[1]).toBe("hree four");
    }
  });

  it("ends a macro that runs itself where a command fails", () => {
    const moved = feedKeys(createState(lines, at), "qaqqaj@aq@a");
    expect(moved.cursor).toEqual({ line: 2, col: 0 });
    const changed = feedKeys(createState(lines, at), "qaqqaA;<Esc>j@aq@a");
    expect(changed.lines).toEqual(["one two;", "three four;", "five;"]);
  });

  it("runs a macro with a huge count until a command fails", () => {
    const state = feedKeys(createState(lines, at), "qaA;<Esc>jq99999999@a");
    expect(state.lines).toEqual(["one two;", "three four;", "five;"]);
    const nested = feedKeys(
      createState(lines, at),
      "qaqqaA;<Esc>99999999@aq@a",
    );
    expect(nested.mode).toBe("normal");
    expect(feedKeys(createState(lines, at), "qaq99999999@a").lines).toEqual(
      lines,
    );
  });

  it("runs every copy of a counted macro inside one with a huge count", () => {
    const long = ["a".repeat(30), "b".repeat(34), "c".repeat(32)];
    for (const count of ["9", "9999", "99999999"]) {
      const keys = `qbxqqa10@bjqgg${count}@a`;
      const { lines: left } = feedKeys(createState(long, at), keys);
      expect(left.map((line) => line.length)).toEqual([9, 24, 22]);
    }
  });

  it("runs a macro on after `.` repeats `~`, a put or `<C-a>` in Vim", () => {
    const run = (text: string[], keys: string) => ({
      vim: feedKeys(createState(text, at, { flavor: "vim" }), keys).lines,
      neovim: feedKeys(createState(text, at), keys).lines,
    });
    expect(run(["a", "b", "c", "d"], "~qaj.q2@a")).toEqual({
      vim: ["A", "B", "C", "D"],
      neovim: ["A", "B", "C", "d"],
    });
    expect(run(["a", "b", "c", "d"], "ylpqaj.q2@a")).toEqual({
      vim: ["aa", "ba", "ca", "da"],
      neovim: ["aa", "ba", "ca", "d"],
    });
    expect(run(["5", "5", "5", "5"], "<C-a>qaj.q2@a")).toEqual({
      vim: ["6", "6", "6", "6"],
      neovim: ["6", "6", "6", "5"],
    });
  });

  it("stops a macro that runs itself on selected lines", () => {
    const state = feedKeys(createState(lines, at), "qaqqaxV@aq@a");
    expect(state.message).toBe("E169: Command too recursive");
    expect(state.mode).toBe("normal");
    expect(state.lines).toEqual(["", "three four", "five"]);
  });
});
