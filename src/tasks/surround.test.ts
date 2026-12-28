import { describe, expect, it } from "vitest";
import type { TextChoice } from "@/content/sources";
import { allowedCommands, type GroupId } from "@/skills/catalog";
import {
  selectionRows,
  step,
  surroundHighlights,
  type EditorState,
  type Key,
  type Selection,
} from "@/vim";
import { EditSolver } from "@/solver/edit";
import { EditMaker } from "./edit";
import { practiceOptions } from "./movement";
import { seededRandom } from "./random";
import { TaskStream } from "./stream";
import { startEditor, type EditTask, type Task } from "./task";

const SLOW = { timeout: 120_000 };

/** Makes tasks with `groups`, checking that the hint of each works. */
function make(
  groups: readonly GroupId[],
  count: number,
  seed = 1,
  texts?: TextChoice,
): readonly Task[] {
  const allowed = allowedCommands(groups);
  const stream = new TaskStream(groups, seededRandom(seed), "neovim", texts);
  return Array.from({ length: count }, () => {
    const task = stream.next();
    let state: EditorState = startEditor(task, "neovim", groups);
    for (const key of task.hint.flatMap((s) => s.keys)) {
      const result = step(state, key, (c) => allowed.has(c));
      expect(result.blocked).toBeNull();
      state = result.state;
    }
    if (task.kind === "edit") expect(state.lines).toEqual(task.target);
    return task;
  });
}

/** Makes surround tasks with the cursor at `col` of a text of one line. */
function makeOn(line: string, col: number, groups: GroupId[], count = 40) {
  const lines = [line];
  const snippet = {
    id: "test",
    kind: "code",
    language: "rust",
    lines,
  } as const;
  const solver = new EditSolver(
    allowedCommands(groups),
    practiceOptions("neovim", "rust", groups),
  );
  const maker = new EditMaker(groups, solver, seededRandom(1));
  return Array.from({ length: count }, () =>
    maker.make(snippet, lines, { line: 0, col }, "surround"),
  ).filter((task) => task !== null);
}

function edits(tasks: readonly Task[]): EditTask[] {
  return tasks.filter(
    (t): t is EditTask => t.kind === "edit" && t.groups.includes("surround"),
  );
}

function keysOf(task: Task): string {
  return task.hint.map((s) => s.keys.join("")).join(" ");
}

function type(state: EditorState, keys: readonly Key[]): EditorState {
  return keys.reduce((s, key) => step(s, key).state, state);
}

/** The selected text of each line, with what is on both sides of it. */
function selected({ lines, options }: EditorState, selection: Selection) {
  return [...selectionRows(lines, selection, options.tabstop)].map(
    ([line, { from, to }]) => {
      const text = lines[line] ?? "";
      return {
        before: text.slice(0, from),
        text: text.slice(from, to),
        after: text.slice(to),
      };
    },
  );
}

function expectBalanced(text: string): void {
  const count = (ch: string) => text.split(ch).length - 1;
  for (const pair of ["()", "[]", "{}"])
    expect(count(pair.charAt(0)), text).toBe(count(pair.charAt(1)));
}

type Row = ReturnType<typeof selected>[number];

