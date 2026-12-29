import { describe, expect, it } from "vitest";
import { GROUPS, allowedCommands, type GroupId } from "@/skills/catalog";
import {
  createState,
  sameSelection,
  selectedLines,
  selectionOf,
  selectionRows,
  step,
  withSelection,
  type EditorState,
} from "@/vim";
import { MAX_EDIT_KEYS, idleGroups, partners, unmetPartners } from "./edit";
import { MAX_EX_KEYS } from "./ex";
import { MAX_MACRO_KEYS } from "./macro";
import { MAX_REGISTER_KEYS } from "./registers";
import {
  MAX_KEYS,
  MIN_KEYS,
  TASKS_PER_TEXT,
  practiceOptions,
} from "./movement";
import { seededRandom } from "./random";
import { TaskStream, resolveTask, taskDocument, workingGroups } from "./stream";
import { NoTaskError, type Task, type TaskStart, type TripTask } from "./task";

/**
 * Types a task's hint, or another, from where it starts. Returns the editor
 * it leaves, and how many of a trip's targets it visited in order.
 */
function playTask(
  task: Task,
  groups: readonly GroupId[],
  from: TaskStart = { ...task.start, topline: task.topline },
  hint = task.hint,
): { state: EditorState; visited: number } {
  const allowed = allowedCommands(groups);
  const options = practiceOptions("neovim", task.language, groups);
  let state = createState(task.lines, from, options, from.topline);
  if (task.kind === "select" && task.from) {
    state = withSelection(state, task.from);
  }
  let visited = 0;
  for (const s of hint) {
    for (const key of s.keys) {
      const result = step(state, key, (c) => allowed.has(c));
      expect(result.blocked).toBeNull();
      state = result.state;
      const next = task.kind === "trip" ? task.targets[visited] : undefined;
      if (
        next &&
        state.pending.length === 0 &&
        state.cursor.line === next.line &&
        state.cursor.col === next.col
      )
        visited++;
    }
  }
  return { state, visited };
}

function playHint(
  task: Task,
  groups: readonly GroupId[],
  from?: TaskStart,
  hint = task.hint,
): EditorState {
  return playTask(task, groups, from, hint).state;
}

function checkTask(task: Task, groups: readonly GroupId[]): void {
  expect(task.optimal).toBeGreaterThanOrEqual(MIN_KEYS);
  expect(task.optimal).toBeLessThanOrEqual(
    task.kind === "edit"
      ? task.shape === "fixed"
        ? Math.max(MAX_MACRO_KEYS, MAX_REGISTER_KEYS, MAX_EX_KEYS)
        : MAX_EDIT_KEYS
      : task.kind === "trip"
        ? MAX_KEYS + 5
        : MAX_KEYS,
  );
  expect(task.hint.reduce((n, s) => n + s.keys.length, 0)).toBe(task.optimal);
  for (const g of task.groups) expect(groups).toContain(g);
  const end = playHint(task, groups);
  expect(end.pending).toEqual([]);
  if (task.kind === "select") {
    const selection = selectionOf(end);
    expect(
      selection && sameSelection(task.lines, selection, task.target, 4),
    ).toBe(true);
    expect(end.lines).toEqual(task.lines);
    expect(createState(task.lines, end.cursor).cursor).toEqual(task.end);
    return;
  }
  expect(end.mode).toBe("normal");
  expect(end.cursor).toEqual(task.end);
  if (task.kind === "move") {
    expect(end.cursor).toEqual(task.target);
    expect(task.lines[task.target.line]?.charAt(task.target.col)).not.toBe(" ");
  } else if (task.kind === "trip") {
    expect(playTask(task, groups).visited).toBe(task.targets.length);
    expect(end.lines).toEqual(task.lines);
  } else {
    expect(end.lines).toEqual(task.target);
    expect(task.target).not.toEqual(task.lines);
  }
}

/** Checks a run of tasks chains: each starts where the last one ends. */
function checkChain(tasks: readonly Task[]): void {
  for (const [n, task] of tasks.entries()) {
    const previous = tasks[n - 1];
    if (!previous || task.snippetId !== previous.snippetId) continue;
    expect(task.start).toEqual(previous.end);
    expect(task.lines).toEqual(
      previous.kind === "edit" ? previous.target : previous.lines,
    );
  }
}

