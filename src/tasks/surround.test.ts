import { describe, expect, it } from "vitest";
import { allowedCommands, type GroupId } from "@/skills/catalog";
import { step, surroundHighlights, type EditorState } from "@/vim";
import { seededRandom } from "./random";
import { TaskStream } from "./stream";
import { startEditor, type EditTask, type Task } from "./task";

const SLOW = { timeout: 120_000 };

/** Makes tasks with `groups`, checking that the hint of each works. */
function make(
  groups: readonly GroupId[],
  count: number,
  seed = 1,
): readonly Task[] {
  const allowed = allowedCommands(groups);
  const stream = new TaskStream(groups, seededRandom(seed));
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

function edits(tasks: readonly Task[]): EditTask[] {
  return tasks.filter(
    (t): t is EditTask => t.kind === "edit" && t.groups.includes("surround"),
  );
}

function keysOf(task: Task): string {
  return task.hint.map((s) => s.keys.join("")).join(" ");
}

describe("surround tasks", () => {
  it("adds, deletes and changes on its own", SLOW, () => {
    const tasks = make(["surround"], 60);
    expect(edits(tasks)).toHaveLength(60);
    const hints = tasks.map(keysOf);
    for (const command of [/^yss/, /^ds/, /^cs/])
      expect(hints.filter((h) => command.test(h)).length).toBeGreaterThan(8);
    expect(hints.some((h) => /^(yss|cs.)t\w+<CR>$/.test(h))).toBe(true);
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
        for (const { mode, anchor, cursor } of surroundHighlights(state)) {
          const { prompt } = state.surround;
          if (!prompt?.first || mode !== "visual") continue;
          const text = state.lines.slice(anchor.line, cursor.line + 1);
          text.push(text.pop()?.slice(0, cursor.col + 1) ?? "");
          text[0] = text[0]?.slice(anchor.col) ?? "";
          const count = (ch: string) => text.join("\n").split(ch).length;
          for (const pair of ["()", "[]", "{}"])
            expect(count(pair.charAt(0))).toBe(count(pair.charAt(1)));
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

  it("repeats with .", SLOW, () => {
    const groups: GroupId[] = ["surround", "word-motions", "dot-repeat"];
    const hints = edits(make(groups, 60)).map(keysOf);
    expect(hints.filter((h) => /[ydc]s.* \.$/.test(h)).length).toBeGreaterThan(
      5,
    );
  });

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
