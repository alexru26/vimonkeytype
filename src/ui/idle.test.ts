import { describe, expect, it } from "vitest";
import type { Snippet } from "@/content/snippet";
import { idleNotice, noTextNotice } from "./idle";

describe("idleNotice", () => {
  it("is null when every selected group makes tasks", () => {
    expect(
      idleNotice(["basic-movement", "delete-operator", "word-objects"]),
    ).toBeNull();
  });

  it("does not take yank and put as a change for dot repeat", () => {
    expect(idleNotice(["dot-repeat", "yank-put", "basic-movement"])).toBe(
      "dot repeat needs delete operator, change operator, case operators, indent or surround too",
    );
    expect(idleNotice(["word-objects", "yank-put"])).toBeNull();
  });

  it("asks for movement for dot repeat", () => {
    expect(idleNotice(["dot-repeat", "delete-operator"])).toBe(
      "dot repeat needs a movement skill other than marks and jumplist or screen and scrolling too",
    );
    expect(
      idleNotice(["dot-repeat", "delete-operator", "screen-scrolling"]),
    ).toBe(
      "dot repeat needs a movement skill other than marks and jumplist or screen and scrolling too",
    );
    expect(
      idleNotice(["dot-repeat", "delete-operator", "find-in-line"]),
    ).toBeNull();
  });

  it("names what groups without their partners need", () => {
    expect(idleNotice(["word-objects", "quote-objects"])).toBe(
      "word objects and quote objects need delete operator, change operator, yank and put, case operators, indent, surround or characterwise visual too",
    );
    expect(idleNotice(["word-objects", "dot-repeat"])).toBe(
      "word objects needs delete operator, change operator, yank and put, case operators, indent, surround or characterwise visual too. dot repeat needs delete operator, change operator, case operators, indent or surround too. dot repeat needs a movement skill other than marks and jumplist or screen and scrolling too",
    );
    expect(idleNotice(["insert-editing", "basic-movement"])).toBe(
      "insert-mode editing needs insert and append, open line or change operator too",
    );
  });

  it("asks for something to extend a selection with", () => {
    expect(idleNotice(["visual-char"])).toBe(
      "characterwise visual needs a movement or text objects skill other than marks and jumplist or screen and scrolling too",
    );
    expect(idleNotice(["visual-char", "find-in-line"])).toBeNull();
    expect(idleNotice(["visual-line", "screen-scrolling"])).toBe(
      "linewise visual needs basic movement, word motions, WORD motions, line jumps, sentences and paragraphs, matching pair or search too",
    );
    expect(idleNotice(["visual-block", "find-in-line"])).toBe(
      "blockwise visual needs basic movement, word motions, WORD motions, line jumps, sentences and paragraphs, matching pair or search too",
    );
    expect(idleNotice(["visual-line", "line-jumps"])).toBeNull();
    expect(idleNotice(["visual-extras", "basic-movement"])).toBe(
      "visual extras needs another visual skill too",
    );
  });

  it("asks for another movement skill to make round trips with", () => {
    expect(idleNotice(["marks-jumplist"])).toBe(
      "marks and jumplist needs another movement skill other than find in line or matching pair too",
    );
    for (const near of ["find-in-line", "matching-pair"] as const)
      expect(idleNotice(["marks-jumplist", near])).toBe(
        "marks and jumplist needs another movement skill other than find in line or matching pair too",
      );
    expect(idleNotice(["marks-jumplist", "word-motions"])).toBeNull();
  });

  it("names what registers and macros need", () => {
    expect(idleNotice(["named-registers", "basic-movement"])).toBe(
      "named registers needs yank and put too",
    );
    expect(idleNotice(["named-registers", "yank-put", "find-in-line"])).toBe(
      "named registers needs basic movement, word motions, WORD motions, line jumps, sentences and paragraphs or search too",
    );
    for (const near of ["screen-scrolling", "matching-pair"] as const)
      expect(idleNotice(["named-registers", "yank-put", near])).toBe(
        "named registers needs basic movement, word motions, WORD motions, line jumps, sentences and paragraphs or search too",
      );
    expect(
      idleNotice(["insert-put", "yank-put", "insert-append", "word-objects"]),
    ).toBe(
      "insert-mode put needs basic movement, word motions, WORD motions, line jumps, sentences and paragraphs or search too",
    );
    expect(
      idleNotice([
        "insert-put",
        "yank-put",
        "insert-append",
        "word-objects",
        "matching-pair",
      ]),
    ).toBe(
      "insert-mode put needs basic movement, word motions, WORD motions, line jumps, sentences and paragraphs or search too",
    );
    expect(
      idleNotice(["insert-put", "yank-put", "insert-append", "basic-movement"]),
    ).toBe("insert-mode put needs word objects or word motions too");
    expect(
      idleNotice(["insert-put", "yank-put", "insert-append", "word-motions"]),
    ).toBeNull();
    expect(idleNotice(["macros"])).toBe(
      "macros needs insert and append too. macros needs basic movement too",
    );
  });

  it("asks for an edit for :norm, and nothing for other ex commands", () => {
    expect(idleNotice(["ex-normal", "basic-movement"])).toBe(
      "normal over ranges needs insert and append, single characters, case operators, increment and decrement or commenting too",
    );
    expect(idleNotice(["ex-normal", "insert-append"])).toBeNull();
    expect(idleNotice(["substitute", "ex-lines", "ex-global"])).toBeNull();
  });

  it("leaves out what the flavor does not have", () => {
    expect(idleNotice(["commenting"], "vim")).toBeNull();
    expect(idleNotice(["surround"], "vim")).toBeNull();
    expect(idleNotice(["word-objects"], "vim")).toBe(
      "word objects needs delete operator, change operator, yank and put, case operators, indent or characterwise visual too",
    );
    expect(idleNotice(["neovim-mappings", "basic-movement"], "vim")).toBeNull();
  });
});

