import { describe, expect, it } from "vitest";
import type { GroupId } from "@/skills/catalog";
import { parseKeys, parseMappings, type Selection } from "@/vim";
import {
  addTasks,
  blockedMessage,
  currentTask,
  isWaiting,
  newSession,
  pressKey,
  resolved,
  results,
  staleHint,
  stopWaiting,
  tick,
  type Session,
  type TestConfig,
} from "./session";
import { resolveTask } from "./stream";
import type { EditTask, MoveTask, SelectTask, TripTask } from "./task";

const LINES = ["one two three", "four five six"];
const GROUPS: GroupId[] = ["basic-movement", "word-motions"];

function task(
  start: [number, number],
  target: [number, number],
  hint: string,
  groups: GroupId[] = ["word-motions"],
  lines: readonly string[] = LINES,
): MoveTask {
  return {
    kind: "move",
    snippetId: lines === LINES ? "t" : "u",
    language: "english",
    topline: 0,
    // Every task gets its own copy, as tasks sent from a worker do.
    lines: [...lines],
    start: { line: start[0], col: start[1] },
    target: { line: target[0], col: target[1] },
    end: { line: target[0], col: target[1] },
    hint: [],
    optimal: parseKeys(hint).length,
    groups,
  };
}

function edit(
  start: [number, number],
  target: readonly string[],
  end: [number, number],
  hint: string,
  lines: readonly string[] = LINES,
): EditTask {
  return {
    kind: "edit",
    snippetId: "t",
    language: "english",
    topline: 0,
    lines: [...lines],
    start: { line: start[0], col: start[1] },
    target: [...target],
    end: { line: end[0], col: end[1] },
    hint: [{ keys: parseKeys(hint), groups: ["delete-operator"] }],
    optimal: parseKeys(hint).length,
    groups: ["delete-operator"],
    shape: "single",
    edits: 1,
    visual: null,
  };
}

function select(
  start: [number, number],
  target: Selection,
  from: Selection | null = null,
): SelectTask {
  return {
    kind: "select",
    snippetId: "t",
    language: "english",
    topline: 0,
    lines: [...LINES],
    start: { line: start[0], col: start[1] },
    target,
    from,
    end: target.cursor,
    hint: [],
    optimal: 2,
    groups: ["visual-char"],
  };
}

function region(
  mode: Selection["mode"],
  anchor: [number, number],
  cursor: [number, number],
): Selection {
  return {
    mode,
    anchor: { line: anchor[0], col: anchor[1] },
    cursor: { line: cursor[0], col: cursor[1] },
    toLineEnd: false,
  };
}

function type(session: Session, keys: string, at: number): Session {
  let s = session;
  for (const key of parseKeys(keys)) s = pressKey(s, key, at);
  return s;
}

const TASKS = [
  task([0, 0], [0, 8], "2w"),
  task([0, 8], [1, 0], "w"),
  task([1, 0], [1, 10], "2w"),
];

function ready(test: TestConfig = { mode: "goal", kind: "tasks", count: 3 }) {
  return addTasks(newSession(test, GROUPS, true), TASKS);
}

