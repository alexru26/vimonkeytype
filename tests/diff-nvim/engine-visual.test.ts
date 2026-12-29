/**
 * Differential tests of Visual mode against Neovim.
 */
import { describe } from "vitest";
import { OPTION_SETS } from "./cases";
import { VISUAL, testTopics } from "./engine-cases";

describe("engine matches Neovim, visual", () => {
  testTopics(VISUAL);

  for (const [name, options] of Object.entries(OPTION_SETS)) {
    const keys = [
      ...(VISUAL.indent ?? []),
      ...(VISUAL["block insert"] ?? []),
      ...(VISUAL.replace ?? []),
    ];
    testTopics({ [`with ${name}`]: keys }, options);
  }
});