const MOVEMENT = GROUPS.filter((g) => g.category === "movement").map(
  (g) => g.id,
);
const EDITING = GROUPS.filter(
  (g) => g.category !== "movement" && g.category !== "visual",
).map((g) => g.id);

// Each new text costs the solvers a cold start of a second or more.
const SLOW = { timeout: 300_000 };

describe("TaskStream with movement", SLOW, () => {
  it("makes solvable tasks of 2 to 8 keys that chain from target to target", () => {
    const groups: GroupId[] = ["basic-movement", "word-motions"];
    const stream = new TaskStream(groups, seededRandom(1));
    const tasks: Task[] = [];
    for (let n = 0; n < 12; n++) {
      const task = stream.next();
      expect(task.kind).toBe("move");
      checkTask(task, groups);
      const previous = tasks.at(-1);
      if (previous && n % TASKS_PER_TEXT === 0) {
        expect(task.snippetId).not.toBe(previous.snippetId);
      }
      tasks.push(task);
    }
    checkChain(tasks);
  });

  it("gives every selected group its turn", () => {
    const groups: GroupId[] = [
      "basic-movement",
      "find-in-line",
      "line-jumps",
      "sentences-paragraphs",
    ];
    const stream = new TaskStream(groups, seededRandom(7));
    const used = new Set<GroupId>();
    for (let n = 0; n < 16; n++) {
      const task = stream.next();
      checkTask(task, groups);
      for (const g of task.groups) used.add(g);
    }
    expect([...used].sort()).toEqual([...groups].sort());
  });

  it("works with each movement group on its own", () => {
    for (const g of workingGroups(MOVEMENT).filter(
      (id) => idleGroups([id]).length === 0,
    )) {
      const stream = new TaskStream([g], seededRandom(3));
      for (let n = 0; n < 3; n++) checkTask(stream.next(), [g]);
    }
  });

  it("makes round trips for marks with a way out", () => {
    const groups: GroupId[] = [
      "marks-jumplist",
      "basic-movement",
      "line-jumps",
    ];
    const stream = new TaskStream(groups, seededRandom(3));
    const trips: Task[] = [];
    for (let n = 0; n < 60 && trips.length < 2; n++) {
      const task = stream.next();
      checkTask(task, groups);
      if (task.kind === "trip") trips.push(task);
    }
    expect(trips.length).toBe(2);
    for (const trip of trips) {
      if (trip.kind !== "trip") continue;
      expect(trip.groups).toContain("marks-jumplist");
      expect(trip.targets.at(1)).toEqual(trip.start);
    }
  });

  it("makes round trips with each partner of marks alone", () => {
    for (const g of partners("marks-jumplist").flat()) {
      const groups: GroupId[] = ["marks-jumplist", g];
      const stream = new TaskStream(groups, seededRandom(5));
      let made = false;
      for (let n = 0; n < 20 && !made; n++) {
        const task = stream.next();
        checkTask(task, groups);
        made = task.kind === "trip";
      }
      expect(made, g).toBe(true);
    }
  });

  it("mixes short and longer tasks", () => {
    // With every group selected nothing is more than 4 keys away, so this
    // uses fewer groups.
    const stream = new TaskStream(
      ["basic-movement", "word-motions"],
      seededRandom(11),
    );
    const lengths = new Set<number>();
    for (let n = 0; n < 30; n++) lengths.add(stream.next().optimal);
    expect(Math.min(...lengths)).toBeLessThanOrEqual(3);
    expect(Math.max(...lengths)).toBeGreaterThanOrEqual(5);
  });

  it("is the same for the same seed", () => {
    const groups = [...MOVEMENT, "delete-operator", "change-operator"] as const;
    const a = new TaskStream(groups, seededRandom(5));
    const b = new TaskStream(groups, seededRandom(5));
    for (let n = 0; n < 4; n++) expect(a.next()).toEqual(b.next());
  });

  it("refuses an empty selection", () => {
    expect(() => new TaskStream([], seededRandom(1))).toThrow(NoTaskError);
  });
});

