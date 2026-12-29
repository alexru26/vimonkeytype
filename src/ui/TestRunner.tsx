"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import type { TextChoice } from "@/content/sources";
import { flavorGroups, type GroupId } from "@/skills/catalog";
import { sameLines } from "@/solver/diff";
import { improvedSkills } from "@/stats/bests";
import type { ResultRecord } from "@/stats/record";
import { loadResults, saveResult } from "@/storage/results";
import type { Settings } from "@/storage/settings";
import { TASKS_PER_TEXT } from "@/tasks/movement";
import {
  addTasks,
  blockedMessage,
  currentTask,
  deadline,
  goalCount,
  isWaiting,
  newSession,
  pressKey,
  resolved,
  results,
  staleHint,
  stopWaiting,
  tick,
  typedHint,
  type Session,
} from "@/tasks/session";
import type { Resolved } from "@/tasks/stream";
import {
  regionOf,
  typesOverLines,
  type Task,
  type TaskStart,
} from "@/tasks/task";
import {
  MAPPING_TIMEOUT_MS,
  parseMappings,
  selectionRows,
  substitutePreview,
  type Key,
} from "@/vim";
import { Buffer, type Mark } from "./Buffer";
import { textDiff } from "./diffView";
import { useReservedKeys } from "./FullscreenControl";
import { HintStrip } from "./HintStrip";
import { ResultsView } from "./ResultsView";
import { idleNotice, noTextNotice } from "./idle";
import { toVimKey } from "./keyboard";
import { isApple } from "./platform";
import { newSessionId, taskClient } from "./taskClient";

/**
 * Tasks kept ready ahead of the current one: a whole text, so the slow first
 * task on the next text is made long before anyone reaches it.
 */
const AHEAD = TASKS_PER_TEXT + 1;

interface RunState {
  readonly session: Session;
  readonly now: number;
  /** Why no more tasks come. The ones made before are still there to do. */
  readonly error: { readonly noTask: boolean } | null;
}

type Action =
  | { type: "tasks"; tasks: readonly Task[] }
  | {
      type: "resolved";
      index: number;
      from: TaskStart;
      result: Resolved | null;
    }
  | { type: "error"; noTask: boolean }
  | { type: "key"; key: Key; now: number }
  | { type: "stop-waiting"; now: number }
  | { type: "tick"; now: number };

function reducer(state: RunState, action: Action): RunState {
  switch (action.type) {
    case "tasks":
      return { ...state, session: addTasks(state.session, action.tasks) };
    case "resolved":
      return {
        ...state,
        session: resolved(
          state.session,
          action.index,
          action.from,
          action.result,
        ),
      };
    case "error":
      return { ...state, error: { noTask: action.noTask } };
    case "key":
      return {
        ...state,
        now: action.now,
        session: pressKey(state.session, action.key, action.now),
      };
    case "stop-waiting":
      return {
        ...state,
        now: action.now,
        session: stopWaiting(state.session, action.now),
      };
    case "tick":
      return {
        ...state,
        now: action.now,
        session: tick(state.session, action.now),
      };
  }
}

interface Setup {
  readonly settings: Settings;
  readonly texts: TextChoice;
}

function init({ settings, texts }: Setup): RunState {
  return {
    session: newSession(
      settings.test,
      settings.groups,
      settings.hints,
      settings.flavor,
      parseMappings(settings.mappings).mappings,
    ),
    now: 0,
    error: nothingToDo({ settings, texts }) ? { noTask: true } : null,
  };
}

/** Why no test can be made with these skills and texts, or null. */
function nothingToDo({ settings, texts }: Setup): string | null {
  const { groups, flavor } = settings;
  if (groups.length === 0) return "choose at least one skill to practice";
  if (flavorGroups(groups, flavor).length === 0)
    return "vim does not have these skills. choose another skill or switch to neovim";
  return noTextNotice(texts);
}

/** Why the worker found no task to make. */
function noTaskNotice({ settings, texts }: Setup): string {
  const idle = idleNotice(settings.groups, settings.flavor, texts);
  if (idle) return idle;
  return texts.sources.every((s) => s === "own")
    ? "your own texts are too small for these skills. choose more texts or other skills"
    : "these skills cannot make tasks on their own. add another skill";
}

