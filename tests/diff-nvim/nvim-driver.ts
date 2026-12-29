import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { attach } from "neovim";
import { flavorOptions, type EditorOptions } from "@/vim";
import {
  MARK_NAMES,
  REGISTER_NAMES,
  type EditorCase,
  type EditorDriver,
  type EditorSnapshot,
  type Mode,
  type RegisterSnapshot,
} from "./editor-driver";

/**
 * Sets the window size and options, removes Neovim's default mappings for
 * Vim flavor, loads matchit's autoload script for Neovim flavor, as in a
 * session where `%` was already used (the first load resets the cursor's
 * desired column), loads nvim-surround when the case has it, makes the case's
 * own mappings, fills the buffer with `undolevels=-1`, so the setup itself
 * cannot be undone by `u`, then places the cursor.
 */
const SETUP_LUA = `
local lines, row, byte_col, options, vim_flavor, surround, vimrc = ...
vim.o.lines = options.height + 2
-- The preview of a :s hides the match 'incsearch' shows.
vim.o.inccommand = ""
for name, value in pairs(options) do
  if name ~= "height" then
    vim.o[name] = value
  end
end
if vim_flavor then
  for _, map in ipairs({
    { "n", "Y" }, { "i", "<C-W>" }, { "n", "gc" }, { "x", "gc" },
    { "o", "gc" }, { "n", "gcc" }, { "x", "*" }, { "x", "#" },
    { "x", "@" }, { "x", "Q" }, { "n", "&" }, { "n", "<C-L>" },
  }) do
    pcall(vim.keymap.del, map[1], map[2])
  end
else
  vim.cmd.runtime("autoload/matchit.vim")
end
if surround then
  -- The practice editor has no insert mode surrounds.
  vim.g.nvim_surround_no_insert_mappings = true
  vim.opt.runtimepath:append(surround)
  vim.cmd.runtime("plugin/nvim-surround.lua")
end
vim.api.nvim_exec2(vimrc, {})
vim.bo.undolevels = -1
vim.api.nvim_buf_set_lines(0, 0, -1, true, lines)
vim.bo.undolevels = -123456
vim.api.nvim_win_set_cursor(0, { row + 1, byte_col })
`;

const READ_STATE_LUA = `
local cursor = vim.api.nvim_win_get_cursor(0)
local names, mark_names = ...
local marks = {}
for _, c in ipairs(mark_names) do
  marks[c] = vim.fn.getpos("'" .. c)
end
local registers = {}
for _, name in ipairs(names) do
  registers[name] = {
    type = vim.fn.getregtype(name),
    lines = vim.fn.getreg(name, 1, 1),
  }
end
return {
  lines = vim.api.nvim_buf_get_lines(0, 0, -1, true),
  row = cursor[1] - 1,
  byte_col = cursor[2],
  mode = vim.api.nvim_get_mode().mode,
  visual = vim.fn.getpos("v"),
  registers = registers,
  marks = marks,
  pcmark = vim.fn.getpos("''"),
  jumplist = vim.fn.getjumplist(),
  topline = vim.fn.winsaveview().topline,
  scroll = vim.wo.scroll,
  search = {
    pattern = vim.fn.getreg("/"),
    hlsearch = vim.v.hlsearch,
    forward = vim.v.searchforward,
  },
  cmdtype = vim.fn.getcmdtype(),
  cmdline = vim.fn.getcmdline(),
  recording = vim.fn.reg_recording(),
  recorded = vim.fn.reg_recorded(),
}
`;

interface RawResult {
  lines: string[];
  row: number;
  byte_col: number;
  mode: string;
  /** Buffer, 1-based line, 1-based byte column, offset. */
  visual: [number, number, number, number];
  registers: Record<string, RegisterSnapshot>;
  /** `getpos()` of each mark: buffer, 1-based line, 1-based byte, offset. */
  marks: Record<string, [number, number, number, number]>;
  pcmark: [number, number, number, number];
  jumplist: [{ lnum: number; col: number }[] | object, number];
  topline: number;
  scroll: number;
  search: { pattern: string; hlsearch: number; forward: number };
  cmdtype: string;
  cmdline: string;
  recording: string;
  recorded: string;
}

/** A `getpos()` result as a mark, or null when the mark is not set. */
function markFromPos([, lnum, col]: [number, number, number, number]) {
  return lnum > 0 ? { line: lnum - 1, byte: col - 1 } : null;
}

