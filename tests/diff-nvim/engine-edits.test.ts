/**
 * Differential tests of editing commands against Neovim.
 */
import { describe } from "vitest";
import { OPTION_SETS } from "./cases";
import { EDITS, testTopics } from "./engine-cases";

describe("engine matches Neovim, editing", () => {
  testTopics(EDITS);

  for (const [name, options] of Object.entries(OPTION_SETS)) {
    const keys = [
      ...(EDITS.indent ?? []),
      ...(EDITS.replace ?? []),
      ...(EDITS.change ?? []),
    ];
    testTopics({ [`with ${name}`]: keys }, options);
  }
});