describe("session", () => {
  it("waits for tasks, then for the first key to start", () => {
    const empty = newSession({ mode: "time", seconds: 30 }, GROUPS, true);
    expect(empty.phase).toBe("loading");
    expect(pressKey(empty, "w", 0)).toBe(empty);
    const s = ready();
    expect(s.phase).toBe("ready");
    expect(s.editor?.cursor).toEqual({ line: 0, col: 0 });
    const started = pressKey(s, "w", 1000);
    expect(started.phase).toBe("running");
    expect(started.startedAt).toBe(1000);
  });

  it("records finished tasks and moves on from the target", () => {
    let s = type(ready(), "w", 1000);
    s = type(s, "w", 1500);
    expect(s.records).toHaveLength(1);
    expect(s.records[0]).toEqual({
      task: 0,
      kind: "move",
      optimal: 2,
      keystrokes: 2,
      ms: 500,
      groups: ["word-motions"],
      mistakes: 0,
    });
    expect(currentTask(s)).toBe(s.tasks[1]);
    expect(s.editor?.cursor).toEqual({ line: 0, col: 8 });
  });

  it("starts each task with a placed cursor", () => {
    // `$` remembers the end of line, which `j` would otherwise follow.
    const tasks = [task([0, 0], [0, 12], "$"), task([0, 12], [1, 12], "j")];
    let s = addTasks(
      newSession({ mode: "unlimited" }, [...GROUPS, "line-positions"], false),
      tasks,
    );
    s = type(s, "$", 0);
    expect(s.index).toBe(1);
    expect(s.editor?.setCurswant).toBe(true);
    s = type(s, "j", 10);
    expect(s.editor?.cursor).toEqual({ line: 1, col: 12 });
  });

  it("counts every key, blocked ones too, and ends a goal test", () => {
    let s = type(ready(), "llb2w", 0);
    expect(s.blocked).toBeNull();
    s = type(s, "$", 100);
    expect(s.blocked?.command).toBe("$");
    s = type(s, "w", 200);
    s = type(s, "2w", 300);
    expect(s.phase).toBe("finished");
    const r = results(s);
    expect(r.tasks).toBe(3);
    expect(r.keystrokes).toBe(5 + 1 + 1 + 2);
    expect(r.optimal).toBe(5);
    expect(r.efficiency).toBeCloseTo(5 / 9);
    expect(r.durationMs).toBe(300);
    expect(r.tasksPerMinute).toBeCloseTo(3 / (300 / 60000));
    expect(r.mistakes).toBe(0);
  });

  it("ends a time test when its time is up, keeping only finished tasks", () => {
    let s = ready({ mode: "time", seconds: 15 });
    s = type(s, "2w", 0);
    s = type(s, "l", 5000);
    expect(tick(s, 14_999).phase).toBe("running");
    const ended = tick(s, 15_000);
    expect(ended.phase).toBe("finished");
    expect(ended.endedAt).toBe(15_000);
    expect(results(ended).tasks).toBe(1);
    // A key after the deadline ends the test instead of counting.
    const late = pressKey(s, "w", 20_000);
    expect(late.phase).toBe("finished");
    expect(late.records).toHaveLength(1);
  });

  it("breaks results down by the groups the hints used", () => {
    const tasks = [
      task([0, 0], [0, 4], "w", ["word-motions"]),
      task([0, 4], [1, 4], "j", ["basic-movement"]),
    ];
    let s = addTasks(
      newSession({ mode: "goal", kind: "tasks", count: 2 }, GROUPS, false),
      tasks,
    );
    s = type(s, "w", 0);
    s = type(s, "kj", 1000);
    expect(results(s).byGroup).toEqual([
      { group: "basic-movement", tasks: 1, efficiency: 0.5, msPerTask: 1000 },
      { group: "word-motions", tasks: 1, efficiency: 1, msPerTask: 0 },
    ]);
  });

  it("switches to a new text with the next task", () => {
    const other = ["alpha beta", "gamma"];
    const tasks = [
      task([0, 0], [0, 4], "w"),
      task([1, 2], [0, 6], "kw", GROUPS, other),
    ];
    let s = addTasks(newSession({ mode: "unlimited" }, GROUPS, false), tasks);
    s = type(s, "w", 0);
    expect(s.editor?.lines).toEqual(other);
    expect(s.editor?.cursor).toEqual({ line: 1, col: 2 });
  });

  it("waits for the next task when the queue runs dry", () => {
    let s = addTasks(newSession({ mode: "unlimited" }, GROUPS, false), [
      task([0, 0], [0, 4], "w"),
    ]);
    s = type(s, "w", 0);
    expect(currentTask(s)).toBeNull();
    s = addTasks(s, [task([0, 4], [0, 8], "w")]);
    expect(s.phase).toBe("running");
    expect(s.editor?.cursor).toEqual({ line: 0, col: 4 });
    s = type(s, "w", 10);
    expect(s.records).toHaveLength(2);
  });

  const EDITED = ["one two", "four five six"];
  const EDITING: GroupId[] = [...GROUPS, "delete-operator", "single-chars"];

  it("finishes an edit task when the text matches, wherever the cursor is", () => {
    const tasks = [
      edit([0, 0], EDITED, [0, 6], "wwhD"),
      task([0, 6], [1, 0], "j0", GROUPS, EDITED),
    ];
    let s = addTasks(newSession({ mode: "unlimited" }, EDITING, true), tasks);
    s = type(s, "wwh", 0);
    expect(s.index).toBe(0);
    s = type(s, "D", 100);
    expect(s.index).toBe(1);
    expect(s.records[0]).toMatchObject({ kind: "edit", keystrokes: 4 });
    expect(s.editor?.lines).toEqual(EDITED);
    expect(s.editor?.cursor).toEqual({ line: 0, col: 6 });
    expect(s.resolving).toEqual([]);
  });

  it("counts a change that moves the text away from the target as a mistake", () => {
    const tasks = [edit([0, 0], EDITED, [0, 6], "wwhD")];
    let s = addTasks(newSession({ mode: "unlimited" }, EDITING, true), tasks);
    s = type(s, "x", 0);
    expect(s.mistakes).toBe(1);
    expect(s.mistakeSerial).toBe(1);
    // Undo steps back, which is no mistake.
    s = type(s, "u", 100);
    expect(s.mistakes).toBe(1);
    // A change towards the target is no mistake either.
    s = type(s, "wwhx", 200);
    expect(s.mistakes).toBe(1);
    s = type(s, "D", 300);
    expect(s.records[0]).toMatchObject({ mistakes: 1 });
  });

  it("counts no mistake for a change that leaves a task part done", () => {
    const repeated = ["three", "four five six"];
    const tasks = [edit([0, 0], repeated, [0, 0], "dw.")];
    const groups: GroupId[] = [...EDITING, "dot-repeat"];
    let s = addTasks(newSession({ mode: "unlimited" }, groups, true), tasks);
    s = type(s, "dw", 0);
    expect(s.editor?.lines).toEqual(["two three", "four five six"]);
    expect(s.mistakes).toBe(0);
    expect(s.mistakeSerial).toBe(0);
    s = type(s, ".", 100);
    expect(s.records[0]).toMatchObject({ mistakes: 0 });
  });

  it("counts no mistake for text taken out for a put", () => {
    const lines = [" const a = 1;", " const b = 2;"];
    const swapped = [" const b = 2;", " const a = 1;"];
    const tasks = [edit([0, 0], swapped, [1, 1], "ddp", lines)];
    const groups: GroupId[] = [...EDITING, "yank-put"];
    let s = addTasks(newSession({ mode: "unlimited" }, groups, true), tasks);
    s = type(s, "dd", 0);
    expect(s.editor?.lines).toEqual([" const b = 2;"]);
    expect(s.mistakes).toBe(0);
    s = type(s, "p", 100);
    expect(s.records[0]).toMatchObject({ mistakes: 0 });
  });

  it("counts a deletion of text the target keeps where it is", () => {
    const tasks = [edit([0, 0], EDITED, [0, 6], "wwhD")];
    const groups: GroupId[] = [...EDITING, "yank-put"];
    let s = addTasks(newSession({ mode: "unlimited" }, groups, true), tasks);
    s = type(s, "jdd", 0);
    expect(s.editor?.lines).toEqual(["one two three"]);
    expect(s.mistakes).toBe(1);
  });

  it("counts any change in a move task as a mistake, once per change", () => {
    let s = addTasks(newSession({ mode: "unlimited" }, EDITING, true), TASKS);
    s = type(s, "3x", 0);
    expect(s.mistakes).toBe(1);
    s = type(s, "u", 100);
    expect(s.mistakes).toBe(1);
  });

  it("starts each task fresh: no undo or registers from the last", () => {
    const groups: GroupId[] = [...EDITING, "yank-put"];
    const tasks = [
      edit([0, 0], EDITED, [0, 6], "wwhD"),
      task([0, 6], [1, 0], "j0", GROUPS, EDITED),
    ];
    let s = addTasks(newSession({ mode: "unlimited" }, groups, true), tasks);
    s = type(s, "wwhD", 0);
    s = type(s, "up", 100);
    expect(s.editor?.lines).toEqual(EDITED);
  });

  it("solves a task again when the cursor starts it elsewhere", () => {
    const tasks = [
      // Made to end on 0:5, which no way of making the change does.
      edit([0, 0], EDITED, [0, 5], "wwhD"),
      task([0, 5], [1, 5], "j", GROUPS, EDITED),
    ];
    let s = addTasks(newSession({ mode: "unlimited" }, EDITING, true), tasks);
    s = type(s, "wwhD", 0);
    expect(s.index).toBe(1);
    expect(s.editor?.cursor).toEqual({ line: 0, col: 6 });
    expect(s.resolving).toEqual([
      { index: 1, from: { line: 0, col: 6, topline: 0 } },
    ]);
    expect(staleHint(s)).toEqual(s.resolving[0]);
    const result = {
      hint: [{ keys: parseKeys("jh"), groups: ["basic-movement" as GroupId] }],
      optimal: 2,
      groups: ["basic-movement" as GroupId],
      end: { line: 1, col: 5 },
    };
    // An answer for another cursor changes nothing.
    expect(resolved(s, 1, { line: 0, col: 3, topline: 0 }, result)).toBe(s);
    // The task finished before the answer came: its record is fixed.
    s = type(s, "kjh", 100);
    expect(s.records[1]).toMatchObject({ optimal: 1, keystrokes: 3 });
    s = resolved(s, 1, { line: 0, col: 6, topline: 0 }, result);
    expect(s.records[1]).toMatchObject({ optimal: 2, keystrokes: 3 });
    expect(s.resolving).toEqual([]);
  });

  it("starts a task the stream came to the text for where it was made", () => {
    const tasks = [
      task([0, 0], [0, 4], "w"),
      { ...task([1, 5], [1, 0], "b"), arrives: true },
    ];
    let s = addTasks(newSession({ mode: "unlimited" }, GROUPS, true), tasks);
    s = type(s, "w", 0);
    expect(s.editor?.cursor).toEqual({ line: 1, col: 5 });
    expect(staleHint(s)).toBeNull();
  });

  it("takes in a task solved again", () => {
    const tasks = [
      edit([0, 0], EDITED, [0, 5], "wwhD"),
      task([0, 5], [1, 5], "j", GROUPS, EDITED),
    ];
    let s = addTasks(newSession({ mode: "unlimited" }, EDITING, true), tasks);
    s = type(s, "wwhD", 0);
    const result = {
      hint: [{ keys: parseKeys("jh"), groups: ["basic-movement" as GroupId] }],
      optimal: 2,
      groups: ["basic-movement" as GroupId],
      end: { line: 1, col: 5 },
    };
    s = resolved(s, 1, { line: 0, col: 6, topline: 0 }, result);
    expect(staleHint(s)).toBeNull();
    expect(currentTask(s)).toMatchObject({
      start: { line: 0, col: 6 },
      optimal: 2,
    });
    s = type(s, "jh", 100);
    expect(s.records[1]).toMatchObject({ optimal: 2, keystrokes: 2 });
  });

  it("finishes a trip that starts on its first target by its hint", () => {
    const groups: GroupId[] = ["basic-movement", "marks-jumplist"];
    const home = { line: 0, col: 0 };
    const far = { line: 2, col: 1 };
    const lines = ["one", "two", "three"];
    const trip: TripTask = {
      kind: "trip",
      snippetId: "u",
      language: "english",
      topline: 0,
      lines,
      start: home,
      targets: [far, home],
      end: home,
      hint: [],
      optimal: 7,
      groups,
    };
    const before = task([0, 0], [2, 1], "2jl", groups, lines);
    let s = addTasks(newSession({ mode: "unlimited" }, groups, true), [
      before,
      trip,
    ]);
    s = type(s, "2jl", 0);
    expect(s).toMatchObject({ index: 1, visited: 1 });
    const from = { ...far, topline: 0 };
    s = resolved(s, 1, from, resolveTask(groups, trip, from));
    const hint = currentTask(s)?.hint.flatMap((step) => step.keys) ?? [];
    expect(hint.length).toBeGreaterThan(0);
    for (const key of hint) s = pressKey(s, key, 100);
    expect(s.index).toBe(2);
    expect(s.records[1]).toMatchObject({ kind: "trip", optimal: hint.length });
  });

  it("names the group of a blocked command", () => {
    expect(
      blockedMessage({ command: "w", group: "word-motions", serial: 1 }),
    ).toBe("w is in word motions, which is not selected");
  });
});