describe("idleNotice about texts", () => {
  const plain: Snippet = {
    id: "own-1",
    kind: "prose",
    language: "english",
    lines: ["plain words", "and more"],
  };

  it("names the skills no chosen text suits, and what they need", () => {
    expect(
      idleNotice(["delete-operator", "tag-objects"], "neovim", {
        sources: ["go", "prose"],
        own: [],
      }),
    ).toBe("tag objects needs a text with tags, such as HTML and JSX");
    expect(
      idleNotice(
        [
          "basic-movement",
          "matching-pair",
          "sentences-paragraphs",
          "screen-scrolling",
          "delete-operator",
          "bracket-objects",
          "increment",
        ],
        "neovim",
        { sources: ["own"], own: [plain] },
      ),
    ).toBe(
      "matching pair and bracket objects need a text with brackets. sentences and paragraphs needs a text with paragraphs or sentences. screen and scrolling needs a text with more than 16 lines. increment and decrement needs a text with numbers",
    );
  });

  it("does not name a skill that a short text suits beside a long one", () => {
    const lines = Array.from({ length: 30 }, () => "one plain line");
    const long: Snippet = { ...plain, id: "own-2", lines };
    const quoted: Snippet = { ...plain, lines: ['say "hello" to them'] };
    expect(
      idleNotice(
        ["screen-scrolling", "quote-objects", "delete-operator"],
        "neovim",
        { sources: ["own"], own: [long, quoted] },
      ),
    ).toBeNull();
  });

  it("does not take a skill without a text for a partner", () => {
    expect(
      idleNotice(["visual-char", "tag-objects"], "neovim", {
        sources: ["rust"],
        own: [],
      }),
    ).toMatch(
      /^tag objects needs a text with tags, such as HTML and JSX\. characterwise visual needs .* too$/,
    );
  });

  it("asks for a text when there is none", () => {
    expect(noTextNotice({ sources: [], own: [plain] })).toBe(
      "choose at least one kind of text",
    );
    expect(noTextNotice({ sources: ["own"], own: [] })).toBe(
      "you have no texts of your own yet. add one under texts",
    );
    expect(noTextNotice({ sources: ["own"], own: [plain] })).toBeNull();
    expect(noTextNotice({ sources: ["go"], own: [] })).toBeNull();
    // That says it all: no skill is named as well.
    expect(
      idleNotice(["basic-movement"], "neovim", { sources: [], own: [] }),
    ).toBeNull();
  });
});