describe("TaskStream with editing", SLOW, () => {
  it("makes edit tasks of each editing group with movement", () => {
    for (const g of workingGroups(EDITING)) {
      const groups: GroupId[] = [
        "basic-movement",
        "word-motions",
        "delete-operator",
        "insert-append",
        g,
      ];
      for (const set of unmetPartners(g, groups)) groups.push(set[0] ?? g);
      const stream = new TaskStream([g, ...groups], seededRandom(13));
      const tasks: Task[] = [];
      // Up to two rounds of turns, until the group's own turn uses it.
      const round = new Set([g, ...groups]).size;
      while (tasks.length < 2 * round) {
        const task = stream.next();
        checkTask(task, groups);
        tasks.push(task);
        if (task.groups.includes(g)) break;
      }
      checkChain(tasks);
      expect(tasks.at(-1)?.groups, g).toContain(g);
    }
  });

  it("places edits at the cursor without movement", () => {
    const groups: GroupId[] = [
      "delete-operator",
      "change-operator",
      "word-objects",
    ];
    const stream = new TaskStream(groups, seededRandom(17));
    const tasks: Task[] = [];
    for (let n = 0; n < 6; n++) {
      const task = stream.next();
      expect(task.kind).toBe("edit");
      checkTask(task, groups);
      tasks.push(task);
    }
    checkChain(tasks);
  });

  it("repeats a change with dot", () => {
    const groups: GroupId[] = ["word-motions", "delete-operator", "dot-repeat"];
    const stream = new TaskStream(groups, seededRandom(19));
    let repeated = false;
    for (let n = 0; n < 6; n++) {
      const task = stream.next();
      checkTask(task, groups);
      if (task.hint.some((s) => s.keys.includes("."))) repeated = true;
    }
    expect(repeated).toBe(true);
  });

  it("repeats indents on lines not yet changed", () => {
    // A repeat landing on a line an earlier indent changed has no plan, and
    // searching for one kept the next task waiting for many seconds.
    const groups: GroupId[] = ["dot-repeat", "indent", "basic-movement"];
    let repeats = 0;
    for (const seed of [1, 2]) {
      const stream = new TaskStream(groups, seededRandom(seed));
      for (let n = 0; n < 12; n++) {
        const task = stream.next();
        checkTask(task, groups);
        if (task.hint.some((s) => s.keys.includes("."))) repeats++;
      }
    }
    expect(repeats).toBeGreaterThan(0);
  });

  it("makes a text-object task on each of its turns with only delete", () => {
    const groups: GroupId[] = ["word-objects", "delete-operator"];
    let objects = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const stream = new TaskStream(groups, seededRandom(seed));
      for (let n = 0; n < 8; n++) {
        const task = stream.next();
        checkTask(task, groups);
        expect(task.kind === "edit" && task.shape).toBe("single");
        if (task.groups.includes("word-objects")) objects++;
      }
    }
    // Half of the turns are its own, and others may use it too.
    expect(objects).toBeGreaterThanOrEqual(28);
  });

  it("yanks a text object and puts it with only yank and put", () => {
    const groups: GroupId[] = ["word-objects", "yank-put"];
    const stream = new TaskStream(groups, seededRandom(5));
    let objects = false;
    for (let n = 0; n < 8; n++) {
      const task = stream.next();
      checkTask(task, groups);
      if (task.groups.includes("word-objects")) {
        objects = true;
        expect(task.kind === "edit" && task.shape).toBe("put");
      }
    }
    expect(objects).toBe(true);
  });

  it("makes register tasks once no partner is missing", () => {
    const selections: [GroupId, GroupId[]][] = [
      ["named-registers", ["named-registers", "yank-put", "basic-movement"]],
      [
        "insert-put",
        ["insert-put", "yank-put", "insert-append", "word-motions"],
      ],
    ];
    for (const [g, groups] of selections) {
      expect(idleGroups(groups.slice(0, -1)), g).toEqual([g]);
      expect(idleGroups(groups), g).toEqual([]);
      const stream = new TaskStream(groups, seededRandom(7));
      let made = false;
      for (let n = 0; n < 100 && !made; n++) {
        const task = stream.next();
        checkTask(task, groups);
        made = task.groups.includes(g);
      }
      expect(made, g).toBe(true);
    }
  });

  it("leaves groups without their partners idle", () => {
    expect(
      idleGroups(["word-objects", "dot-repeat", "basic-movement"]),
    ).toEqual(["word-objects", "dot-repeat"]);
    expect(idleGroups(["insert-editing", "open-line"])).toEqual([]);
    expect(
      idleGroups(["dot-repeat", "word-objects", "yank-put", "basic-movement"]),
    ).toEqual(["dot-repeat"]);
    expect(idleGroups(["dot-repeat", "delete-operator"])).toEqual([
      "dot-repeat",
    ]);
    expect(
      idleGroups(["dot-repeat", "delete-operator", "basic-movement"]),
    ).toEqual([]);
    expect(idleGroups(["insert-editing", "delete-operator"])).toEqual([
      "insert-editing",
    ]);
    expect(() => new TaskStream(["word-objects"], seededRandom(1))).toThrow(
      NoTaskError,
    );
    const stream = new TaskStream(
      ["word-objects", "basic-movement"],
      seededRandom(1),
    );
    for (let n = 0; n < 3; n++) expect(stream.next().kind).toBe("move");
  });
});

