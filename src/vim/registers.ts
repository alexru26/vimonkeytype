/**
 * Registers, ported from Neovim's `ops.c`: `"0` for yanks, `"1` to `"9` for
 * deletes of lines, `"-` for smaller deletes, `"a` to `"z` for text the user
 * names (`"A` to `"Z` append to them), `"_` that keeps nothing, and the
 * unnamed register, which is whichever was written last (Neovim's
 * `y_previous`).
 *
 * A register is named as typed after `"`, or null when none was given.
 */
import type { Editor } from "./editor";
import type { Register, RegisterName } from "./state";

/**
 * The characters `"` takes: Neovim's `valid_yank_reg(regname, false)` minus
 * the registers the engine does not have (`.`, `:`, `%`, `#`, `=`, `*`, `+`).
 */
export function isRegisterChar(ch: string): boolean {
  return /^[a-zA-Z0-9"_-]$/.test(ch);
}

/** Neovim's `op_reg_index`: where a register name keeps its text, if anywhere. */
function regIndex(regname: string): RegisterName | null {
  if (/^[0-9-]$/.test(regname)) return regname as RegisterName;
  if (/^[a-zA-Z]$/.test(regname)) return regname.toLowerCase() as RegisterName;
  return null;
}

function isAppend(regname: string | null): boolean {
  return regname !== null && /^[A-Z]$/.test(regname);
}

/** Stores `register` under `name` and makes it the unnamed register. */
export function setRegister(
  editor: Editor,
  name: RegisterName,
  register: Register,
): void {
  editor.registers = {
    values: { ...editor.registers.values, [name]: register },
    previous: name,
  };
}

/** Stores `register` under `name`, leaving the unnamed register alone. */
function storeRegister(
  editor: Editor,
  name: RegisterName,
  register: Register,
): void {
  editor.registers = {
    ...editor.registers,
    values: { ...editor.registers.values, [name]: register },
  };
}

/**
 * The end of Neovim's `op_yank_reg` when appending: lines go after the old
 * ones, a linewise yank makes the whole register linewise, and charwise text
 * continues the old last line.
 */
function appended(old: Register, added: Register): Register {
  const type = added.type === "line" ? "line" : old.type;
  if (type === "char") {
    const lines = [...old.lines];
    const last = lines.pop() ?? "";
    return {
      type,
      lines: [...lines, last + (added.lines[0] ?? ""), ...added.lines.slice(1)],
    };
  }
  const lines = [...old.lines, ...added.lines];
  return old.type === "block" && type === "block"
    ? { type, lines, width: old.width }
    : { type: type === "block" ? "line" : type, lines };
}

/**
 * Neovim's `op_yank` into the register named `regname`: `"0` without a
 * name (or with `""`), nothing for `"_`.
 */
export function yankInto(
  editor: Editor,
  regname: string | null,
  register: Register,
): void {
  if (regname === "_") return;
  const name = (regname !== null && regIndex(regname)) || "0";
  const old = editor.registers.values[name];
  setRegister(
    editor,
    name,
    isAppend(regname) && old ? appended(old, register) : register,
  );
}

/**
 * Neovim's `shift_delete_registers`: `"1` moves to `"2` and so on, `"9` is
 * dropped, and `"1` becomes empty and, unless a register is appended to,
 * the unnamed register.
 */
function shiftDeleteRegisters(editor: Editor, append: boolean): void {
  const values = { ...editor.registers.values };
  for (let n = 9; n > 1; n--) {
    const from = values[String(n - 1) as RegisterName];
    const to = String(n) as RegisterName;
    if (from) values[to] = from;
    else delete values[to];
  }
  delete values["1"];
  editor.registers = {
    values,
    previous: append ? editor.registers.previous : "1",
  };
}

/**
 * The yank half of Neovim's `op_delete`: the named register, then `"1`
 * (shifting the others) for a delete of lines or one that `toRegOne` says
 * goes there, and `"-` for a `small` delete (within one line) without a name.
 */
export function deleteInto(
  editor: Editor,
  regname: string | null,
  region: () => Register,
  toRegOne: boolean,
  small: boolean,
): void {
  if (regname === "_") return;
  if (regname !== null) yankInto(editor, regname, region());
  if (toRegOne) {
    shiftDeleteRegisters(editor, isAppend(regname));
    storeRegister(editor, "1", region());
  }
  if (regname === null && small) setRegister(editor, "-", region());
}

/**
 * The register a put of `regname` uses: without a name (or with `""`) the
 * last one written, or `"0` when nothing was written yet (Neovim's
 * `get_yank_register` for pasting). `"_` puts nothing.
 */
export function putRegister(
  editor: Editor,
  regname: string | null = null,
): Register | undefined {
  if (regname === "_") return undefined;
  if (regname === null || regname === '"') {
    const name = editor.registers.previous ?? "0";
    return editor.registers.values[name];
  }
  return editor.registers.values[regIndex(regname) ?? "0"];
}
