/**
 * Differential tests of motions, insertion, undo and macros: every case runs
 * through the vim engine and a real headless Neovim, and the buffer, cursor
 * and mode must match.
 */
import { describe, expect, it } from "vitest";
import {
  OPTION_SETS,
  caseName,
  casesFor,
  engine,
  expectSameAsNvim,
  nvim,
} from "./cases";
import {
  DOT_IN_MACROS,
  EDITS,
  INSERTS,
  MOTIONS,
  UNDO,
  commentCases,
  testCases,
  testTopics,
} from "./engine-cases";

describe("engine matches Neovim", () => {
  testTopics(MOTIONS);
  testTopics({ insertion: INSERTS, "undo and redo": UNDO });

  for (const [name, options] of Object.entries(OPTION_SETS)) {
    const keys = [...(MOTIONS["basic movement"] ?? []), ...INSERTS];
    testTopics({ [`with ${name}`]: keys }, options);
  }

  describe("counted macros inside a macro with a huge count", () => {
    const lines = ["a".repeat(30), "b".repeat(34), "c".repeat(32)];
    it.concurrent.each([
      "qbxqqa10@bjqgg9999@a",
      "qbxqqa10@bjqgg9999Q",
      "qbxqqa10@bjqgg999@aj@@",
      "qcxqqb3@cqqa3@bjqgg9999@a",
      "qcxqqb3@cqqa3@bA;<Esc>0jqgg9999@a",
      "qbA;<Esc>qqa5@bjqgg9999@a",
    ])("%s", async (keys) => {
      await expectSameAsNvim({ lines, cursor: { line: 0, col: 0 }, keys });
    });
  });

  testTopics({ "`.` inside a macro": DOT_IN_MACROS });

  describe("undo of macros that break undo themselves", () => {
    const keys = [
      "qaA x<C-u>y<Esc>q@au",
      "qaA x<C-u>y<Esc>q@auu",
      "qaA x<C-w>y<Esc>jq2@au<C-r>",
      "qa3A x<C-w>y<Esc>jq@au",
      "qaA x<C-u>y<Esc>qVj@au",
    ];
    it.concurrent.each(casesFor(keys).map((c) => [caseName(c), c] as const))(
      "%s",
      async (_, c) => {
        const [actual, expected] = await Promise.all([
          engine.run(c),
          nvim.run(c),
        ]);
        // Neovim records a mapped `<C-u>` in a code of its own.
        delete actual.registers.a;
        delete expected.registers.a;
        expect(actual, JSON.stringify(c)).toEqual(expected);
      },
    );
  });

  describe("commenting with a 'commentstring'", () => {
    testCases(commentCases(EDITS.commenting ?? []));
  });
});