describe("TaskStream with ex commands", SLOW, () => {
  const EX = GROUPS.filter((g) => g.category === "ex").map((g) => g.id);

  it("mixes them with other skills, and chains the tasks", () => {
    const groups: GroupId[] = [...EX, "basic-movement", "insert-append"];
    const stream = new TaskStream(groups, seededRandom(5));
    const tasks = Array.from({ length: 40 }, () => stream.next());
    for (const task of tasks) checkTask(task, groups);
    checkChain(tasks);
    const used = new Set(
      tasks.flatMap((t) => (t.kind === "edit" && t.ex ? t.groups : [])),
    );
    for (const g of EX) expect(used, g).toContain(g);
  });

  it("makes tasks of each group that needs no other alone", () => {
    for (const g of EX.filter((id) => id !== "ex-normal")) {
      const stream = new TaskStream([g], seededRandom(9));
      for (let n = 0; n < 12; n++) {
        const task = stream.next();
        checkTask(task, [g]);
        expect(task.kind === "edit" && task.ex, g).toBeTruthy();
      }
    }
    expect(() => new TaskStream(["ex-normal"], seededRandom(1))).toThrow(
      NoTaskError,
    );
  });

  it("solves them again from every other line with the same command", () => {
    const groups: GroupId[] = [...EX, "case-operators", "line-jumps"];
    const stream = new TaskStream(groups, seededRandom(12));
    let solved = 0;
    for (let n = 0; n < 24; n++) {
      const task = stream.next();
      if (task.kind !== "edit" || !task.ex) continue;
      for (let line = 0; line < task.lines.length; line++) {
        const from = { line, col: 0, topline: 0 };
        const result = resolveTask(groups, task, from);
        expect(result).not.toBeNull();
        if (!result) continue;
        const end = playHint(task, groups, from, result.hint);
        expect(end.lines).toEqual(task.target);
        expect(end.cursor).toEqual(result.end);
        const keys = result.hint.flatMap((s) => s.keys);
        expect(keys).toHaveLength(result.optimal);
        expect(keys.join("")).toContain(task.ex.command.slice(1));
        solved++;
      }
    }
    expect(solved).toBeGreaterThan(60);
  });
});

