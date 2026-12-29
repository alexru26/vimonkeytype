import { describe, expect, it } from "vitest";
import { createState, feedKeys, parseKeys } from "./index";
import { keysFor, mappingMode, parseMappings } from "./mappings";

describe("parseMappings", () => {
  it("reads every map command, abbreviated too, with its modes", () => {
    const modes = (line: string) => {
      const [mapping] = parseMappings(`${line} a b`).mappings;
      return mapping && [mapping.modes.join(""), mapping.remap];
    };
    expect(modes("map")).toEqual(["nxo", true]);
    expect(modes("noremap")).toEqual(["nxo", false]);
    expect(modes("nmap")).toEqual(["n", true]);
    expect(modes("nn")).toEqual(["n", false]);
    expect(modes("xnoremap")).toEqual(["x", false]);
    expect(modes("vmap")).toEqual(["x", true]);
    expect(modes("ono")).toEqual(["o", false]);
    expect(modes("inoremap <silent>")).toEqual(["i", false]);
    expect(modes(":imap")).toEqual(["i", true]);
  });

  it("puts the leader in, as it was when the mapping was read", () => {
    const { mappings, problems } = parseMappings(
      [
        "nnoremap <leader>a x",
        'let mapleader = "\\<Space>"',
        "nnoremap <Leader>a x",
        "let g:mapleader = ','",
        "nnoremap <leader>a x",
      ].join("\n"),
    );
    expect(problems).toEqual([]);
    expect(mappings.map((m) => m.lhs)).toEqual([
      ["\\", "a"],
      [" ", "a"],
      [",", "a"],
    ]);
  });

  it("keeps the last mapping of the same keys, mode by mode", () => {
    const { mappings } = parseMappings("map a b\nnnoremap a c\nnmap a d");
    expect(mappings.map((m) => [m.modes.join(""), m.rhs.join("")])).toEqual([
      ["xo", "b"],
      ["n", "d"],
    ]);
  });

  it("skips comments and blank lines, and names what it cannot use", () => {
    const { mappings, problems } = parseMappings(
      [
        '" my mappings',
        "",
        "set number",
        "nnoremap <M-j> 5j",
        "nnoremap <expr> j v:count ? 'j' : 'gj'",
        "nnoremap x",
        "cnoremap jk <Esc>",
        "nnoremap a dd | normal p",
        "nnoremap <F2> dd",
        "let mapleader = space",
        "nnoremap ok <C-d>",
        "nnoremap lit <foo>",
      ].join("\r\n"),
    );
    expect(mappings.map((m) => [m.lhs.join(""), m.rhs])).toEqual([
      ["ok", ["<C-d>"]],
      ["lit", ["<", "f", "o", "o", ">"]],
    ]);
    expect(problems.map((p) => [p.line, p.message])).toEqual([
      [3, "only mappings and let mapleader are read"],
      [4, "<M-j> is not supported"],
      [5, "<expr> is not supported"],
      [6, "a mapping needs the keys to type and what they do"],
      [7, "cnoremap is not supported"],
      [8, "write <Bar> for a | in a mapping"],
      [9, "<F2> is not supported"],
      [10, "the leader must be a string in quotes"],
    ]);
  });
});

describe("mappingMode", () => {
  it("follows what the next key would be read as", () => {
    const after = (keys: string) =>
      mappingMode(
        feedKeys(
          createState(
            ["one (two) three"],
            { line: 0, col: 0 },
            { surround: true },
          ),
          keys,
        ),
      );
    const expected: Record<string, string | null> = {
      "": "n",
      "3": "n",
      '"a': "n",
      '"a3': "n",
      '"': null,
      g: null,
      f: null,
      d: "o",
      '"a2d3': "o",
      gu: "o",
      ys: "o",
      di: null,
      ds: null,
      v: "x",
      v3: "x",
      vi: null,
      i: "i",
      "i<C-r>": null,
      R: "i",
      ":": null,
      "/on": null,
    };
    for (const [keys, mode] of Object.entries(expected))
      expect(after(keys), keys).toBe(mode);
  });
});

describe("keysFor", () => {
  const state = (keys: string) =>
    feedKeys(createState(["one two"], { line: 0, col: 0 }), keys);
  const none = new Set<string>();

  it("keeps the default key unless it is taken", () => {
    const { mappings } = parseMappings("nnoremap <Space> w");
    expect(keysFor(state(""), "w", mappings, none)).toEqual(["w"]);
  });

  it("finds the mapping that types a key which another one took", () => {
    const { mappings } = parseMappings("nnoremap ; :\nnnoremap gs ;");
    expect(keysFor(state(""), ";", mappings, none)).toEqual(["g", "s"]);
    expect(keysFor(state(""), ":", mappings, none)).toEqual([":"]);
    // Nothing else types it in Visual mode, where it is not taken.
    expect(keysFor(state("v"), ";", mappings, none)).toEqual([";"]);
  });

  it("finds a way around a key the browser keeps", () => {
    const { mappings } = parseMappings("inoremap <C-d> <C-w>");
    const reserved = new Set(parseKeys("<C-w>"));
    expect(keysFor(state("i"), "<C-w>", mappings, reserved)).toEqual(["<C-d>"]);
    expect(keysFor(state("i"), "<C-w>", [], reserved)).toEqual(["<C-w>"]);
  });
});
