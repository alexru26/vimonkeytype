/**
 * Differential tests of the Vim flavor, with Vim's option defaults and
 * mappings, and the built-in `%`: motions, insertion, Visual mode and undo.
 */
import { describe } from "vitest";
import { INSERTS, MOTIONS, UNDO, VISUAL, testTopics } from "./engine-cases";

describe("engine matches Neovim, vim flavor", () => {
  testTopics(
    {
      "line jumps": MOTIONS["line jumps"] ?? [],
      "matching pair": MOTIONS["matching pair"] ?? [],
      "screen and scrolling": MOTIONS["screen and scrolling"] ?? [],
      search: MOTIONS.search ?? [],
      insertion: INSERTS,
      "visual: selecting": VISUAL.selecting ?? [],
      "visual: join": VISUAL.join ?? [],
      "undo and redo": UNDO,
    },
    { flavor: "vim" },
  );
});
