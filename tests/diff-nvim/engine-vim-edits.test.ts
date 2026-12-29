/**
 * Differential tests of editing commands in the Vim flavor.
 */
import { describe } from "vitest";
import { EDITS, testTopics } from "./engine-cases";

/** Vim's `defaults.vim` maps `Q` to `gq`. */
const MAPPED_Q = ["macros", "undo of replayed keys"];

describe("engine matches Neovim, vim flavor, editing", () => {
  testTopics(
    Object.fromEntries(
      Object.entries(EDITS).map(([topic, keys]) => [
        topic,
        MAPPED_Q.includes(topic) ? keys.filter((k) => !k.includes("Q")) : keys,
      ]),
    ),
    { flavor: "vim" },
  );
});
