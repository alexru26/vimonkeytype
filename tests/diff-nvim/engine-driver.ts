import { createState, feedKeys, operatorPending } from "@/vim";
import type { EditorState, Register } from "@/vim";
import {
  REGISTER_NAMES,
  type EditorCase,
  type EditorDriver,
  type EditorSnapshot,
  type RegisterSnapshot,
} from "./editor-driver";

function registerSnapshot(register: Register | undefined): RegisterSnapshot {
  if (!register) return { type: "", lines: [] };
  return { type: register.linewise ? "V" : "v", lines: [...register.lines] };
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

/** Runs cases through the vim engine, for comparison with Neovim. */
export function createEngineDriver(): EditorDriver {
  return {
    run({ lines, cursor, keys, options }: EditorCase): Promise<EditorSnapshot> {
      const state = feedKeys(createState(lines, cursor, options), keys);
      return Promise.resolve({
        lines: [...state.lines],
        cursor: { ...state.cursor },
        mode: operatorPending(state) ? "operator-pending" : state.mode,
        registers: registers(state),
      });
    },
    close: () => Promise.resolve(),
  };
}
