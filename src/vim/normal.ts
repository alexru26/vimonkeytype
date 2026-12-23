/**
 * Normal mode: running a parsed command. Each command follows its `nv_*`
 * function in Neovim's `normal.c`. As in Neovim, keys typed in Visual mode
 * come through here too.
 */
import {
  MAX_COUNT,
  MOTION_SET,
  TEXT_OBJECT_SET,
  charKey,
  commandKeys,
  commandParts,
  countKeys,
  nameKeys,
  parseNormal,
  parseVisual,
  visualPart,
  type CommandFilter,
  type MotionCommand,
  type NormalCommand,
  type Operator,
  type ParsedCommand,
  type ParsedMotion,
} from "./commands";
import { cursorDown, runMotion } from "./cursor";
import { isVisualMode, type Editor } from "./editor";
import { insertKey, startInsert } from "./insert";
import type { Key } from "./keys";
import {
  addSub,
  doJoin,
  doPendingOperator,
  doPut,
  newOpArg,
  replaceChars,
  swapChars,
  type OpArg,
} from "./operators";
import { selectObject } from "./textobjects";
import { nextCol } from "./text";
import { redo, undo } from "./undo";
import { reselect, runVisual, startVisual } from "./visual";

/** Neovim's `nv_lineop`: `dd`, `cc`, `yy`, `>>` and the like. */
function lineOperator(editor: Editor, oap: OpArg, count1: number): boolean {
  oap.motionType = "line";
  if (!cursorDown(editor, count1 - 1)) return false;
  if (oap.op === "d" || oap.op === "<" || oap.op === ">") editor.beginlineSol();
  else if (oap.op !== "y") editor.beginlineWhite(true);
  return true;
}

/** Multiplies the operator and motion counts, as Neovim's `normal_cmd`. */
function totalCount(count0: number, motionCount0: number): number {
  if (count0 === 0) return motionCount0;
  if (motionCount0 === 0) return count0;
  return Math.min(count0 * motionCount0, MAX_COUNT);
}

/** Runs an operator with its motion, text object or line. */
function runOperator(
  editor: Editor,
  op: Operator,
  motion: ParsedMotion,
  total0: number,
  oldCol: number,
  register: string | undefined,
): void {
  const oap = newOpArg(op, editor.cursor);
  oap.regname = register ?? null;
  const count1 = Math.max(total0, 1);
  let ok: boolean;
  if (motion.command === "line") {
    ok = lineOperator(editor, oap, count1);
  } else if (TEXT_OBJECT_SET.has(motion.command)) {
    ok = selectObject(
      editor,
      oap,
      motion.command.charAt(0) === "a",
      motion.command.charAt(1),
      count1,
    );
  } else {
    ok = runMotion(
      editor,
      oap,
      motion.command as MotionCommand,
      total0,
      motion.char,
    );
  }
  if (!ok) {
    editor.beepFlush();
    return;
  }
  const keys = commandKeys({
    count0: total0,
    command: op,
    motion: { ...motion, count0: 0 },
    ...(register !== undefined && { register }),
  });
  doPendingOperator(editor, oap, oldCol, keys);
}

/** The operator commands the shorthands `x`, `X`, `D`, `C`, `s`, `S` and `Y` run. */
const SHORTHANDS: Readonly<
  Record<string, { op: Operator; motion: MotionCommand | "line" }>
> = {
  x: { op: "d", motion: "l" },
  X: { op: "d", motion: "h" },
  D: { op: "d", motion: "$" },
  C: { op: "c", motion: "$" },
  s: { op: "c", motion: "l" },
  S: { op: "c", motion: "line" },
  Y: { op: "y", motion: "$" },
};

/**
 * Feeds `keys` as if Neovim read them from its stuff buffer: not mapped,
 * not filtered, and stopped by a failing command.
 */