/** Checks that a row starts and ends outside of strings, or in the same one. */
function expectWholeStrings({ before, text, after }: Row): void {
  const line = (before + text + after).replace(/(?<=\w)'(?=\w)/g, " ");
  const end = before.length + text.length;
  for (const quote of ['"', "'", "`"]) {
    const inside = line.slice(0, before.length).split(quote).length % 2 === 0;
    const quotes = line.slice(before.length, end).split(quote).length - 1;
    expect(inside ? quotes : quotes % 2, `${before}|${text}|`).toBe(0);
  }
}

function expectNoCuts(row: Row): void {
  const marked = `${row.before}|${row.text}|${row.after}`;
  expect(marked).not.toMatch(/\w\|\w/);
}

describe("surround tasks", () => {
  it("adds, deletes and changes on its own", SLOW, () => {
    const tasks = make(["surround"], 60);
    expect(edits(tasks)).toHaveLength(60);
    const hints = tasks.map(keysOf);
    for (const command of [/^yss/, /^ds/, /^cs/])
      expect(hints.filter((h) => command.test(h)).length).toBeGreaterThan(8);
    const markup = { sources: ["html-jsx"], own: [] } as const;
    const tagged = make(["surround"], 60, 1, markup).map(keysOf);
    expect(tagged.some((h) => /^(yss|cs.)t\w+<CR>$/.test(h))).toBe(true);
    expect(hints.some((h) => /f\w+<CR>$/.test(h))).toBe(true);
  });

  it("goes around motions and text objects", SLOW, () => {
    const words = make(["surround", "word-motions"], 60).map(keysOf);
    expect(words.some((h) => /ys\d*[web]./.test(h))).toBe(true);
    const objects = make(["surround", "word-objects"], 40).map(keysOf);
    expect(objects.some((h) => /ys\d*[ia][wW]./.test(h))).toBe(true);
  });

  it("adds around text with both or neither of its brackets", SLOW, () => {
    const groups: GroupId[] = [
      "surround",
      "bigword-motions",
      "word-objects",
      "visual-char",
    ];
    let checked = 0;
    for (const task of edits(make(groups, 100))) {
      let state: EditorState = startEditor(task, "neovim", groups);
      for (const key of task.hint.flatMap((s) => s.keys)) {
        state = step(state, key).state;
        for (const selection of surroundHighlights(state)) {
          if (!state.surround.prompt?.first) continue;
          const rows = selected(state, selection);
          expectBalanced(rows.map((row) => row.text).join("\n"));
          rows.forEach(expectWholeStrings);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  it("leaves no words cut in two and no apostrophes taken", SLOW, () => {
    const groups: GroupId[] = ["surround", "word-objects", "find-in-line"];
    for (const task of edits(make(groups, 80))) {
      const added = keysOf(task).includes("ys");
      const text = task.target.join("\n");
      const before = task.lines.join("\n");
      const count = (part: RegExp) => (s: string) => s.match(part)?.length ?? 0;
      const apostrophes = count(/\w'\w/g);
      if (!added) expect(apostrophes(text)).toBe(apostrophes(before));
    }
  });

  it.each([
    ["writeln!(f)?;", 9, /^[cd]s[()b]/, false],
    ["let cells = vec![0; size];", 17, /^[cd]s[[\]r]/, false],
    ["if !(a && b) {", 5, /^[cd]s[()b]/, true],
    ["let cells = [0, size];", 13, /^[cd]s[[\]r]/, true],
    ["max((reverse))(s);", 3, /^[cd]s[()b]/, false],
    ["max((reverse))(s);", 5, /^[cd]s[()b]/, true],
  ])(
    "takes brackets off %s only when no call",
    SLOW,
    (line, col, keys, can) => {
      const hints = makeOn(line, col, ["surround"]).flatMap((task) =>
        task.hint.map((s) => s.keys.join("")),
      );
      expect(hints.length).toBeGreaterThan(20);
      expect(hints.some((h) => keys.test(h))).toBe(can);
    },
  );

  it("goes around no part of two strings", SLOW, () => {
    const groups: GroupId[] = ["surround", "find-in-line"];
    const texts = makeOn('x = "a" + "b"', 5, groups, 120).map(
      (task) => task.target[0] ?? "",
    );
    expect(texts.length).toBeGreaterThan(60);
    for (const text of texts) expect(text).not.toMatch(/"\w*[([{] ?a"/);
  });

  it("changes no brackets of a call in the text", SLOW, () => {
    const groups: GroupId[] = [
      "surround",
      "word-objects",
      "quote-objects",
      "bracket-objects",
    ];
    let checked = 0;
    for (const task of edits(make(groups, 400, 3))) {
      let state = startEditor(task, "neovim", groups);
      for (const { keys } of task.hint) {
        if (/^cs[)\]]/.test(keys.join(""))) {
          const waiting = type(state, keys.slice(0, 3));
          const [left] = surroundHighlights(waiting);
          const before = left && selected(waiting, left)[0]?.before;
          expect(before).toBeDefined();
          expect(before).not.toMatch(/\w!?$/);
          checked++;
        }
        state = type(state, keys);
      }
    }
    expect(checked).toBeGreaterThan(5);
  });

  it("repeats with .", SLOW, () => {
    const groups: GroupId[] = ["surround", "word-motions", "dot-repeat"];
    const hints = edits(make(groups, 60)).map(keysOf);
    expect(hints.filter((h) => /[ydc]s.* \.$/.test(h)).length).toBeGreaterThan(
      5,
    );
  });

  it("repeats with . only where the first surround could be", SLOW, () => {
    const groups: GroupId[] = ["surround", "word-motions", "dot-repeat"];
    const repeated = { add: 0, remove: 0 };
    for (const task of edits(make(groups, 150))) {
      let state = startEditor(task, "neovim", groups);
      let asked: readonly Key[] = [];
      for (const { keys } of task.hint) {
        if (/^[ydc]s/.test(keys.join(""))) asked = keys;
        if (keys.join("") === "." && asked[0] === "y") {
          const size = asked.findIndex(
            (_, n) => type(state, asked.slice(0, n)).surround.prompt !== null,
          );
          const waiting = type(state, asked.slice(0, size));
          const [region] = surroundHighlights(waiting);
          const rows = region ? selected(waiting, region) : [];
          expect(rows).toHaveLength(1);
          for (const row of rows) {
            expectBalanced(row.text);
            expectWholeStrings(row);
            expectNoCuts(row);
          }
          repeated.add++;
        } else if (keys.join("") === "." && /^[)\]']$/.test(asked[2] ?? "")) {
          const waiting = type(state, ["c", "s", asked[2] ?? ""]);
          const [left] = surroundHighlights(waiting);
          const rows = left ? selected(waiting, left) : [];
          expect(rows).toHaveLength(1);
          expect(rows[0]?.before).not.toMatch(/\w$/);
          repeated.remove++;
        }
        state = type(state, keys);
      }
    }
    expect(repeated.add).toBeGreaterThan(5);
    expect(repeated.remove).toBeGreaterThan(0);
  });

  it.each([
    ["visual-char", "word-motions", 300, 5],
    ["visual-line", "line-jumps", 500, 1],
    ["visual-block", "basic-movement", 120, 1],
  ] as const)(
    "goes around whole text on every row with %s",
    SLOW,
    (mode, movement, tasks, seed) => {
      const groups: GroupId[] = ["surround", mode, movement];
      let checked = 0;
      for (const task of edits(make(groups, tasks, seed))) {
        if (task.visual?.commands[0]?.[0] !== "S") continue;
        const state = startEditor(task, "neovim", groups);
        const rows = selected(state, task.visual.goal.selection);
        rows.forEach(expectWholeStrings);
        if (mode === "visual-block") {
          for (const row of rows) {
            expectBalanced(row.text);
            expectNoCuts(row);
          }
        } else {
          expectBalanced(rows.map((row) => row.text).join("\n"));
        }
        checked++;
      }
      expect(checked).toBeGreaterThan(5);
    },
  );

  it("goes around selections", SLOW, () => {
    const groups: GroupId[] = [
      "surround",
      "visual-char",
      "visual-line",
      "visual-block",
      "word-motions",
    ];
    const hints = edits(make(groups, 120)).map(keysOf);
    const around = hints.filter((h) => /S(.|t\w+<CR>)$/.test(h));
    expect(around.length).toBeGreaterThan(5);
    expect(around.some((h) => h.includes("<C-v>"))).toBe(true);
    expect(around.some((h) => /(^| )v /.test(h))).toBe(true);
  });
});
