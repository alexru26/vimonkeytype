/**
 * A practice test as a pure state machine: tasks arrive, keys drive the
 * editor, finished tasks are recorded, and the test ends by time or goal.
 *
 * Each task gets a fresh editor on its text (no undo history, registers or
 * change to repeat from earlier tasks) in normal mode, with the cursor and
 * the window where the last task left them. When that is not where the task
 * was made to start, the task is solved again from there (see `resolved`).
 * Only a task that starts with a selection to fix, or one the stream came to
 * the text for, always starts the same.
 */
import {
  COMMANDS,
  allowedCommands,
  flavorGroups,
  group,
  type GroupId,
} from "@/skills/catalog";
import { flatText, linesDistance, sameLines } from "@/solver/diff";
import { takenForPut, type PlanStep } from "@/solver/edit";
import {
  NO_TYPEAHEAD,
  createState,
  keysFor,
  nextKey,
  sameSelection,
  selectionOf,
  step,
  typeKey,
  withoutMapped,
  type EditorState,
  type Flavor,
  type Key,
  type Mapping,
  type NormalCommand,
  type Position,
  type Typeahead,
} from "@/vim";
import { practiceOptions } from "./movement";
import type { Resolved } from "./stream";
import { startEditor, targetLines, type Task, type TaskStart } from "./task";

export const TIME_PRESETS = [15, 30, 60, 120] as const;
export const GOAL_PRESETS = [10, 25, 50] as const;
export type DocumentSize = (typeof GOAL_PRESETS)[number];

export type TestConfig =
  | { readonly mode: "time"; readonly seconds: number }
  | { readonly mode: "goal"; readonly kind: "tasks"; readonly count: number }
  | {
      readonly mode: "goal";
      readonly kind: "document";
      readonly count: DocumentSize;
    }
  | { readonly mode: "unlimited" };

export const DEFAULT_TEST: TestConfig = { mode: "time", seconds: 30 };

/** One finished task. */
export interface TaskRecord {
  /** The task's place in the test. */
  readonly task: number;
  readonly kind: Task["kind"];
  readonly optimal: number;
  readonly keystrokes: number;
  readonly ms: number;
  readonly groups: readonly GroupId[];
  readonly mistakes: number;
}

/** The current task's text after its last complete change. */
interface Settled {
  readonly lines: readonly string[];
  /** Edit distance from there to what the task wants. */
  readonly distance: number;
}

/** Where a task starts: its text, and how far that is from what it wants. */
function startSettled(task: Task): Settled {
  return {
    lines: task.lines,
    distance: linesDistance(task.lines, targetLines(task)),
  };
}

export interface BlockedNotice {
  readonly command: NormalCommand;
  /** The group it belongs to, or null for no group. */
  readonly group: GroupId | null;
  /** Increments on each block, so the same notice can flash again. */
  readonly serial: number;
}

export type Phase =
  /** Waiting for the first task to be generated. */
  | "loading"
  /** Showing the first task; the first key starts the test. */
  | "ready"
  | "running"
  | "finished";

export interface Session {
  readonly test: TestConfig;
  readonly groups: readonly GroupId[];
  readonly hints: boolean;
  /** Which editor's defaults the practice editor has. */
  readonly flavor: Flavor;
  /** The person's own key mappings. */
  readonly mappings: readonly Mapping[];
  /** Keys typed that wait for the rest of a mapping. */
  readonly typeahead: Typeahead;
  readonly phase: Phase;
  /** Tasks received so far; `index` is the current one. */
  readonly tasks: readonly Task[];
  readonly index: number;
  /** The editor, or null before the first task arrives. */
  readonly editor: EditorState | null;
  readonly startedAt: number | null;
  readonly taskStartedAt: number | null;
  readonly endedAt: number | null;
  /** Keys typed on the current task. */
  readonly taskKeys: number;
  readonly taskMistakes: number;
  /** How many of a trip's targets the cursor has visited, in order. */
  readonly visited: number;
  readonly settled: Settled | null;
  readonly records: readonly TaskRecord[];
  readonly mistakes: number;
  /** Increments on each mistake, so the editor can flash. */
  readonly mistakeSerial: number;
  readonly blocked: BlockedNotice | null;
  /**
   * Tasks started from another cursor or window than they were made for,
   * waiting to be solved again from there. Their hints are stale meanwhile.
   */
  readonly resolving: readonly Resolving[];
}

/** A task to solve again from where it really started. */
export interface Resolving {
  readonly index: number;
  readonly from: TaskStart;
}