describe("a session with selections", () => {
  const VISUAL: GroupId[] = [
    ...GROUPS,
    "visual-char",
    "visual-line",
    "visual-extras",
    "delete-operator",
  ];

  function start(...tasks: SelectTask[]): Session {
    return addTasks(newSession({ mode: "unlimited" }, VISUAL, true), tasks);
  }

  it("finishes the moment the region is selected, in normal mode", () => {
    const s = start(
      select([0, 0], region("visual", [0, 0], [0, 6])),
      select([0, 6], region("visual-line", [0, 0], [1, 0])),
    );
    const selecting = type(s, "v", 0);
    expect(selecting.editor?.mode).toBe("visual");
    expect(selecting.index).toBe(0);
    const done = type(selecting, "2e", 100);
    expect(done.records).toHaveLength(1);
    expect(done.records[0]).toMatchObject({
      kind: "select",
      keystrokes: 3,
      mistakes: 0,
    });
    // The next task goes on from the cursor, without the selection.
    expect(done.index).toBe(1);
    expect(done.editor?.mode).toBe("normal");
    expect(done.editor?.cursor).toEqual({ line: 0, col: 6 });
  });

  it("takes a region selected from its other end, but not another mode", () => {
    const back = select([1, 3], region("visual-line", [0, 0], [1, 0]));
    expect(type(start(back), "Vk", 0).records).toHaveLength(1);
    const wrongMode = type(start(back), "vk", 0);
    expect(wrongMode.records).toHaveLength(0);
    // Changing the mode is enough to fix it.
    expect(type(wrongMode, "V", 10).records).toHaveLength(1);
  });

  it("counts any change to the text as a mistake", () => {
    const s = start(select([0, 0], region("visual-line", [0, 0], [1, 0])));
    const changed = type(s, "vd", 0);
    expect(changed.mistakes).toBe(1);
    expect(type(changed, "Vj", 0).records).toHaveLength(0);
    const fixed = type(changed, "uVj", 10);
    expect(fixed.mistakes).toBe(1);
    expect(fixed.records).toHaveLength(1);
  });

  it("starts with the selection to fix, wherever the cursor was", () => {
    const from = region("visual", [0, 4], [1, 3]);
    const s = start(
      select([0, 0], region("visual", [0, 0], [0, 2])),
      select([1, 3], region("visual", [0, 0], [1, 3]), from),
    );
    const second = type(s, "ve", 0);
    expect(second.editor?.mode).toBe("visual");
    expect(second.editor?.visual.anchor).toEqual(from.anchor);
    expect(second.editor?.cursor).toEqual(from.cursor);
    // It starts as planned, so its hint holds.
    expect(staleHint(second)).toBeNull();
    expect(type(second, "ob", 10).records).toHaveLength(2);
  });

  it("is done with a block that `$` and a move back end short of the line ends", () => {
    const groups: GroupId[] = [
      "basic-movement",
      "line-positions",
      "visual-block",
    ];
    const block = select([0, 4], region("visual-block", [0, 4], [1, 11]));
    let s = addTasks(newSession({ mode: "unlimited" }, groups, true), [block]);
    s = type(s, "<C-v>j$", 0);
    expect(s.records).toHaveLength(0);
    s = type(s, "2h", 10);
    expect(s.records).toHaveLength(1);
    expect(s.records[0]).toMatchObject({ kind: "select", mistakes: 0 });
  });

  it("is not done by the mere start of a command", () => {
    const s = start(select([0, 0], region("visual", [0, 0], [0, 0])));
    // A count waits for its command, whatever is selected meanwhile.
    expect(type(s, "l", 0).records).toHaveLength(0);
    expect(type(s, "v", 0).records).toHaveLength(1);
  });
});

