import { spawn } from "node:child_process";
import { attach } from "neovim";
import type {
  EditorCase,
  EditorDriver,
  EditorSnapshot,
  Mode,
} from "./editor-driver";

/**
 * Loads matchit's autoload script, as in a session where `%` was already
 * used (the first load resets the cursor's desired column), sets any given
 * indent options, fills the buffer with `undolevels=-1`, so the setup itself
 * cannot be undone by `u`, then places the cursor.
 */
const SETUP_LUA = `
local lines, row, byte_col, options = ...
vim.cmd.runtime("autoload/matchit.vim")
for name, value in pairs(options) do
  vim.bo[name] = value
end
vim.bo.undolevels = -1
vim.api.nvim_buf_set_lines(0, 0, -1, true, lines)
vim.bo.undolevels = -123456
vim.api.nvim_win_set_cursor(0, { row + 1, byte_col })
`;

const READ_STATE_LUA = `
local cursor = vim.api.nvim_win_get_cursor(0)
return {
  lines = vim.api.nvim_buf_get_lines(0, 0, -1, true),
  row = cursor[1] - 1,
  byte_col = cursor[2],
  mode = vim.api.nvim_get_mode().mode,
}
`;

interface RawResult {
  lines: string[];
  row: number;
  byte_col: number;
  mode: string;
}

function byteColToCol(line: string, byteCol: number): number {
  return Buffer.from(line, "utf8").subarray(0, byteCol).toString("utf8").length;
}

function colToByteCol(line: string, col: number): number {
  return Buffer.byteLength(line.slice(0, col), "utf8");
}

/** Maps a `nvim_get_mode()` code to the engine's mode names. */
export function toMode(code: string): Mode {
  if (code.startsWith("no")) return "operator-pending";
  if (code.startsWith("n")) return "normal";
  if (code.startsWith("i")) return "insert";
  if (code.startsWith("R")) return "replace";
  if (code.startsWith("V")) return "visual-line";
  if (code.startsWith("v")) return "visual";
  if (code.startsWith("\x16")) return "visual-block";
  if (code.startsWith("c")) return "cmdline";
  throw new Error(`Unsupported Neovim mode: ${JSON.stringify(code)}`);
}

async function runInFreshNvim({
  lines,
  cursor,
  keys,
  options,
}: EditorCase): Promise<EditorSnapshot> {
  const startLine = lines[cursor.line];
  if (startLine === undefined) {
    throw new Error(`Cursor line ${cursor.line} is outside the buffer`);
  }
  const proc = spawn(
    "nvim",
    ["--embed", "--headless", "--clean", "-n", "-i", "NONE"],
    { stdio: ["pipe", "pipe", "inherit"] },
  );
  const exited = new Promise<void>((resolve) => {
    proc.once("exit", () => resolve());
  });
  await new Promise<void>((resolve, reject) => {
    proc.once("spawn", resolve);
    proc.once("error", reject);
  });
  const nvim = attach({ proc });
  try {
    await nvim.lua(SETUP_LUA, [
      lines,
      cursor.line,
      colToByteCol(startLine, cursor.col),
      options ?? {},
    ]);
    // Keys go through nvim_input, exactly as if typed, so Neovim's default
    // mappings (such as `Y` and matchit's `%`) apply and a case may end in
    // any mode. Neovim handles non-fast requests like nvim_exec_lua only once
    // it is waiting for input, so the state is read after all queued keys
    // are processed.
    //
    // All keys arrive at once, as if typed faster than Neovim can process
    // them. That differs from a person typing in one known case: after
    // `f{char}` (also `F`, `t`, `T`) Neovim peeks at the next key with
    // mappings enabled, and if the find fails, the beep flushes the
    // expanded mapping. So `fx%` with no `x` on the line drops the `%`,
    // while a person typing it sees `%` run. Cases avoid that sequence.
    await nvim.input(keys);
    const raw = (await nvim.lua(READ_STATE_LUA)) as RawResult;
    const endLine = raw.lines[raw.row] ?? "";
    return {
      lines: raw.lines,
      cursor: { line: raw.row, col: byteColToCol(endLine, raw.byte_col) },
      mode: toMode(raw.mode),
    };
  } finally {
    nvim.quit();
    await exited;
  }
}

/**
 * Runs every case in its own fresh, isolated headless Neovim, so no editor
 * state (registers, recordings, search, repeat, options) carries over between
 * cases. `nvim` must be on PATH.
 */
export function createNvimDriver(): EditorDriver {
  return {
    run: runInFreshNvim,
    close: () => Promise.resolve(),
  };
}
