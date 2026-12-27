import {
  cleanJumplist,
  createState,
  feedKeys,
  incsearch,
  isVisualMode,
  lastPattern,
  operatorPending,
} from "@/vim";
import type { EditorState, Register } from "@/vim";
import {
  MARK_NAMES,
  REGISTER_NAMES,
  type MarkSnapshot,
  type EditorCase,
  type EditorDriver,
  type EditorSnapshot,
  type RegisterSnapshot,
} from "./editor-driver";

function registerSnapshot(register: Register | undefined): RegisterSnapshot {
  if (!register) return { type: "", lines: [] };
  const type =
    register.type === "block"
      ? `\x16${register.width + 1}`
      : register.type === "line"
        ? "V"
        : "v";
  return { type, lines: [...register.lines] };
}

function registers(state: EditorState): Record<string, RegisterSnapshot> {
  const { values, previous } = state.registers;
  const result: Record<string, RegisterSnapshot> = {};
  for (const name of REGISTER_NAMES) {
    const key = name === '"' ? (previous ?? "0") : name;
    result[name] = registerSnapshot(values[key as keyof typeof values]);
  }
  return result;
}

function mark(pos: { line: number; col: number } | null | undefined) {
  return pos ? { line: pos.line, byte: pos.col } : null;
}

function marks(state: EditorState): Record<string, MarkSnapshot | null> {
  return Object.fromEntries(
    MARK_NAMES.map((name) => [name, mark(state.marks[name])]),
  );
}

/** Whether the command line ends in the pattern being typed. */
function typesPattern({ cmdline }: EditorState): boolean {
  if (cmdline?.type !== ":") return true;
  const pattern = /^[^a-zA-Z]*[a-zA-Z]+!?\s*(.)(.*)$/.exec(cmdline.text);
  return !pattern?.[2]?.includes(pattern[1] ?? "");
}

/** Whether a case ends with 'incsearch' showing a match. */
export function showsMatch({ lines, cursor, keys, options }: EditorCase) {
  const state = feedKeys(createState(lines, cursor, options), keys);
  return incsearch(state) !== null;
}

/** Runs cases through the vim engine, for comparison with Neovim. */
export function createEngineDriver(): EditorDriver {
  return {
    run({ lines, cursor, keys, options }: EditorCase): Promise<EditorSnapshot> {
      const state = feedKeys(createState(lines, cursor, options), keys);
      // While a pattern is typed, Neovim shows the cursor after the match.
      // Once more than the pattern of a `:s` or `:g` is typed it does not.
      const match = incsearch(state);
      const atMatch = match !== null && typesPattern(state);
      return Promise.resolve({
        lines: [...state.lines],
        cursor: atMatch ? { ...match.end } : { ...state.cursor },
        visualStart: isVisualMode(state.mode) ? state.visual.anchor : null,
        mode: operatorPending(state) ? "operator-pending" : state.mode,
        registers: registers(state),
        marks: marks(state),
        pcmark: mark(state.jumps.pcmark),
        jumplist: (() => {
          const { list, index } = cleanJumplist(state.jumps, state.cursor.line);
          return {
            list: list.map((pos) => ({ line: pos.line, byte: pos.col })),
            index,
          };
        })(),
        topline: match ? match.topline : state.view.topline,
        scroll: state.view.scroll,
        search: {
          pattern: lastPattern(state)?.text ?? "",
          hlsearch: state.options.hlsearch && !state.search.noHlsearch,
          forward: state.search.offset.dir === "/",
        },
        cmdline: state.cmdline
          ? { type: state.cmdline.type, text: state.cmdline.text }
          : null,
        macro: {
          recording: state.recording?.register ?? "",
          recorded: state.macro.lastRecorded ?? "",
        },
      });
    },
    close: () => Promise.resolve(),
  };
}
