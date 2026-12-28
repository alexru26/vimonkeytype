import { describe, expect, it } from "vitest";
import {
  MAX_OWN_CHARACTERS,
  MAX_OWN_COLUMNS,
  MAX_OWN_LINES,
  OWN_LANGUAGES,
  checkText,
  ownSnippet,
  readTexts,
  tidyLines,
} from "./own";
import { commentstring } from "./snippet";

describe("tidyLines", () => {
  it("turns tabs into spaces up to the next stop", () => {
    expect(tidyLines("\tif x {\n\t\ty\nab\tc")).toEqual([
      "    if x {",
      "        y",
      "ab  c",
    ]);
  });

  it("types quotes, dashes and blanks plainly", () => {
    expect(tidyLines("\u201cIt\u2019s\u201d \u2014 so\u2026\u00a0on")).toEqual([
      '"It\'s" - so... on',
    ]);
  });

  it("drops blanks at line ends and blank lines around the text", () => {
    expect(tidyLines("\r\n  \r\n  a  \r\n\r\nb\r\n \r\n")).toEqual([
      "  a",
      "",
      "b",
    ]);
    expect(tidyLines(" \n\t\n")).toEqual([]);
  });
});

describe("checkText", () => {
  const line = (n: number) => "x".repeat(n);

  it("takes a text up to the limits", () => {
    const rows = Array.from({ length: MAX_OWN_LINES }, (_, i) =>
      line(i < 2 ? MAX_OWN_COLUMNS : 18),
    );
    // The last line makes up what is missing.
    const missing = MAX_OWN_CHARACTERS - rows.join("\n").length;
    rows[rows.length - 1] = line(18 + missing);
    expect(checkText(rows.join("\n"))).toEqual({
      lines: rows,
      columns: MAX_OWN_COLUMNS,
      characters: MAX_OWN_CHARACTERS,
      problems: [],
    });
  });

  it("says what is over the limits, and where", () => {
    const rows = Array.from({ length: MAX_OWN_LINES + 2 }, () => "x");
    expect(checkText(rows.join("\n")).problems).toEqual(["take out 2 lines"]);
    const full = Array.from({ length: 50 }, () => line(60)).join("\n");
    expect(checkText(full).characters).toBe(3049);
    expect(checkText(full).problems).toEqual(["take out 1049 characters"]);
    const wide = checkText(["a", line(73), "b", line(80)].join("\n"));
    expect(wide.columns).toBe(80);
    expect(wide.problems).toEqual(["lines 2 and 4 are longer than 72 columns"]);
    expect(
      checkText(Array.from({ length: 5 }, () => line(73)).join("\n")).problems,
    ).toEqual(["lines 1, 2, 3 and 2 more are longer than 72 columns"]);
  });

  it("names characters that are not plain", () => {
    expect(checkText("caf\u00e9\nna\u00efve \u00e9\nok").problems).toEqual([
      "lines 1 and 2 have characters other than plain ASCII (\u00e9 \u00ef)",
    ]);
    expect(checkText("\n\nhi \u{1f600}").problems).toEqual([
      "line 3 has characters other than plain ASCII (\u{1f600})",
    ]);
  });
});

describe("stored texts", () => {
  const good = { id: 1, name: "a", language: "go", lines: ["x := 1"] };

  it("leaves out records it cannot use", () => {
    expect(
      readTexts([
        good,
        null,
        "x",
        { ...good, id: "1" },
        { ...good, language: "cobol" },
        { ...good, lines: [] },
        { ...good, lines: ["x".repeat(73)] },
        { ...good, lines: [1] },
      ]),
    ).toEqual([good]);
  });

  it("are practiced on as prose or as code in their language", () => {
    expect(ownSnippet(good)).toEqual({
      id: "own-1",
      kind: "code",
      language: "go",
      lines: ["x := 1"],
    });
    expect(ownSnippet({ ...good, language: "english" }).kind).toBe("prose");
    for (const [language] of OWN_LANGUAGES)
      expect(commentstring(language)).not.toBe("");
  });
});