describe("TaskStream with visual mode", SLOW, () => {
  const MOVES: GroupId[] = ["basic-movement", "word-motions"];

  function tasksOf(groups: GroupId[], count: number, seed = 31): Task[] {
    const stream = new TaskStream(groups, seededRandom(seed));
    const tasks = Array.from({ length: count }, () => stream.next());
    for (const task of tasks) checkTask(task, groups);
    checkChain(tasks);
    return tasks;
  }

  it("asks for a selection in the mode of each group", () => {
    for (const [g, mode] of [
      ["visual-char", "visual"],
      ["visual-line", "visual-line"],
      ["visual-block", "visual-block"],
    ] as const) {
      const tasks = tasksOf([...MOVES, g], 12);
      const selects = tasks.filter((t) => t.kind === "select");
      expect(selects.length, g).toBeGreaterThan(0);
      for (const task of selects) {
        expect(task.target.mode).toBe(mode);
        expect(task.from).toBeNull();
        expect(task.groups).toContain(g);
      }
    }
  });

  it("never asks to select a single word", () => {
    const groups: GroupId[] = [...MOVES, "visual-char", "delete-operator"];
    const tasks = [1, 2, 3, 4, 5].flatMap((seed) => tasksOf(groups, 80, seed));
    let within = 0;
    for (const task of tasks) {
      if (task.kind !== "select") continue;
      const { top, bottom } = selectedLines(task.target);
      if (top !== bottom) continue;
      within++;
      const row = selectionRows(task.lines, task.target, 4).get(top);
      expect(task.lines[top]?.slice(row?.from, row?.to)).toMatch(/\w\W+\w/);
    }
    expect(within).toBeGreaterThan(0);
  });

  it("splits a visual group's turns between selecting and editing", () => {
    const groups: GroupId[] = ["basic-movement", "visual-line", "indent"];
    const tasks = tasksOf(groups, 90);
    const selects = tasks.filter((t) => t.kind === "select").length;
    const edits = tasks.filter((t) => t.kind === "edit" && t.visual).length;
    expect(selects + edits).toBeGreaterThanOrEqual(28);
    expect(selects).toBeGreaterThanOrEqual(8);
    expect(edits).toBeGreaterThanOrEqual(8);
  });

  it("edits several lines at once through a selection", () => {
    const groups: GroupId[] = [
      ...MOVES,
      "visual-char",
      "visual-line",
      "visual-block",
      "delete-operator",
      "change-operator",
      "yank-put",
      "join",
      "case-operators",
      "increment",
    ];
    const edits = tasksOf(groups, 90).filter(
      (t) => t.kind === "edit" && t.visual !== null,
    );
    expect(edits.length).toBeGreaterThan(5);
    for (const task of edits) {
      if (task.kind !== "edit" || !task.visual) continue;
      const { selection } = task.visual.goal;
      const { top, bottom } = selectedLines(selection);
      expect(bottom).toBeGreaterThan(top);
      expect(task.hint.some((s) => /^(v|V|<C-v>)$/.test(s.keys.join("")))).toBe(
        true,
      );
    }
  });

  it("inserts in front of and after a block without other skills", () => {
    const tasks = tasksOf(["basic-movement", "visual-block"], 30);
    const commands = new Set(
      tasks.flatMap((t) =>
        t.kind === "edit" ? t.hint.map((s) => s.keys.join("")) : [],
      ),
    );
    expect(commands).toContain("I");
    expect(commands).toContain("A");
  });

  it("starts with a selection whose other end is wrong", () => {
    const groups: GroupId[] = [
      "basic-movement",
      "visual-line",
      "visual-extras",
    ];
    const adjusts = tasksOf(groups, 18).filter(
      (t) => t.kind === "select" && t.from,
    );
    expect(adjusts.length).toBeGreaterThan(2);
    for (const task of adjusts) {
      if (task.kind !== "select" || !task.from) continue;
      expect(task.from.cursor).toEqual(task.start);
      expect(sameSelection(task.lines, task.from, task.target, 4)).toBe(false);
      expect(task.hint.map((s) => s.keys.join(""))).toContain("o");
    }
  });

  it("goes on in the window that fixing a selection leaves", () => {
    const groups: GroupId[] = [
      "basic-movement",
      "line-jumps",
      "screen-scrolling",
      "visual-line",
      "visual-extras",
    ];
    let fixed = 0;
    for (let seed = 1; seed <= 3; seed++) {
      const stream = new TaskStream(groups, seededRandom(seed));
      let previous: Task | null = null;
      for (let n = 0; n < 30; n++) {
        const task = stream.next();
        if (
          previous?.kind === "select" &&
          previous.from &&
          previous.snippetId === task.snippetId
        ) {
          const left = playHint(previous, groups).view.topline;
          expect(task.topline).toBe(left);
          fixed++;
        }
        previous = task;
      }
    }
    expect(fixed).toBeGreaterThan(5);
  });

  it("selects text objects when no operator takes them", () => {
    const groups: GroupId[] = ["visual-char", "bracket-objects"];
    const tasks = tasksOf(groups, 6);
    for (const task of tasks) {
      expect(task.kind).toBe("select");
      expect(task.groups).toContain("bracket-objects");
    }
  });

  it("needs something to extend a selection with", () => {
    expect(idleGroups(["visual-char"])).toEqual(["visual-char"]);
    expect(idleGroups(["visual-char", "find-in-line"])).toEqual([]);
    expect(idleGroups(["visual-char", "quote-objects"])).toEqual([]);
    // A block or whole lines need to leave the line.
    expect(idleGroups(["visual-line", "visual-block", "find-in-line"])).toEqual(
      ["visual-line", "visual-block"],
    );
    expect(idleGroups(["visual-extras", "basic-movement"])).toEqual([
      "visual-extras",
    ]);
  });

  it("puts selections in a document", () => {
    const groups: GroupId[] = ["basic-movement", "visual-line"];
    const tasks = taskDocument(groups, 10, seededRandom(3));
    expect(tasks.some((t) => t.kind === "select")).toBe(true);
    for (const task of tasks) checkTask(task, groups);
    checkChain(tasks);
  });

  it("solves selections and edits through them from another cursor", () => {
    const groups: GroupId[] = [
      "basic-movement",
      "visual-line",
      "visual-block",
      "delete-operator",
    ];
    const stream = new TaskStream(groups, seededRandom(37));
    const seen = new Set<string>();
    for (let n = 0; n < 16; n++) {
      const task = stream.next();
      if (task.kind !== "select" && !(task.kind === "edit" && task.visual))
        continue;
      const from = { line: task.start.line === 0 ? 1 : 0, col: 0, topline: 0 };
      const result = resolveTask(groups, task, from);
      expect(result).not.toBeNull();
      if (!result) continue;
      const again: Task = { ...task, start: from, ...result };
      const end = playHint(again, groups);
      if (again.kind === "edit") {
        expect(end.lines).toEqual(again.target);
        expect(end.cursor).toEqual(result.end);
      } else if (again.kind === "select") {
        const selection = selectionOf(end);
        expect(
          selection && sameSelection(again.lines, selection, again.target, 4),
        ).toBe(true);
      }
      seen.add(task.kind);
    }
    expect([...seen].sort()).toEqual(["edit", "select"]);
  });
});