describe("key mappings", () => {
  function mapped(
    vimrc: string,
    tasks: Parameters<typeof addTasks>[1],
    groups: GroupId[],
  ): Session {
    const { mappings } = parseMappings(vimrc);
    return addTasks(
      newSession({ mode: "unlimited" }, groups, true, "neovim", mappings),
      tasks,
    );
  }
  const type = (session: Session, keys: string): Session =>
    parseKeys(keys).reduce((s, key, i) => pressKey(s, key, 100 + i), session);

  it("counts the keys pressed, not the keys a mapping types", () => {
    const session = type(
      mapped("nnoremap ,, 2w", [task([0, 0], [0, 8], "2w")], GROUPS),
      ",,",
    );
    expect(session.records).toMatchObject([{ keystrokes: 2, optimal: 2 }]);
  });

  it("waits for a longer mapping, then runs the keys as typed", () => {
    const start = mapped(
      "nnoremap wx l",
      [task([0, 0], [0, 4], "w"), task([0, 4], [0, 8], "w")],
      GROUPS,
    );
    const waiting = type(start, "w");
    expect(isWaiting(waiting)).toBe(true);
    expect(waiting.phase).toBe("running");
    expect(waiting.records).toHaveLength(0);
    const done = stopWaiting(waiting, 1_100);
    expect(isWaiting(done)).toBe(false);
    expect(done.records).toMatchObject([{ keystrokes: 1 }]);
    // A key that no mapping goes on with ends the wait too. Each key counts
    // for the task it was used on.
    const typed = type(waiting, "w");
    expect(typed.records).toMatchObject([{ keystrokes: 1 }]);
    expect(isWaiting(typed)).toBe(true);
  });

  it("judges a mapping once it is done, not on the way", () => {
    // `ddp` swaps lines: without `p` a line would be missing.
    const target = ["four five six", "one two three"];
    const swap = edit([0, 0], target, [1, 0], "ddp");
    const session = type(
      mapped(
        "nnoremap <Space>j :<C-u>m+1<CR>\nnnoremap K ddp",
        [swap],
        ["delete-operator", "yank-put"],
      ),
      "K",
    );
    expect(session.records).toMatchObject([{ keystrokes: 1, mistakes: 0 }]);
  });

  it("blocks commands outside the chosen skills, and drops the rest", () => {
    const session = type(
      mapped("nnoremap X ddw", [task([0, 0], [0, 8], "2w")], GROUPS),
      "X",
    );
    expect(session.blocked?.command).toBe("d");
    expect(session.editor?.cursor).toEqual({ line: 0, col: 0 });
    expect(isWaiting(session)).toBe(false);
  });

  it("stops a mapping that never ends", () => {
    const session = type(
      mapped("nmap x y\nnmap y x", [task([0, 0], [0, 8], "2w")], GROUPS),
      "x",
    );
    expect(session.editor?.message).toBe("E223: Recursive mapping");
    expect(isWaiting(session)).toBe(false);
  });

  it("takes any number of keys through mappings that do end", () => {
    const start = mapped(
      "nnoremap e 0\nnnoremap n 0\nnnoremap nx w",
      [task([0, 0], [0, 8], "2w")],
      [...GROUPS, "line-positions"],
    );
    // Each `n` waits for `nx`, until the next one ends its wait.
    for (const key of ["e", "n"]) {
      const messages = new Set<string | null>();
      let session = start;
      for (let n = 0; n < 1_500; n++) {
        session = pressKey(session, key, 100 + n);
        messages.add(session.editor?.message ?? null);
      }
      expect([...messages], key).not.toContain("E223: Recursive mapping");
    }
  });

  it("counts the keys typed into a mapping that never ends", () => {
    const start = mapped(
      "nmap x y\nnmap y x\nnmap xw dd",
      [task([0, 0], [0, 8], "2w")],
      GROUPS,
    );
    expect(type(start, "yy2w").records).toMatchObject([{ keystrokes: 4 }]);
    // The second key only ends the wait for `xw`, and is dropped as well.
    expect(type(start, "xb2w").records).toMatchObject([{ keystrokes: 4 }]);
  });
});
