import { spawn } from "node:child_process";
import { attach } from "neovim";
import type {
  EditorCase,
  EditorDriver,
  EditorSnapshot,
  Mode,
} from "./editor-driver";

/**
 * Fills a fresh scratch buffer with `undolevels=-1`, so the setup itself cannot
 * be undone by `u`, then places the cursor.
 */
const SETUP_LUA = `
local lines, row, byte_col = ...
local prev = vim.api.nvim_get_current_buf()
local buf = vim.api.nvim_create_buf(false, true)
vim.bo[buf].undolevels = -1
vim.api.nvim_buf_set_lines(buf, 0, -1, true, lines)
vim.bo[buf].undolevels = -123456
vim.api.nvim_win_set_buf(0, buf)
vim.api.nvim_buf_delete(prev, { force = true })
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

/** Starts a clean, isolated headless Neovim (`nvim` must be on PATH). */
export async function startNvim(): Promise<EditorDriver> {
  const proc = spawn(
    "nvim",
    ["--embed", "--headless", "--clean", "-n", "-i", "NONE"],
    { stdio: ["pipe", "pipe", "inherit"] },
  );
  const spawned = new Promise<void>((resolve, reject) => {
    proc.once("spawn", resolve);
    proc.once("error", reject);
  });
  await spawned;
  const nvim = attach({ proc });

  return {
    async run({ lines, cursor, keys }: EditorCase): Promise<EditorSnapshot> {
      const startLine = lines[cursor.line];
      if (startLine === undefined) {
        throw new Error(`Cursor line ${cursor.line} is outside the buffer`);
      }
      // Keys go through nvim_input, exactly as if typed, so Neovim's default
      // mappings (such as `Y`) apply and a case may end in any mode. Neovim
      // handles non-fast requests like nvim_exec_lua only once it is waiting
      // for input, so each request below sees all previously queued keys.
      // `<C-\><C-n>` first returns to normal mode from wherever the last
      // case ended.
      await nvim.input("<C-\\><C-n>");
      await nvim.lua(SETUP_LUA, [
        lines,
        cursor.line,
        colToByteCol(startLine, cursor.col),
      ]);
      await nvim.input(keys);
      const raw = (await nvim.lua(READ_STATE_LUA)) as RawResult;
      const endLine = raw.lines[raw.row] ?? "";
      return {
        lines: raw.lines,
        cursor: { line: raw.row, col: byteColToCol(endLine, raw.byte_col) },
        mode: toMode(raw.mode),
      };
    },
    async close() {
      nvim.quit();
      await new Promise<void>((resolve) => {
        if (proc.exitCode !== null) resolve();
        else proc.once("exit", () => resolve());
      });
    },
  };
}