/** The engine's options as Neovim option names and values. */
function nvimOptions(options: EditorOptions): Record<string, unknown> {
  const { flavor, surround, ...rest } = options;
  void flavor;
  void surround;
  return rest;
}

/** The nvim-surround release `package.json` pins. */
const SURROUND_PATH = fileURLToPath(
  new URL("../../node_modules/nvim-surround", import.meta.url),
);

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
  vimrc = "",
}: EditorCase): Promise<EditorSnapshot> {
  const startLine = lines[cursor.line];
  if (startLine === undefined) {
    throw new Error(`Cursor line ${cursor.line} is outside the buffer`);
  }
  const resolved = flavorOptions(options);
  const vimFlavor = resolved.flavor === "vim";
  const proc = spawn(
    "nvim",
    [
      "--embed",
      "--headless",
      "--clean",
      "-n",
      "-i",
      "NONE",
      // Vim does not load matchit by default.
      ...(vimFlavor ? ["--cmd", "let g:loaded_matchit = 1"] : []),
    ],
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
  let blocked = false;
  try {
    await nvim.lua(SETUP_LUA, [
      lines,
      cursor.line,
      colToByteCol(startLine, cursor.col),
      nvimOptions(resolved),
      vimFlavor,
      resolved.surround ? SURROUND_PATH : false,
      vimrc,
    ]);
    // Keys go through nvim_input, exactly as if typed, so Neovim's default
    // mappings (such as `Y` and matchit's `%`) apply and a case may end in
    // any mode. Neovim handles non-fast requests like nvim_exec_lua only once
    // it is waiting for input, so the state is read after all queued keys
    // are processed.
    //
    // All keys arrive at once, as if typed faster than Neovim can process
    // them. That differs from a person typing in two known cases, both
    // because after `f{char}` (also `F`, `t`, `T`) Neovim peeks at the next
    // key with mappings enabled. If the find fails, the beep flushes the
    // expanded mapping: `fx%` with no `x` on the line drops the `%`, while
    // a person typing it sees `%` run. And while recording a macro, the peek
    // records an extra internal key when another command follows. Cases
    // avoid both.
    await nvim.input(keys);
    // Waiting for the rest of a command (`d2`, `di`, `dg`), Neovim reads keys
    // without serving requests, so only the fast nvim_get_mode answers.
    if ((await nvim.mode).blocking) {
      blocked = true;
      throw new Error(`Neovim is blocked mid-command after ${keys}`);
    }
    const raw = (await nvim.lua(READ_STATE_LUA, [
      [...REGISTER_NAMES],
      [...MARK_NAMES],
    ])) as RawResult;
    const endLine = raw.lines[raw.row] ?? "";
    const mode = toMode(raw.mode);
    const [, visualLine, visualByte] = raw.visual;
    const registers: Record<string, RegisterSnapshot> = {};
    for (const name of REGISTER_NAMES) {
      const register = raw.registers[name];
      registers[name] = {
        type: register?.type ?? "",
        // An empty Lua table comes back as an object, not an array.
        lines: Array.isArray(register?.lines) ? register.lines : [],
      };
    }
    return {
      lines: raw.lines,
      cursor: { line: raw.row, col: byteColToCol(endLine, raw.byte_col) },
      visualStart: mode.startsWith("visual")
        ? {
            line: visualLine - 1,
            col: byteColToCol(raw.lines[visualLine - 1] ?? "", visualByte - 1),
          }
        : null,
      mode,
      registers,
      marks: Object.fromEntries(
        MARK_NAMES.map((name) => {
          const pos = raw.marks[name];
          return [name, pos ? markFromPos(pos) : null];
        }),
      ),
      pcmark: markFromPos(raw.pcmark),
      jumplist: {
        // An empty Lua table comes back as an object, not an array.
        list: (Array.isArray(raw.jumplist[0]) ? raw.jumplist[0] : []).map(
          ({ lnum, col }) => ({ line: lnum - 1, byte: col }),
        ),
        index: raw.jumplist[1],
      },
      topline: raw.topline - 1,
      scroll: raw.scroll,
      search: {
        pattern: raw.search.pattern,
        hlsearch: raw.search.hlsearch === 1,
        forward: raw.search.forward === 1,
      },
      cmdline:
        mode === "cmdline" ? { type: raw.cmdtype, text: raw.cmdline } : null,
      macro: { recording: raw.recording, recorded: raw.recorded },
    };
  } finally {
    // A blocked Neovim would not handle a quit request either.
    if (blocked) proc.kill();
    else nvim.quit();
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