describe("taskDocument", SLOW, () => {
  it("makes one text of chained tasks with different targets", () => {
    const groups: GroupId[] = ["basic-movement", "word-motions"];
    const tasks = taskDocument(groups, 25, seededRandom(2));
    expect(tasks).toHaveLength(25);
    const targets = new Set(
      tasks.map((t) =>
        t.kind === "move" ? `${t.target.line}:${t.target.col}` : "",
      ),
    );
    expect(targets.size).toBe(25);
    for (const task of tasks) {
      checkTask(task, groups);
      expect(task.snippetId).toBe(tasks[0]?.snippetId);
    }
    checkChain(tasks);
  });

  it("mixes edits into a document", () => {
    const groups: GroupId[] = ["word-motions", "delete-operator"];
    const tasks = taskDocument(groups, 6, seededRandom(4));
    expect(tasks.some((t) => t.kind === "edit")).toBe(true);
    for (const task of tasks) checkTask(task, groups);
    checkChain(tasks);
  });
});

describe("resolveTask", SLOW, () => {
  it("solves a task again from another cursor", () => {
    const groups: GroupId[] = [
      "basic-movement",
      "word-motions",
      "delete-operator",
    ];
    const stream = new TaskStream(groups, seededRandom(23));
    for (let n = 0; n < 4; n++) {
      const task = stream.next();
      const from = {
        line: task.start.line === 0 ? 1 : task.start.line - 1,
        col: 0,
        topline: 0,
      };
      const result = resolveTask(groups, task, from);
      expect(result).not.toBeNull();
      if (!result) continue;
      const end = playHint(task, groups, from, result.hint);
      expect(result.hint.reduce((k, s) => k + s.keys.length, 0)).toBe(
        result.optimal,
      );
      expect(end.cursor).toEqual(result.end);
      if (task.kind === "move") expect(end.cursor).toEqual(task.target);
      else if (task.kind !== "trip") expect(end.lines).toEqual(task.target);
    }
  });

  it("keeps the marks of trips when only their window differs", () => {
    const groups: GroupId[] = [
      "marks-jumplist",
      "basic-movement",
      "line-jumps",
      "screen-scrolling",
    ];
    const stream = new TaskStream(groups, seededRandom(3));
    let solved = 0;
    for (let n = 0; n < 40; n++) {
      const task = stream.next();
      if (task.kind !== "trip") continue;
      const topline = [task.topline - 1, task.topline + 1].find(
        (t) =>
          t >= 0 &&
          createState(task.lines, task.start, {}, t).view.topline === t,
      );
      if (topline === undefined) continue;
      const from = { ...task.start, topline };
      const result = resolveTask(groups, task, from);
      const { visited } = playTask(task, groups, from, result?.hint);
      expect(visited).toBe(task.targets.length);
      // A way out by a screen command is another one from this window, after
      // which moving back may be as short as a mark.
      if (result?.groups.includes("marks-jumplist")) solved++;
    }
    expect(solved).toBeGreaterThan(3);
  });

  it("goes out again by the jumplist on a trip started elsewhere", () => {
    const groups: GroupId[] = ["marks-jumplist", "line-jumps"];
    const lines = ["one", "two", "three", "four", "five", "six"];
    const cell = (line: number) => ({ line, col: 0 });
    const [home, far] = [cell(1), cell(4)];
    const trip: TripTask = {
      kind: "trip",
      snippetId: "",
      language: "english",
      lines,
      start: home,
      topline: 0,
      targets: [far, home, far],
      hint: [],
      optimal: 0,
      groups: [],
      end: far,
    };
    const from = { ...cell(0), topline: 0 };
    const result = resolveTask(groups, trip, from);
    expect(result?.hint.map((s) => s.keys.join(""))).toEqual([
      "5G",
      "2G",
      "<C-o>",
    ]);
    expect(playTask(trip, groups, from, result?.hint).visited).toBe(3);
  });
});

