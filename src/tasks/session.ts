/**
 * A practice test as a pure state machine: tasks arrive, keys move the
 * cursor, finished tasks are recorded, and the test ends by time or goal.
 */
import {
  COMMANDS,
  allowedCommands,
  group,
  type GroupId,
} from "@/skills/catalog";
import {
  createState,
  step,
  type EditorState,
  type Key,
  type NormalCommand,
} from "@/vim";
import { PRACTICE_OPTIONS, type MoveTask } from "./movement";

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
  readonly optimal: number;
  readonly keystrokes: number;
  readonly ms: number;
  readonly groups: readonly GroupId[];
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
  readonly phase: Phase;
  /** Tasks received so far; `index` is the current one. */
  readonly tasks: readonly MoveTask[];
  readonly index: number;
  /** The editor, or null before the first task arrives. */
  readonly editor: EditorState | null;
  readonly startedAt: number | null;
  readonly taskStartedAt: number | null;
  readonly endedAt: number | null;
  /** Keys typed on the current task. */
  readonly taskKeys: number;
  readonly records: readonly TaskRecord[];
  readonly mistakes: number;
  readonly blocked: BlockedNotice | null;
}

export function newSession(
  test: TestConfig,
  groups: readonly GroupId[],
  hints: boolean,
): Session {
  return {
    test,
    groups,
    hints,
    phase: "loading",
    tasks: [],
    index: 0,
    editor: null,
    startedAt: null,
    taskStartedAt: null,
    endedAt: null,
    taskKeys: 0,
    records: [],
    mistakes: 0,
    blocked: null,
  };
}

export function currentTask(session: Session): MoveTask | null {
  return session.tasks[session.index] ?? null;
}

/** The task count that ends a goal test, or null for other tests. */
export function goalCount(test: TestConfig): number | null {
  return test.mode === "goal" ? test.count : null;
}

/** Compares texts by content; the engine copies lines on every key. */
function sameLines(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((line, i) => line === b[i]);
}

/** The editor at the start of `task`: placed on its start, nothing remembered. */
function editorFor(task: MoveTask, previous: EditorState | null): EditorState {
  if (previous && sameLines(previous.lines, task.lines)) {
    return {
      ...previous,
      cursor: task.start,
      curswant: 0,
      setCurswant: true,
      lastFind: null,
      pending: [],
    };
  }
  return createState(task.lines, task.start, PRACTICE_OPTIONS);
}

/** Adds generated tasks. The first one makes the test ready. */
export function addTasks(
  session: Session,
  tasks: readonly MoveTask[],
): Session {
  if (tasks.length === 0) return session;
  const all = [...session.tasks, ...tasks];
  const waiting =
    session.editor === null || session.index >= session.tasks.length;
  const next = { ...session, tasks: all };
  if (!waiting) return next;
  const task = all[session.index];
  if (!task) return next;
  return {
    ...next,
    phase: session.phase === "loading" ? "ready" : session.phase,
    editor: editorFor(task, session.editor),
    taskStartedAt: session.phase === "running" ? session.taskStartedAt : null,
  };
}

function finish(session: Session, at: number): Session {
  return { ...session, phase: "finished", endedAt: at, blocked: null };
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
  const task = currentTask(ticked);
  if (!task || !ticked.editor) return ticked;
  const starting = ticked.phase === "ready";
  const running: Session = starting
    ? { ...ticked, phase: "running", startedAt: now, taskStartedAt: now }
    : ticked;
  const allowed = allowedCommands(running.groups);
  const result = step(running.editor ?? ticked.editor, key, (c) =>
    allowed.has(c),
  );
  const editor = result.state;
  const blocked = result.blocked
    ? {
        command: result.blocked,
        group: COMMANDS[result.blocked].group,
        serial: (running.blocked?.serial ?? 0) + 1,
      }
    : running.blocked;
  // In a movement task any change to the text is a mistake.
  const changed = !sameLines(editor.lines, ticked.editor.lines);
  const after: Session = {
    ...running,
    editor,
    blocked,
    taskKeys: running.taskKeys + 1,
    mistakes: running.mistakes + (changed ? 1 : 0),
  };
  const done =
    editor.mode === "normal" &&
    editor.pending.length === 0 &&
    editor.cursor.line === task.target.line &&
    editor.cursor.col === task.target.col &&
    sameLines(editor.lines, task.lines);
  if (!done) return after;

  const record: TaskRecord = {
    optimal: task.optimal,
    keystrokes: after.taskKeys,
    ms: now - (running.taskStartedAt ?? now),
    groups: task.groups,
  };
  const records = [...after.records, record];
  const goal = goalCount(after.test);
  const completed: Session = {
    ...after,
    records,
    index: after.index + 1,
    taskKeys: 0,
    taskStartedAt: now,
  };
  if (goal !== null && records.length >= goal) return finish(completed, now);
  const next = currentTask(completed);
  return next ? { ...completed, editor: editorFor(next, editor) } : completed;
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

/** Describes a blocked command for the notice. */
export function blockedMessage(notice: BlockedNotice): string {
  const keys = notice.command === " " ? "<Space>" : notice.command;
  if (notice.group === null) return `${keys} is not available`;
  return `${keys} is in ${group(notice.group).name}, which is not selected`;
}
