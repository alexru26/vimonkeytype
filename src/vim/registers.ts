/**
 * The registers yanks and deletes fill, ported from Neovim's `ops.c` and
 * `register.c`: `"0` for yanks, `"1` to `"9` for deletes of lines, `"-` for
 * smaller deletes, and the unnamed register, which is whichever was written
 * last (Neovim's `y_previous`).
 */
import type { Editor } from "./editor";
import type { Register, RegisterName } from "./state";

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

/**
 * Neovim's `shift_delete_registers`: `"1` moves to `"2` and so on, `"9` is
 * dropped, and `"1` becomes the unnamed register, empty until it is filled.
 */
export function shiftDeleteRegisters(editor: Editor): void {
  const values = { ...editor.registers.values };
  for (let n = 9; n > 1; n--) {
    const from = values[String(n - 1) as RegisterName];
    const to = String(n) as RegisterName;
    if (from) values[to] = from;
    else delete values[to];
  }
  delete values["1"];
  editor.registers = { values, previous: "1" };
}

/**
 * The register a put without a register name uses: the last one written,
 * or `"0` when nothing was written yet (Neovim's `get_yank_register` for
 * pasting).
 */
export function putRegister(editor: Editor): Register | undefined {
  const name = editor.registers.previous ?? "0";
  return editor.registers.values[name];
}
