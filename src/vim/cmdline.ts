/**
 * The command line a search pattern is typed on after `/` or `?`, an ex
 * command after `:`, or the answer to a question of a surround, ported from
 * Neovim's `ex_getln.c` (`command_line_execute`, `command_line_handle_key`,
 * `command_line_erase_chars`, `command_line_insert_reg`,
 * `cmdline_paste_reg`).
 *
 * The cursor stays at the end of the text: there is no `<Left>`, history or
 * completion. While the pattern is typed the cursor in the buffer does not
 * move; `incsearch` works out where Neovim's 'incsearch' shows the match.
 */
import type { Editor } from "./editor";
import type { Key } from "./keys";
import { putRegister, isRegisterChar } from "./registers";
import { recordedText } from "./macro";
import { lastPattern } from "./search";
import type { Cmdline } from "./state";
import { charClass, prevCol, nextCol } from "./text";

/** What a key did to the command line. */
export type CmdlineResult =
  /** The line is still open. */
  | { readonly done: false }
  /** `<CR>`: run the waiting command with `text`. */
  | { readonly done: "execute"; readonly text: string }
  /** `<Esc>`, or `<BS>` on an empty line: drop the waiting command. */
  | { readonly done: "cancel" };

const OPEN = { done: false } as const;

/** The character a key types on the command line, or null. */
function keyText(key: Key): string | null {
  if (key === "<Tab>") return "\t";
  if (key === "<CR>") return "\r";
  if (key === "<NL>") return "\n";
  // A single character, printable or not: keys that `.` replays insert
  // control characters as they are.
  return Array.from(key).length === 1 ? key : null;
}

/** Neovim's `ascii_isspace`. */
function isSpace(ch: string): boolean {
  return ch === " " || (ch >= "\t" && ch <= "\r");
}

function charAt(text: string, col: number): string {
  const cp = text.codePointAt(col);
  return cp === undefined ? "" : String.fromCodePoint(cp);
}

/** `<C-w>`: deletes the word before the cursor, after any white space. */
function deleteWord(text: string): string {
  let p = prevCol(text, text.length);
  while (p > 0 && isSpace(charAt(text, p))) p = prevCol(text, p);
  const cls = charClass(charAt(text, p));
  while (p > 0 && charClass(charAt(text, p)) === cls) p = prevCol(text, p);
  if (charClass(charAt(text, p)) !== cls) p = nextCol(text, p);
  return text.slice(0, p);
}

/**
 * The text `<C-r>{reg}` puts on the line: the register's lines with a
 * carriage return between them (Neovim's `cmdline_paste_reg`), or the last
 * search pattern for `"/`. Without `<C-r><C-r>` Neovim types it, but every
 * character the line would act on is escaped, so it lands as it is.
 */
function registerText(editor: Editor, name: string): string | null {
  if (name === "/") return lastPattern(editor)?.text ?? null;
  if (!isRegisterChar(name)) return null;
  const register = putRegister(editor, name);
  return register ? register.lines.join("\r") : null;
}

/**
 * Opens the command line for `type`, with `command` waiting for it. `typed`
 * is how many keys were typed for that so far, and `text` is on the line from
 * the start (the range `:` gets from a count or a selection).
 */
export function openCmdline(
  editor: Editor,
  type: Cmdline["type"],
  count: number,
  command: unknown,
  typed: number,
  text = "",
): void {
  editor.cmdline = {
    type,
    text,
    waiting: null,
    mode: editor.mode,
    count,
    typed,
    command,
  };
  editor.mode = "cmdline";
}

/** Closes the command line, going back to the mode it was opened in. */
function close(editor: Editor, cmdline: Cmdline): void {
  editor.mode = cmdline.mode;
  editor.cmdline = null;
}

/** Handles one key on the command line. */
export function cmdlineKey(editor: Editor, key: Key): CmdlineResult {
  const cmdline = editor.cmdline;
  if (cmdline === null) return { done: "cancel" };
  const set = (
    text: string,
    waiting: Cmdline["waiting"] = null,
  ): CmdlineResult => {
    editor.cmdline = {
      ...cmdline,
      text,
      waiting,
      typed: cmdline.typed + 1,
    };
    return OPEN;
  };
  const { text, waiting } = cmdline;
  if (waiting === "<C-v>") {
    // Keys like `<Esc>` go on the line as they are, for `:norm`.
    return set(text + recordedText([key]));
  }
  if (waiting === "<C-r>" && (key === "<C-r>" || key === "<C-o>"))
    return set(text, "<C-r><C-r>");
  if (waiting !== null) {
    // `<Esc>` cancels the register insert and keeps the line.
    const pasted = key === "<Esc>" ? null : registerText(editor, key);
    return set(pasted === null ? text : text + pasted);
  }
  switch (key) {
    case "<CR>":
    case "<NL>":
      close(editor, cmdline);
      return { done: "execute", text };
    case "<Esc>":
      close(editor, cmdline);
      // An `<Esc>` that was not typed, as from a macro, runs the line.
      return editor.typed ? { done: "cancel" } : { done: "execute", text };
    case "<C-c>":
      close(editor, cmdline);
      return { done: "cancel" };
    case "<BS>":
    case "<C-h>":
      if (text === "") {
        // A question stays open (Neovim's `cmdprompt`).
        if (cmdline.type === "@") return set(text);
        close(editor, cmdline);
        return { done: "cancel" };
      }
      return set(text.slice(0, prevCol(text, text.length)));
    case "<C-w>":
      return set(text === "" ? text : deleteWord(text));
    case "<C-u>":
      return set("");
    case "<C-r>":
    case "<C-v>":
    case "<C-q>":
      return set(text, key === "<C-r>" ? "<C-r>" : "<C-v>");
    default: {
      const ch = keyText(key);
      return set(ch === null ? text : text + ch);
    }
  }
}
