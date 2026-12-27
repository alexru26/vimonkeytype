/**
 * Recording and running macros: `q{reg}`, `q`, `@{reg}`, `@@` and `Q`,
 * ported from Neovim's `do_record`, `get_recorded`, `stuff_yank`,
 * `do_execreg` and `nv_regreplay`.
 *
 * A recording is kept in its register as text, as Neovim keeps it: each key
 * as the bytes it is typed as, a special key like `<BS>` as `K_SPECIAL`
 * (here U+0080) and two characters. So `"ap` puts the keys as text, and
 * `@a` runs any text as keys.
 */
import type { Editor } from "./editor";
import type { Key } from "./keys";
import { putRegister } from "./registers";
import type { Register, RegisterName } from "./state";

/** How many replayed keys one typed key may run, as if `<C-c>` stopped them. */
export const MAX_STUFFED_KEYS = 20_000;

/** Neovim's `K_SPECIAL`, which starts the code of a special key. */
const K_SPECIAL = "\x80";

/** The `K_SPECIAL` codes of the special keys the engine knows. */
const SPECIAL_CODES: Readonly<Record<string, string>> = {
  "<BS>": "kb",
  "<Del>": "kD",
  "<Up>": "ku",
  "<Down>": "kd",
  "<Left>": "kl",
  "<Right>": "kr",
};

const SPECIAL_KEYS: Readonly<Record<string, Key>> = Object.fromEntries(
  Object.entries(SPECIAL_CODES).map(([key, code]) => [code, key]),
);

/** The text a key is recorded as. */
function keyText(key: Key): string {
  const code = SPECIAL_CODES[key];
  if (code !== undefined) return K_SPECIAL + code;
  if (key === "<Esc>") return "\x1b";
  if (key === "<CR>") return "\r";
  if (key === "<NL>") return "\n";
  if (key === "<Tab>") return "\t";
  const ctrl = /^<C-(.)>$/.exec(key);
  if (ctrl?.[1] !== undefined) {
    const c = ctrl[1].toUpperCase().charCodeAt(0);
    return c >= 0x40 && c <= 0x5f ? String.fromCharCode(c - 0x40) : "";
  }
  return key;
}

/** The text that records `keys`. */
export function recordedText(keys: readonly Key[]): string {
  return keys.map(keyText).join("");
}

/**
 * The keys that text in a register or after `:norm` runs as, the reverse of
 * `recordedText`.
 */
export function textToKeys(text: string): Key[] {
  const keys: Key[] = [];
  const chars = Array.from(text);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i] ?? "";
    if (ch === K_SPECIAL) {
      const special = SPECIAL_KEYS[(chars[i + 1] ?? "") + (chars[i + 2] ?? "")];
      if (special !== undefined) {
        keys.push(special);
        i += 2;
        continue;
      }
    }
    const code = ch.codePointAt(0) ?? 0;
    if (ch === "\x1b") keys.push("<Esc>");
    else if (ch === "\r") keys.push("<CR>");
    else if (ch === "\n") keys.push("<NL>");
    else if (ch === "\t") keys.push("<Tab>");
    else if (code < 0x20)
      keys.push(`<C-${String.fromCharCode(code + 0x40).toLowerCase()}>`);
    else keys.push(ch);
  }
  return keys;
}

/** Whether `q` takes a register name to record into (`do_record`). */
export function isRecordRegister(name: string): boolean {
  return /^[a-zA-Z0-9"]$/.test(name);
}

/** `q{reg}`: starts recording typed keys into `name`. */
export function startRecording(editor: Editor, name: string): boolean {
  if (!isRecordRegister(name)) return false;
  editor.recording = { register: name, keys: [] };
  return true;
}

/**
 * `q` while recording: Neovim's `do_record` and `stuff_yank`. The `q` that
 * stopped is left out. An uppercase name appends to the register's last
 * line. The unnamed register stays as it was.
 */
export function stopRecording(editor: Editor): void {
  const recording = editor.recording;
  if (recording === null) return;
  editor.recording = null;
  const name = recording.register;
  editor.macro = { ...editor.macro, lastRecorded: name };
  const text = recordedText(recording.keys.slice(0, -1));
  // `q"` records into register 0, like a yank into the unnamed register.
  const index = (name === '"' ? "0" : name.toLowerCase()) as RegisterName;
  const old = editor.registers.values[index];
  let register: Register;
  if (/^[A-Z]$/.test(name) && old) {
    const lines = [...old.lines];
    lines[lines.length - 1] = (lines.at(-1) ?? "") + text;
    register = { ...old, lines };
  } else {
    register = { type: "char", lines: [text] };
  }
  editor.registers = {
    ...editor.registers,
    values: { ...editor.registers.values, [index]: register },
  };
}

/**
 * `{count}@{reg}`: Neovim's `do_execreg`, `count` times. The register's
 * lines go to the typeahead buffer as keys, with a line break between them and
 * after the last of whole lines. `@@` runs the register run last. Returns
 * false, after any error, when there is nothing to run.
 */
export function executeRegister(
  editor: Editor,
  name: string,
  count1: number,
): boolean {
  let regname = name;
  if (regname === "@") {
    if (editor.macro.lastExecuted === null) {
      editor.emsg("E748: No previously used register");
      return false;
    }
    regname = editor.macro.lastExecuted;
  }
  if (!/^[a-zA-Z0-9"-]$/.test(regname)) {
    editor.emsg(`E354: Invalid register name: '${regname}'`);
    return false;
  }
  editor.macro = { ...editor.macro, lastExecuted: regname };
  const register = putRegister(editor, regname);
  if (!register) return false;
  const keys: Key[] = [];
  register.lines.forEach((line, i) => {
    for (const key of textToKeys(line)) keys.push(key);
    if (register.type === "line" || i < register.lines.length - 1)
      keys.push("<NL>");
  });
  // Copies that the key limit would not let run are not made.
  const room = MAX_STUFFED_KEYS - editor.stuffedKeys;
  const all = [...keys];
  if (keys.length > 0)
    for (let n = 1; n < count1 && all.length <= room; n++)
      for (const key of keys) all.push(key);
  editor.macroQueue = all;
  editor.executing = true;
  return true;
}

/** `Q`: runs the register recorded last (Neovim's `nv_regreplay`). */
export function replayRecorded(editor: Editor, count1: number): boolean {
  const name = editor.macro.lastRecorded;
  if (name === null) {
    editor.emsg("E354: Invalid register name: '^@'");
    return false;
  }
  return executeRegister(editor, name, count1);
}