/**
 * Saves a finished test, then finds the skills it set a new best in. Those are
 * none when the earlier results cannot be read.
 */
async function keepResult(record: ResultRecord): Promise<readonly GroupId[]> {
  const id = await saveResult(record).catch((error: unknown) => {
    console.warn("Could not save the result", error);
    return undefined;
  });
  return loadResults(id).then(
    (records) => improvedSkills(records, record),
    (error: unknown) => {
      console.warn("Could not read the earlier results", error);
      return [];
    },
  );
}

/** The tasks to have made by now: a few past the current one. */
function wanted(session: Session): number {
  const goal = goalCount(session.test);
  const want = session.index + 1 + AHEAD;
  return goal === null ? want : Math.min(want, goal);
}

function liveText(state: RunState): string {
  const { session, now } = state;
  const test = session.test;
  if (test.mode === "time") {
    const end = deadline(session);
    const left = end === null ? test.seconds * 1000 : Math.max(0, end - now);
    return String(Math.ceil(left / 1000));
  }
  if (test.mode === "goal") return `${session.records.length}/${test.count}`;
  return "";
}

/** One practice test, from the first task to the results. */
export function TestRunner({
  settings,
  texts,
  kept,
  captureRef,
  onStart,
  onRestart,
}: {
  settings: Settings;
  /** The texts to practice on. */
  texts: TextChoice;
  /** Why the browser leaves none of the chosen skills to practice, or null. */
  kept: string | null;
  /** The element that holds keyboard focus, shared with the test bar. */
  captureRef: RefObject<HTMLTextAreaElement | null>;
  /** Called at the first key. */
  onStart: () => void;
  onRestart: () => void;
}) {
  const [state, dispatch] = useReducer(reducer, { settings, texts }, init);
  const [focused, setFocused] = useState(false);
  const [improved, setImproved] = useState<readonly GroupId[]>([]);
  const sectionRef = useRef<HTMLElement>(null);
  const sessionRef = useRef(0);
  const requestedRef = useRef(0);
  const savedRef = useRef(false);
  const { session, error } = state;

  const focus = useCallback(
    () => captureRef.current?.focus({ preventScroll: true }),
    [captureRef],
  );

  // Start making tasks for this test.
  useEffect(() => {
    if (nothingToDo({ settings, texts })) return;
    const client = taskClient();
    const id = newSessionId();
    sessionRef.current = id;
    const makeDocument =
      settings.test.mode === "goal" && settings.test.kind === "document";
    const count = makeDocument
      ? settings.test.count
      : Math.min(AHEAD + 1, goalCount(settings.test) ?? Infinity);
    requestedRef.current = count;
    const stop = client.listen({
      onMessage: (message) => {
        if (message.session !== id) return;
        if (message.type === "tasks")
          dispatch({ type: "tasks", tasks: message.tasks });
        else if (message.type === "resolved") dispatch(message);
        else dispatch({ type: "error", noTask: message.noTask });
      },
      onFail: () => dispatch({ type: "error", noTask: false }),
    });
    client.send({
      type: "start",
      session: id,
      groups: settings.groups,
      flavor: settings.flavor,
      texts,
      seed: Math.floor(Math.random() * 2 ** 32),
      count,
      document: makeDocument,
    });
    return stop;
  }, [settings, texts]);

  // Keep a few tasks ready ahead of the current one.
  const want = wanted(session);
  const isDocument =
    session.test.mode === "goal" && session.test.kind === "document";
  useEffect(() => {
    if (isDocument || error || sessionRef.current === 0) return;
    if (requestedRef.current >= want) return;
    taskClient().send({
      type: "more",
      session: sessionRef.current,
      count: want - requestedRef.current,
    });
    requestedRef.current = want;
  }, [want, isDocument, error]);

  // Solve a task again when the cursor starts it from somewhere unplanned.
  const resolving = session.resolving;
  const tasks = session.tasks;
  const sentRef = useRef(new Set<string>());
  useEffect(() => {
    if (sessionRef.current === 0) return;
    for (const { index, from } of resolving) {
      const key = `${index}:${from.line}:${from.col}:${from.topline}`;
      const task = tasks[index];
      if (!task || sentRef.current.has(key)) continue;
      sentRef.current.add(key);
      taskClient().send({
        type: "resolve",
        session: sessionRef.current,
        index,
        task,
        from,
      });
    }
  }, [resolving, tasks]);

  const started = session.startedAt !== null;
  useEffect(() => {
    if (started) onStart();
  }, [started, onStart]);

  // Count down a time test.
  const running = session.phase === "running";
  useEffect(() => {
    if (!running || session.test.mode !== "time") return;
    const timer = setInterval(
      () => dispatch({ type: "tick", now: performance.now() }),
      100,
    );
    return () => clearInterval(timer);
  }, [running, session.test.mode]);

  // A key waits only so long for the rest of a mapping.
  const typeahead = session.typeahead;
  const waiting = isWaiting(session);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(
      () => dispatch({ type: "stop-waiting", now: performance.now() }),
      MAPPING_TIMEOUT_MS,
    );
    return () => clearTimeout(timer);
  }, [waiting, typeahead]);

  // Keep finished time and goal tests for the stats page.
  const finished = session.phase === "finished";
  useEffect(() => {
    if (!finished || savedRef.current || session.test.mode === "unlimited") {
      return;
    }
    savedRef.current = true;
    const scores = results(session);
    if (scores.tasks === 0) return;
    void keepResult({
      schema: 1,
      date: new Date().toISOString(),
      test: session.test,
      groups: session.groups,
      hints: session.hints,
      flavor: session.flavor,
      sources: settings.sources,
      results: scores,
      tasks: session.records,
    }).then(setImproved);
  }, [finished, session, settings.sources]);

  // Keys from anywhere on the page. While another control has focus, only
  // Escape and the restart shortcuts.
  useEffect(() => {
    if (document.activeElement === document.body) focus();
    const apple = isApple(navigator);
    const onKeyDown = (event: KeyboardEvent): void => {
      const active = document.activeElement;
      // Escape outside the editor only goes back to it.
      if (event.key === "Escape" && active !== captureRef.current) {
        event.preventDefault();
        focus();
        return;
      }
      if (event.altKey && !event.ctrlKey && !event.metaKey) {
        if (event.code === "KeyR" || event.code === "KeyQ") {
          event.preventDefault();
          focus();
          onRestart();
          return;
        }
      }
      if (active && active !== document.body && active !== captureRef.current)
        return;
      const key = toVimKey(event, apple);
      if (key === null) return;
      event.preventDefault();
      if (active !== captureRef.current) focus();
      dispatch({ type: "key", key, now: performance.now() });
    };
    const onClick = ({ detail, target }: MouseEvent): void => {
      if (detail > 0 && target instanceof Element && target.closest("button"))
        focus();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("click", onClick, true);
    // Keys typed before this point are not seen; tests wait for the flag.
    sectionRef.current?.setAttribute("data-ready", "true");
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("click", onClick, true);
    };
  }, [focus, onRestart, captureRef]);

  const task = currentTask(session);
  const failure = finished || task ? null : error;
  const marks = new Map<string, Mark>();
  if (isDocument && task) {
    // The cells still to come on this text, up to the next edit. Regions
    // would overlap, so each one shows in its turn, and so do trips.
    for (const upcoming of session.tasks.slice(session.index + 1)) {
      if (!sameLines(upcoming.lines, task.lines)) break;
      if (upcoming.kind === "edit") break;
      if (upcoming.kind !== "move") continue;
      const { line, col } = upcoming.target;
      marks.set(`${line}:${col}`, { kind: "upcoming" });
    }
  }
  if (task?.kind === "move") {
    marks.set(`${task.target.line}:${task.target.col}`, { kind: "target" });
  }
  if (task?.kind === "trip") {
    // A cell visited twice shows the number of its next visit.
    task.targets.forEach(({ line, col }, i) => {
      const key = `${line}:${col}`;
      if (i < session.visited || marks.has(key)) return;
      const kind = i === session.visited ? "target" : "upcoming";
      marks.set(key, { kind, label: String(i + 1) });
    });
  }
  const editorLines = session.editor?.lines;
  const goal = task && editorLines ? regionOf(task, editorLines) : null;
  const editTarget = task?.kind === "edit" ? task.target : null;
  const editRegion = task?.kind === "edit" ? goal?.selection : undefined;
  const tabstop = session.editor?.options.tabstop ?? 8;
  const typedOver = useMemo(
    () => task?.kind === "edit" && typesOverLines(task, session.flavor),
    [task, session.flavor],
  );
  const editor = session.editor;
  const preview = useMemo(() => editor && substitutePreview(editor), [editor]);
  // A `:s` being typed shows what it leaves to change.
  const shownLines = preview?.lines ?? editorLines;
  const diff = useMemo(() => {
    if (!shownLines || !editTarget) return undefined;
    // Of two lines that swap, those to select are the ones that move.
    const rows = editRegion && selectionRows(shownLines, editRegion, tabstop);
    const region = new Set(rows?.keys());
    return textDiff(shownLines, editTarget, { region, typedOver });
  }, [shownLines, editTarget, editRegion, tabstop, typedOver]);
  const idle = useMemo(
    () => idleNotice(settings.groups, settings.flavor, texts),
    [settings.groups, settings.flavor, texts],
  );
  const stale = staleHint(session) !== null;
  const reserved = useReservedKeys();
  const { flavor, groups, mappings } = session;
  const hint = useMemo(
    () => task && typedHint(task, { flavor, groups, mappings }, reserved),
    [task, flavor, groups, mappings, reserved],
  );

  // The text the editor shows: a new one fades in.
  const textId =
    session.tasks[Math.min(session.index, session.tasks.length - 1)]
      ?.snippetId ?? "";

  let stage: ReactNode;
  if (failure) {
    stage = (
      <p className="notice" data-testid="notice">
        {(settings.groups.length === 0 ? kept : null) ??
          nothingToDo({ settings, texts }) ??
          (failure.noTask
            ? noTaskNotice({ settings, texts })
            : "something went wrong making tasks. alt+r tries again")}
      </p>
    );
  } else if (finished) {
    stage = (
      <ResultsView
        session={session}
        results={results(session)}
        improved={improved}
      />
    );
  } else {
    stage = (
      <>
        <div className="live" data-testid="live">
          {liveText(state)}
        </div>
        <div className="editor">
          {session.editor ? (
            <Buffer
              state={session.editor}
              focused={focused}
              marks={marks}
              region={
                goal && {
                  selection: goal.selection,
                  purpose: task?.kind === "select" ? "select" : "edit",
                }
              }
              exCommand={task?.kind === "edit" ? task.ex?.command : undefined}
              preview={preview}
              diff={diff}
              waiting={typeahead.keys.map((k) => k.key)}
              textId={textId}
              flash={session.mistakeSerial}
            />
          ) : (
            <p className="notice loading">making tasks</p>
          )}
          <p className="focus-hint" data-visible={!focused}>
            click or press escape to focus
          </p>
        </div>
        <div className="hint-row">
          {session.hints && (
            <HintStrip
              key={`${session.index}${stale ? "-stale" : ""}`}
              steps={stale ? null : hint}
            />
          )}
          <p
            className="blocked"
            data-testid="blocked"
            key={session.blocked?.serial}
          >
            {session.blocked && blockedMessage(session.blocked)}
          </p>
        </div>
        {idle && (
          <p className="idle" data-testid="idle">
            {idle}
          </p>
        )}
      </>
    );
  }

  return (
    <section
      ref={sectionRef}
      className="practice"
      data-phase={failure ? "error" : session.phase}
      data-task={session.index}
      onMouseDown={(event) => {
        if (event.target instanceof HTMLInputElement) return;
        event.preventDefault();
        focus();
      }}
    >
      <textarea
        ref={captureRef}
        className="key-capture"
        aria-label="Vim editor. Type vim commands. Shift Tab leaves it, Escape comes back."
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        readOnly
        value=""
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      />
      <div className="stage">{stage}</div>
    </section>
  );
}
