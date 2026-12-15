import { createState, feedKeys } from "@/vim";
import type { EditorCase, EditorDriver, EditorSnapshot } from "./editor-driver";

/** Runs cases through the vim engine, for comparison with Neovim. */
export function createEngineDriver(): EditorDriver {
  return {
    run({ lines, cursor, keys, options }: EditorCase): Promise<EditorSnapshot> {
      const state = feedKeys(createState(lines, cursor, options), keys);
      return Promise.resolve({
        lines: [...state.lines],
        cursor: { ...state.cursor },
        mode: state.mode,
      });
    },
    close: () => Promise.resolve(),
  };
}