describe("TaskStream on own texts", SLOW, () => {
  const ODD: Record<string, string[]> = {
    "one letter": ["x"],
    "two lines": ["foo bar", "baz"],
    "punctuation only": ["((((", "))))", "...!!!???"],
    "blank lines": ["a", "", "", "", "b"],
    "unpaired quotes": [`"" '' \`\``, `it's "odd`],
    "broken tags": ["<a><b></b></a>", "<br><p>x</p"],
    "pattern characters": ["\\/\\/ .* [a-z]", "&~\\1 $^"],
    "equal lines": Array.from({ length: 20 }, () => "same same same"),
  };

  it.each(Object.entries(ODD))("makes true tasks on %s", (_, lines) => {
    const texts = {
      sources: ["own"] as const,
      own: [{ id: "own-1", kind: "code" as const, language: "html", lines }],
    };
    const all = GROUPS.map((g) => g.id);
    for (const groups of [["basic-movement"], all] as GroupId[][]) {
      let tasks: Task[] = [];
      try {
        const stream = new TaskStream(groups, seededRandom(5), "neovim", texts);
        tasks = Array.from({ length: 6 }, () => stream.next());
      } catch (error) {
        // A text may be too small for these skills, but nothing else.
        expect(error).toBeInstanceOf(NoTaskError);
      }
      for (const task of tasks) checkTask(task, groups);
      if (lines.length > 1 && groups === all)
        expect(tasks.length).toBeGreaterThan(0);
    }
  });
});
