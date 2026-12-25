import { describe, expect, it } from "vitest";
import { createState, feedKeys, searchHighlights } from ".";

const lines = ["the cat and the hat", "no match here", "THE end"];

describe("searchHighlights", () => {
  it("shows every match of the last pattern with 'hlsearch'", () => {
    const state = feedKeys(createState(lines, { line: 0, col: 0 }), "/the<CR>");
    expect([...searchHighlights(state, 0, 2)]).toEqual([
      [
        0,
        [
          [0, 3],
          [12, 15],
        ],
      ],
    ]);
  });

  it("shows the pattern being typed and only the lines asked for", () => {
    const state = feedKeys(createState(lines, { line: 0, col: 0 }), "/a");
    expect(state.cmdline?.text).toBe("a");
    expect([...searchHighlights(state, 0, 0)]).toEqual([
      [
        0,
        [
          [5, 6],
          [8, 9],
          [17, 18],
        ],
      ],
    ]);
  });

  it("shows nothing without 'hlsearch', as in Vim", () => {
    const state = feedKeys(
      createState(lines, { line: 0, col: 0 }, { flavor: "vim" }),
      "/the<CR>",
    );
    expect(searchHighlights(state, 0, 2).size).toBe(0);
  });

  it("leaves out matches that take no characters", () => {
    const state = feedKeys(createState(lines, { line: 0, col: 0 }), "/x*<CR>");
    expect(searchHighlights(state, 0, 2).size).toBe(0);
  });
});