export function newSession(
  test: TestConfig,
  groups: readonly GroupId[],
  hints: boolean,
  flavor: Flavor = "neovim",
  mappings: readonly Mapping[] = [],
): Session {
  return {
    test,
    groups,
    hints,
    flavor,
    mappings,
    typeahead: NO_TYPEAHEAD,
    phase: "loading",
    tasks: [],
    index: 0,
    editor: null,
    startedAt: null,
    taskStartedAt: null,
    endedAt: null,
    taskKeys: 0,
    taskMistakes: 0,
    visited: 0,
    settled: null,
    records: [],
    mistakes: 0,
    mistakeSerial: 0,
    blocked: null,
    resolving: [],
  };
}

/** The current task's pending re-solve, while its hint is stale. */
export function staleHint(session: Session): Resolving | null {
  return session.resolving.find((r) => r.index === session.index) ?? null;
}

export function currentTask(session: Session): Task | null {
  return session.tasks[session.index] ?? null;
}

/** The task count that ends a goal test, or null for other tests. */
export function goalCount(test: TestConfig): number | null {
  return test.mode === "goal" ? test.count : null;
}

/**
 * The editor at the start of `task`: nothing remembered from earlier tasks,
 * and the cursor and window where the last task left them on the same text.
 * A task that starts with a selection, or that the stream came to a text for,
 * starts as it was made to.
 */
function editorFor(
  task: Task,
  previous: EditorState | null,
  { flavor, groups }: Session,
): EditorState {
  const selected = task.kind === "select" && task.from !== null;
  if (
    selected ||
    task.arrives ||
    !previous ||
    !sameLines(previous.lines, task.lines)
  )
    return startEditor(task, flavor, groups);
  return createState(
    task.lines,
    previous.cursor,
    practiceOptions(flavor, task.language, groups),
    previous.view.topline,
  );
}

function sameStart(a: TaskStart, task: Task): boolean {
  return samePosition(a, task.start) && a.topline === task.topline;
}

/** Whether `key` runs undo or redo in `editor`, rather than a change. */
function isUndo(editor: EditorState, key: Key): boolean {
  return (
    (key === "u" || key === "<C-r>") &&
    editor.mode === "normal" &&
    editor.pending.every((k) => /^\d$/.test(k))
  );
}

function samePosition(a: Position, b: Position): boolean {
  return a.line === b.line && a.col === b.col;
}

/** Whether `editor` has done what `task` asks, `visited` trip targets on. */
function isDone(task: Task, editor: EditorState, visited = 0): boolean {
  if (editor.pending.length > 0) return false;
  if (task.kind === "select") {
    const selection = selectionOf(editor);
    const { tabstop } = editor.options;
    return (
      selection !== null &&
      sameLines(editor.lines, task.lines) &&
      sameSelection(task.lines, selection, task.target, tabstop)
    );
  }
  if (editor.mode !== "normal") return false;
  if (task.kind === "edit") return sameLines(editor.lines, task.target);
  if (task.kind === "trip") return visited >= task.targets.length;
  return (
    samePosition(editor.cursor, task.target) &&
    sameLines(editor.lines, task.lines)
  );
}

/**
 * Makes the task at `session.index` current, from the editor the last one
 * left, which ends any selection. A move task whose target the cursor is
 * already on is skipped, and so is such a first target of a trip.
 */
function begin(session: Session, previous: EditorState | null): Session {
  let index = session.index;
  for (;;) {
    const task = session.tasks[index];
    if (!task) return { ...session, index };
    const editor = editorFor(task, previous, session);
    if (task.kind === "move" && isDone(task, editor)) {
      index++;
      continue;
    }
    const from: TaskStart = {
      line: editor.cursor.line,
      col: editor.cursor.col,
      topline: editor.view.topline,
    };
    const first = task.kind === "trip" ? task.targets[0] : undefined;
    return {
      ...session,
      index,
      editor,
      settled: startSettled(task),
      taskKeys: 0,
      taskMistakes: 0,
      visited: first && samePosition(editor.cursor, first) ? 1 : 0,
      resolving: sameStart(from, task)
        ? session.resolving
        : [...session.resolving, { index, from }],
    };
  }
}

/** Adds generated tasks. The first one makes the test ready. */
export function addTasks(session: Session, tasks: readonly Task[]): Session {
  if (tasks.length === 0) return session;
  const all = [...session.tasks, ...tasks];
  const waiting =
    session.editor === null || session.index >= session.tasks.length;
  const next = { ...session, tasks: all };
  if (!waiting) return next;
  if (!all[session.index]) return next;
  return {
    ...begin(next, session.editor),
    phase: session.phase === "loading" ? "ready" : session.phase,
    taskStartedAt: session.phase === "running" ? session.taskStartedAt : null,
  };
}

/**
 * Takes in a task solved again from where it really started: its hint and
 * optimal count, and the record if it is already done. Null keeps the old.
 */