function stuffKeys(editor: Editor, keys: readonly Key[]): void {
  const wasStuffed = editor.stuffed;
  editor.stuffed = true;
  editor.flushed = false;
  for (const key of keys) {
    if (editor.flushed) break;
    if (editor.inserting) insertKey(editor, key);
    else normalKey(editor, key);
  }
  editor.pending = [];
  editor.flushed = false;
  editor.stuffed = wasStuffed;
}

/** `r{char}`: Neovim's `nv_replace`. */
function replaceCommand(
  editor: Editor,
  char: string,
  count0: number,
  count1: number,
): void {
  const text = editor.text;
  let end = editor.cursor.col;
  for (let n = 0; n < count1; n++) {
    if (end >= text.length) {
      editor.beepFlush();
      return;
    }
    end = nextCol(text, end);
  }
  if (char === "\t" && (editor.options.expandtab || editor.options.smarttab)) {
    // With 'expandtab' or 'smarttab' a tab goes through Replace mode, to get
    // the indent right.
    stuffKeys(editor, [...countKeys(count1), "R", "<Tab>", "<Esc>"]);
    return;
  }
  if (char === "\r" || char === "\n") {
    // The characters are deleted and one line break inserted, whatever the
    // count.
    editor.uSaveCursor();
    const col = editor.cursor.col;
    editor.setText(text.slice(0, col) + text.slice(end));
    startInsert(editor, "r", count1, [...countKeys(count0), "r"]);
    const wasStuffed = editor.stuffed;
    editor.stuffed = true;
    insertKey(editor, "<CR>");
    insertKey(editor, "<Esc>");
    editor.stuffed = wasStuffed;
    return;
  }
  editor.redo = [...countKeys(count0), "r", charKey(char)];
  replaceChars(editor, char, count1);
}

/**
 * `.`: Neovim's `nv_dot`, with a count replacing the original one. A change
 * of a selection is repeated on as much text from the cursor (`start_redo`).
 *
 * A register typed before `.` stays set for the repeated command, and so
 * does the count (Neovim keeps `opcount` while a register is named), which
 * then multiplies the count that replaced the original one: `"a2.` repeats
 * `dw` as `4dw` into `"a`.
 */
function dot(
  editor: Editor,
  count0: number,
  regname: string | undefined,
): void {
  const last = editor.redo;
  if (!last) {
    editor.beepFlush();
    return;
  }
  let keys = last;
  // Neovim's `start_redo`: a numbered register goes up by one each time,
  // so `"1p...` puts older and older deletes.
  let register: Key[] = [];
  if (keys[0] === '"' && keys[1] !== undefined) {
    const name = keys[1];
    register = ['"', /^[1-8]$/.test(name) ? String(Number(name) + 1) : name];
    keys = keys.slice(2);
  }
  if (keys[0] === "v") {
    keys = keys.slice(1);
    editor.visual.anchor = { ...editor.cursor };
    editor.mode = "visual";
    editor.redoingVisual = true;
  }
  if (count0 > 0) {
    let i = 0;
    while (i < keys.length && /^[0-9]$/.test(keys[i] ?? "")) i++;
    keys = [...countKeys(count0), ...keys.slice(i)];
  }
  const kept =
    regname === undefined ? [] : [...countKeys(count0), '"', regname];
  stuffKeys(editor, [...kept, ...register, ...keys]);
}

