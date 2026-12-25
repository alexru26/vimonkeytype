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
  isSearchCommand,
  type ParsedCommand,
  type ParsedMotion,
  type ParseContext,
  type ParsedVisual,
} from "./commands";
import { cmdlineKey, openCmdline } from "./cmdline";
import { commentBlock } from "./comment";
import { cursorDown, runMotion } from "./cursor";
import type { Flavor } from "./state";
import { isVisualMode, type Editor } from "./editor";
import { insertKey, startInsert } from "./insert";
import {
  MAX_STUFFED_KEYS,
  executeRegister,
  replayRecorded,
  startRecording,
  stopRecording,
} from "./macro";
import { jumpThroughList, setMark } from "./marks";
import { insertCheck, runScroll } from "./screen";
import type { Key } from "./keys";
import {
  addSub,
  doJoin,
  doPendingOperator,
  doPut,
  newOpArg,
  newVisualRegion,
  replaceChars,
  swapChars,
  type OpArg,
} from "./operators";
import { visualSearchKeys } from "./search";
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
  } else if (motion.command === "gc") {
    ok = commentObject(editor, oap, total0);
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
      motion.text,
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

/**
 * Neovim's `gc` text object, a Lua mapping that works as a motion: charwise
 * and exclusive (`nv_colon`), so with the cursor on a line that is no
 * comment the operator gets an empty region. Otherwise it selects the
 * commented lines with `:normal! {first}GV{last}G`, and the operator works
 * on that selection, with the count the selection would have.
 */
function commentObject(editor: Editor, oap: OpArg, count0: number): boolean {
  oap.motionType = "char";
  oap.inclusive = false;
  const block = commentBlock(editor);
  if (!block) return true;
  const jump = (line: number): void => {
    runMotion(editor, newOpArg(null, editor.cursor), "G", line + 1, undefined);
    editor.checkPcmark();
  };
  jump(block.first);
  startVisual(editor, "V", 0);
  editor.checkPcmark();
  jump(block.last);
  oap.start = { ...(editor.visual.anchor ?? editor.cursor) };
  oap.visual = { ...newVisualRegion("visual-line"), count0 };
  return true;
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
 * Runs the keys commands put in `editor.stuffQueue` and `editor.macroQueue`
 * as Neovim reads them: before any other key, stuffed ones first, not
 * filtered, and all dropped by a failing command. Keys added while they run
 * go before those waiting.
 */
export function runStuffed(editor: Editor): void {
  if (editor.stuffQueue.length === 0 && editor.macroQueue.length === 0) return;
  const { typed: wasTyped, stuffed: wasStuffed } = editor;
  // The keys still to be run, the next one last.
  const stuffed: Key[] = [];
  const waiting: Key[] = [];
  editor.typed = false;
  for (;;) {
    for (const key of editor.stuffQueue.reverse()) stuffed.push(key);
    for (const key of editor.macroQueue.reverse()) waiting.push(key);
    // Keys further back than the limit can never run.
    if (waiting.length > 2 * MAX_STUFFED_KEYS)
      waiting.splice(0, waiting.length - MAX_STUFFED_KEYS - 1);
    editor.stuffQueue = [];
    editor.macroQueue = [];
    editor.flushed = false;
    editor.stuffed = stuffed.length > 0;
    const key = stuffed.pop() ?? waiting.pop();
    if (key === undefined) break;
    // A macro that runs itself never ends in Neovim, until `<C-c>`.
    if (++editor.stuffedKeys > MAX_STUFFED_KEYS) {
      editor.typed = true;
      editor.stuffed = false;
      anyKey(editor, "<Esc>");
      break;
    }
    // Neovim's `insert_check` runs before every key, even replayed ones.
    if (editor.insert) insertCheck(editor);
    anyKey(editor, key);
    if (editor.flushed) stuffed.length = waiting.length = 0;
  }
  // A command a macro leaves unfinished waits for the keys typed next.
  if (!editor.executing) editor.pending = [];
  editor.flushed = false;
  editor.typed = wasTyped;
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
    editor.stuffQueue = [...countKeys(count1), "R", "<Tab>", "<Esc>"];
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
  editor.stuffQueue = [...kept, ...register, ...keys];
}

/**
 * Neovim's `prep_redo_cmd`: it stores a `<Nul>` after a command that takes
 * no second character. When `.` replays it, the `<Nul>` fails, which drops
 * the rest of a macro. Vim stores none.
 */
function prepRedoCmd(editor: Editor, keys: readonly Key[]): void {
  editor.redo = editor.options.flavor === "vim" ? keys : [...keys, "<Nul>"];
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
    if (
      !runMotion(
        editor,
        oap,
        command as MotionCommand,
        count0,
        parsed.char,
        parsed.text,
      )
    )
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
      prepRedoCmd(editor, prefix);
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
      prepRedoCmd(editor, [...registerKeys, ...prefix]);
      doPut(editor, command === "p", count1, null, parsed.register ?? null);
      break;
    case "<C-a>":
    case "<C-x>":
      prepRedoCmd(editor, prefix);
      addSub(editor, command === "<C-x>", count1);
      break;
    case ".":
      dot(editor, count0, parsed.register);
      return;
    case "m":
      if (!setMark(editor, parsed.char ?? "")) editor.beepFlush();
      break;
    case "<C-e>":
    case "<C-y>":
    case "<C-d>":
    case "<C-u>":
    case "<C-f>":
    case "<C-b>":
    case "zt":
    case "zz":
    case "zb":
    case "z<CR>":
    case "z.":
    case "z-":
    case "z+":
    case "z^":
      runScroll(editor, command, count0);
      break;
    case "<C-o>":
    case "<Tab>":
      if (!jumpThroughList(editor, command === "<C-o>" ? -count1 : count1))
        editor.beepFlush();
      break;
    case "q":
      // Neovim's `nv_record`.
      if (editor.recording !== null) stopRecording(editor);
      else if (!startRecording(editor, parsed.char ?? "")) editor.beepFlush();
      break;
    case "@":
      if (!executeRegister(editor, parsed.char ?? "", count1))
        editor.beepFlush();
      break;
    case "Q":
      // Vim's `defaults.vim` maps it to `gq`, which the engine does not have.
      if (editor.options.flavor === "vim" || !replayRecorded(editor, count1))
        editor.beepFlush();
      break;
    case "<C-l>":
      // Neovim maps it to also stop highlighting matches (`:nohlsearch`).
      if (editor.options.flavor === "neovim")
        editor.search = { ...editor.search, noHlsearch: true };
      break;
    default:
      // Motions, operators and their shorthands are handled above.
      break;
  }
  editor.checkCursor();
}

/** A command waiting for the command line, kept in `Cmdline.command`. */
type WaitingCommand =
  | { readonly visual: false; readonly parsed: ParsedCommand }
  | { readonly visual: true; readonly parsed: ParsedVisual };

/** The `/` or `?` that `parsed` runs, if it opens the command line. */
function searchOf(parsed: ParsedCommand): "/" | "?" | null {
  if (parsed.motion) {
    const { command, text } = parsed.motion;
    return isSearchCommand(command) && text === undefined ? command : null;
  }
  return isSearchCommand(parsed.command) && parsed.text === undefined
    ? parsed.command
    : null;
}

/** Runs a normal-mode command, then checks the jump it made. */
function runChecked(editor: Editor, parsed: ParsedCommand): void {
  const search = searchOf(parsed);
  if (search !== null) {
    const waiting: WaitingCommand = { visual: false, parsed };
    const count0 = parsed.motion
      ? totalCount(parsed.count0, parsed.motion.count0)
      : parsed.count0;
    openCmdline(editor, search, Math.max(count0, 1), waiting);
    return;
  }
  runNormal(editor, parsed);
  // Insert mode runs inside the command that starts it, so the command
  // ends, and checks the jump, only when insert mode does.
  if (!editor.inserting) editor.checkPcmark();
}

/** Runs a Visual mode command, then checks the jump it made. */
function runVisualChecked(editor: Editor, parsed: ParsedVisual): void {
  if (isSearchCommand(parsed.command) && parsed.text === undefined) {
    const waiting: WaitingCommand = { visual: true, parsed };
    openCmdline(editor, parsed.command, Math.max(parsed.count0, 1), waiting);
    return;
  }
  runVisual(editor, parsed);
  if (!editor.inserting) editor.checkPcmark();
}

/**
 * Handles one key on the command line. `<CR>` runs the command that
 * opened it with the text typed; `<Esc>` drops it.
 */
function cmdlineInput(editor: Editor, key: Key): void {
  const waiting = editor.cmdline?.command as WaitingCommand | undefined;
  const result = cmdlineKey(editor, key);
  if (result.done !== "execute" || waiting === undefined) return;
  const { text } = result;
  if (waiting.visual) {
    runVisualChecked(editor, { ...waiting.parsed, text });
    return;
  }
  const { parsed } = waiting;
  runChecked(
    editor,
    parsed.motion
      ? { ...parsed, motion: { ...parsed.motion, text } }
      : { ...parsed, text },
  );
}

/** How deep commands that run `:normal` may nest (Neovim's `do_cmdline`). */
const MAX_NORMAL_DEPTH = 200;

/**
 * Neovim's linewise Visual mode `@{reg}` and `Q` mappings, which run
 * `:normal! @{reg}` on each selected line: from the start of the line, with
 * whatever the keys leave unfinished ended as by `<Esc>`, and an error only
 * stopping that line. `Q` runs the register recorded last.
 */
function macroOnLines(editor: Editor, regname: string | null): void {
  const anchor = editor.visual.anchor ?? editor.cursor;
  const top = Math.min(anchor.line, editor.cursor.line);
  const bottom = Math.max(anchor.line, editor.cursor.line);
  // `:` is an operator on the selection, which ends Visual mode.
  const oap = newOpArg(null, anchor);
  oap.visual = newVisualRegion("visual-line");
  doPendingOperator(editor, oap, editor.curswant, []);
  if (editor.normalDepth >= MAX_NORMAL_DEPTH) {
    editor.emsg("E169: Command too recursive");
    return;
  }
  editor.normalDepth++;
  for (let line = top; line <= bottom; line++) {
    editor.cursor = { line: Math.min(line, editor.lineCount - 1), col: 0 };
    if (regname !== null) {
      editor.stuffQueue = ["@", regname];
      runStuffed(editor);
    }
    if (
      editor.pending.length > 0 ||
      editor.inserting ||
      editor.mode === "cmdline"
    ) {
      editor.stuffQueue = ["<Esc>"];
      runStuffed(editor);
    }
  }
  editor.normalDepth--;
  editor.setCurswant = true;
}

/** What the parser needs to know about `editor`. */
export function parseContext(editor: {
  readonly recording: unknown;
  readonly typed?: boolean;
  readonly options: { readonly flavor: Flavor };
}): ParseContext {
  return {
    bareQ: editor.recording !== null || editor.typed === false,
    flavor: editor.options.flavor,
  };
}

/** Handles one key in Visual mode, once `editor.pending` has it. */
function visualKey(
  editor: Editor,
  allows: CommandFilter,
): NormalCommand | null {
  const result = parseVisual(editor.pending, parseContext(editor));
  if (result.status === "incomplete") return null;
  editor.pending = [];
  if (result.status === "invalid") {
    if (result.setCurswant) editor.setCurswant = true;
    else if (!result.quiet) editor.beepFlush();
    return null;
  }
  const part = visualPart(result.parsed);
  if (part !== null && !allows(part)) return part;
  if (result.parsed.register !== undefined && !allows('"')) return '"';
  const { command, count0 } = result.parsed;
  if (
    (command === "@" || command === "Q") &&
    editor.mode === "visual-line" &&
    editor.options.flavor === "neovim"
  ) {
    macroOnLines(
      editor,
      command === "Q" ? editor.macro.lastRecorded : (result.parsed.char ?? ""),
    );
    return null;
  }
  if (
    (command === "*" || command === "#") &&
    editor.options.flavor === "neovim"
  ) {
    // Neovim maps them to search for the selected text.
    const keys = visualSearchKeys(editor, command === "*", Math.max(count0, 1));
    editor.stuffQueue = [...editor.stuffQueue, ...keys];
    return null;
  }
  runVisualChecked(editor, result.parsed);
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
  // keys replayed by `.` or a macro do not.
  if (editor.typed) editor.uSync();
  // `:normal` updates the desired column before each command, even one that
  // fails (Neovim's `exec_normal`).
  if (editor.normalDepth > 0 && editor.pending.length === 0)
    editor.updateCurswant();
  editor.pending = [...editor.pending, key];
  if (isVisualMode(editor.mode)) return visualKey(editor, allows);
  const result = parseNormal(editor.pending, parseContext(editor));
  if (result.status === "incomplete") return null;
  editor.pending = [];
  if (result.status === "invalid") {
    if (result.setCurswant) editor.setCurswant = true;
    else if (key !== "<Esc>" && !result.quiet) editor.beepFlush();
    return null;
  }
  const blocked = commandParts(result.parsed).find((part) => !allows(part));
  if (blocked !== undefined) return blocked;
  runChecked(editor, result.parsed);
  return null;
}

/**
 * Handles one key in whatever mode the editor is in. Only normal and
 * Visual mode commands go through `allows`.
 */
export function anyKey(
  editor: Editor,
  key: Key,
  allows?: CommandFilter,
): NormalCommand | null {
  if (editor.inserting) insertKey(editor, key);
  else if (editor.mode === "cmdline") cmdlineInput(editor, key);
  else return normalKey(editor, key, allows);
  return null;
}