export function resolved(
  session: Session,
  index: number,
  from: TaskStart,
  result: Resolved | null,
): Session {
  const waiting = session.resolving.find(
    (r) =>
      r.index === index &&
      samePosition(r.from, from) &&
      r.from.topline === from.topline,
  );
  if (!waiting) return session;
  const cleared = {
    ...session,
    resolving: session.resolving.filter((r) => r !== waiting),
  };
  const task = session.tasks[index];
  if (!result || !task) return cleared;
  const tasks = [...session.tasks];
  const start = { line: from.line, col: from.col };
  tasks[index] = { ...task, start, topline: from.topline, ...result };
  const records = session.records.map((r) =>
    r.task === index
      ? { ...r, optimal: result.optimal, groups: result.groups }
      : r,
  );
  return { ...cleared, tasks, records };
}

function finish(session: Session, at: number): Session {
  return {
    ...session,
    phase: "finished",
    endedAt: at,
    blocked: null,
    typeahead: NO_TYPEAHEAD,
  };
}

/** The moment a time test runs out, or null. */
export function deadline(session: Session): number | null {
  if (session.test.mode !== "time" || session.startedAt === null) return null;
  return session.startedAt + session.test.seconds * 1000;
}

/** Ends a time test whose time is up. */
export function tick(session: Session, now: number): Session {
  const end = deadline(session);
  if (session.phase !== "running" || end === null || now < end) return session;
  return finish(session, end);
}

/** Handles one key typed at time `now`. */
export function pressKey(session: Session, key: Key, now: number): Session {
  const ticked = tick(session, now);
  if (ticked.phase === "finished" || ticked.phase === "loading") return ticked;
  if (!currentTask(ticked) || !ticked.editor) return ticked;
  const running: Session =
    ticked.phase === "ready"
      ? { ...ticked, phase: "running", startedAt: now, taskStartedAt: now }
      : ticked;
  const typeahead = typeKey(running.typeahead, key);
  return runKeys({ ...running, typeahead }, now, false);
}

/** Whether keys wait for the rest of a mapping. */
export function isWaiting(session: Session): boolean {
  return session.typeahead.keys.length > 0;
}

/** Runs the keys that waited for the rest of a mapping for too long. */
export function stopWaiting(session: Session, now: number): Session {
  const ticked = tick(session, now);
  return ticked.phase === "running" && isWaiting(ticked)
    ? runKeys(ticked, now, true)
    : ticked;
}

/** Runs the keys typed so far, up to those that wait for more of a mapping. */
function runKeys(start: Session, now: number, timedOut: boolean): Session {
  const allowed = allowedCommands(flavorGroups(start.groups, start.flavor));
  let session = start;
  let late = timedOut;
  while (session.phase === "running" && isWaiting(session)) {
    const { editor } = session;
    // Keys typed while no task is there yet do nothing.
    if (!editor || !currentTask(session))
      return { ...session, typeahead: NO_TYPEAHEAD };
    const next = nextKey(editor, session.typeahead, session.mappings, late);
    late = false;
    if (next.status === "wait") return session;
    if (next.status === "recursive") {
      const message = "E223: Recursive mapping";
      return {
        ...session,
        editor: { ...editor, message },
        typeahead: NO_TYPEAHEAD,
        taskKeys: session.taskKeys + next.presses,
      };
    }
    session = {
      ...session,
      typeahead: next.rest,
      taskKeys: session.taskKeys + next.presses,
    };
    if (next.key !== null) {
      const result = step(editor, next.key, (c) => allowed.has(c));
      session = {
        ...session,
        editor: result.state,
        typeahead: result.failed ? withoutMapped(next.rest) : next.rest,
        blocked: result.blocked
          ? {
              command: result.blocked,
              group: COMMANDS[result.blocked].group,
              serial: (session.blocked?.serial ?? 0) + 1,
            }
          : session.blocked,
      };
    }
    // What a mapping types counts as one step, judged once it is done.
    if (session.typeahead.keys[0]?.typed !== false)
      session = judge(session, editor, next.key, now);
  }
  return session;
}

/**
 * Looks at what the last key did to the current task: a mistake, a trip's
 * next target, or the task done. `before` is the editor the key was typed in.
 */