/** Runs a complete normal-mode command. */
export function runNormal(editor: Editor, parsed: ParsedCommand): void {
  editor.updateCurswant();
  const oldCol = editor.curswant;
  const { count0, command } = parsed;
  const count1 = Math.max(count0, 1);
  const cursor = editor.cursor;
  const prefix = [...countKeys(count0), ...nameKeys(command)];
  const registerKeys: Key[] =
    parsed.register !== undefined ? ['"', parsed.register] : [];

  if (parsed.motion) {
    runOperator(
      editor,
      command as Operator,
      parsed.motion,
      totalCount(count0, parsed.motion.count0),
      oldCol,
      parsed.register,
    );
    editor.checkCursor();
    return;
  }
  if (MOTION_SET.has(command)) {
    const oap = newOpArg(null, cursor);
    if (!runMotion(editor, oap, command as MotionCommand, count0, parsed.char))
      editor.beepFlush();
    editor.checkCursor();
    return;
  }
  // Neovim maps `Y` to `y$`; in Vim it is `yy`.
  const shorthand =
    command === "Y" && editor.options.flavor === "vim"
      ? ({ op: "y", motion: "line" } as const)
      : SHORTHANDS[command];
  if (shorthand) {
    runOperator(
      editor,
      shorthand.op,
      { count0: 0, command: shorthand.motion },
      count0,
      oldCol,
      parsed.register,
    );
    editor.checkCursor();
    return;
  }
  switch (command) {
    case "i":
    case "a":
    case "I":
    case "A":
    case "o":
    case "O":
    case "R":
      startInsert(editor, command, count1, prefix);
      return;
    case "u":
      undo(editor, count1);
      break;
    case "<C-r>":
      redo(editor, count1);
      break;
    case "r":
      replaceCommand(editor, parsed.char ?? "", count0, count1);
      break;
    case "~":
      if (editor.text === "") {
        editor.beepFlush();
        break;
      }
      editor.redo = prefix;
      swapChars(editor, count1);
      break;
    case "J":
    case "gJ": {
      // Neovim's `nv_join`: two lines at least, fewer near the end.
      let n = Math.max(count0, 2);
      if (cursor.line + n > editor.lineCount) {
        if (n <= 2) {
          editor.beepFlush();
          break;
        }
        n = editor.lineCount - cursor.line;
      }
      editor.redo = [...countKeys(n), ...nameKeys(command)];
      doJoin(editor, n, command === "J", true, true);
      break;
    }
    case "v":
    case "V":
    case "<C-v>":
      startVisual(editor, command, count0);
      break;
    case "gv":
      reselect(editor);
      break;
    case "p":
    case "P":
      editor.redo = [...registerKeys, ...prefix];
      doPut(editor, command === "p", count1, null, parsed.register ?? null);
      break;
    case "<C-a>":
    case "<C-x>":
      editor.redo = prefix;
      addSub(editor, command === "<C-x>", count1);
      break;
    case ".":
      dot(editor, count0, parsed.register);
      return;
    default:
      // Motions, operators and their shorthands are handled above.
      break;
  }
  editor.checkCursor();
}

/** Handles one key in Visual mode, once `editor.pending` has it. */
function visualKey(
  editor: Editor,
  allows: CommandFilter,
): NormalCommand | null {
  const result = parseVisual(editor.pending);
  if (result.status === "incomplete") return null;
  editor.pending = [];
  if (result.status === "invalid") {
    if (result.setCurswant) editor.setCurswant = true;
    else editor.beepFlush();
    return null;
  }
  const part = visualPart(result.parsed);
  if (part !== null && !allows(part)) return part;
  runVisual(editor, result.parsed);
  return null;
}

/**
 * Handles one key in normal or Visual mode. A complete command that `allows` rejects
 * is dropped, like an unknown one, and the first rejected part (operator
 * or motion) is returned so the caller can say why.
 */
export function normalKey(
  editor: Editor,
  key: Key,
  allows: CommandFilter = () => true,
): NormalCommand | null {
  // Every typed key closes the open undo block (Neovim's `may_sync_undo`);
  // keys replayed by `.` do not.
  if (!editor.stuffed) editor.uSync();
  editor.pending = [...editor.pending, key];
  if (isVisualMode(editor.mode)) return visualKey(editor, allows);
  const result = parseNormal(editor.pending);
  if (result.status === "incomplete") return null;
  editor.pending = [];
  if (result.status === "invalid") {
    if (result.setCurswant) editor.setCurswant = true;
    else if (key !== "<Esc>") editor.beepFlush();
    return null;
  }
  const blocked = commandParts(result.parsed).find((part) => !allows(part));
  if (blocked !== undefined) return blocked;
  runNormal(editor, result.parsed);
  return null;
}