function judge(
  session: Session,
  before: EditorState,
  key: Key | null,
  now: number,
): Session {
  const { editor } = session;
  const task = currentTask(session);
  if (!editor || !task) return session;
  // A mistake is a complete change that leaves the text further from what
  // the task wants; in any but an edit task, that is any change. Undo and
  // redo only step back and forth through changes already counted, and text
  // taken out for a put to bring back elsewhere is on its way to the target.
  let settled = session.settled ?? startSettled(task);
  let mistake = false;
  if (
    editor.mode === "normal" &&
    editor.pending.length === 0 &&
    !sameLines(editor.lines, settled.lines)
  ) {
    const distance = linesDistance(editor.lines, targetLines(task));
    mistake =
      distance > settled.distance &&
      !(key !== null && isUndo(before, key)) &&
      !(
        task.kind === "edit" &&
        takenForPut(
          editor.registers,
          flatText(settled.lines),
          flatText(editor.lines),
          flatText(task.target),
        )
      );
    settled = { lines: editor.lines, distance };
  }
  // A trip's next target counts once the cursor rests on it.
  const next = task.kind === "trip" ? task.targets[session.visited] : null;
  const visited =
    next &&
    editor.mode === "normal" &&
    editor.pending.length === 0 &&
    samePosition(editor.cursor, next) &&
    sameLines(editor.lines, task.lines)
      ? session.visited + 1
      : session.visited;
  const after: Session = {
    ...session,
    settled,
    visited,
    taskMistakes: session.taskMistakes + (mistake ? 1 : 0),
    mistakes: session.mistakes + (mistake ? 1 : 0),
    mistakeSerial: session.mistakeSerial + (mistake ? 1 : 0),
  };
  if (!isDone(task, editor, visited)) return after;

  const record: TaskRecord = {
    task: after.index,
    kind: task.kind,
    optimal: task.optimal,
    keystrokes: after.taskKeys,
    ms: now - (after.taskStartedAt ?? now),
    groups: task.groups,
    mistakes: after.taskMistakes,
  };
  const records = [...after.records, record];
  const goal = goalCount(after.test);
  const completed: Session = {
    ...after,
    records,
    index: after.index + 1,
    taskKeys: 0,
    taskMistakes: 0,
    visited: 0,
    taskStartedAt: now,
  };
  if (goal !== null && records.length >= goal) return finish(completed, now);
  return begin(completed, editor);
}

export interface GroupResult {
  readonly group: GroupId;
  readonly tasks: number;
  readonly efficiency: number;
  readonly msPerTask: number;
}

export interface Results {
  readonly tasks: number;
  readonly durationMs: number;
  readonly tasksPerMinute: number;
  /** Optimal keystrokes over typed keystrokes, from 0 to 1. */
  readonly efficiency: number;
  readonly keystrokes: number;
  readonly optimal: number;
  readonly msPerTask: number;
  readonly mistakes: number;
  readonly byGroup: readonly GroupResult[];
}

function ratio(optimal: number, typed: number): number {
  return typed === 0 ? 0 : Math.min(1, optimal / typed);
}

/** The scores of a finished test. */
export function results(session: Session): Results {
  const records = session.records;
  const durationMs =
    session.startedAt !== null && session.endedAt !== null
      ? session.endedAt - session.startedAt
      : 0;
  const keystrokes = records.reduce((n, r) => n + r.keystrokes, 0);
  const optimal = records.reduce((n, r) => n + r.optimal, 0);
  const byGroup = session.groups
    .map((g): GroupResult => {
      const mine = records.filter((r) => r.groups.includes(g));
      return {
        group: g,
        tasks: mine.length,
        efficiency: ratio(
          mine.reduce((n, r) => n + r.optimal, 0),
          mine.reduce((n, r) => n + r.keystrokes, 0),
        ),
        msPerTask:
          mine.length === 0
            ? 0
            : mine.reduce((n, r) => n + r.ms, 0) / mine.length,
      };
    })
    .filter((g) => g.tasks > 0);
  return {
    tasks: records.length,
    durationMs,
    tasksPerMinute: durationMs > 0 ? records.length / (durationMs / 60000) : 0,
    efficiency: ratio(optimal, keystrokes),
    keystrokes,
    optimal,
    msPerTask: records.length === 0 ? 0 : durationMs / records.length,
    mistakes: session.mistakes,
    byGroup,
  };
}

/**
 * The hint of `task` as the person types it: default keys, unless one is not
 * available, since a mapping or the browser (`reserved`) took it, and another
 * mapping types it.
 */
export function typedHint(
  task: Task,
  { flavor, groups, mappings }: Pick<Session, "flavor" | "groups" | "mappings">,
  reserved: ReadonlySet<Key>,
): readonly PlanStep[] {
  if (mappings.length === 0) return task.hint;
  let state = startEditor(task, flavor, groups);
  return task.hint.map((planned) => ({
    ...planned,
    keys: planned.keys.flatMap((key) => {
      const keys = keysFor(state, key, mappings, reserved);
      state = step(state, key).state;
      return keys;
    }),
  }));
}

/** Describes a blocked command for the notice. */
export function blockedMessage(notice: BlockedNotice): string {
  const keys = notice.command === " " ? "<Space>" : notice.command;
  if (notice.group === null) return `${keys} is not available`;
  return `${keys} is in ${group(notice.group).name}, which is not selected`;
}
