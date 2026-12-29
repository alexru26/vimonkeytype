import { describe, expect, it } from "vitest";
import { CORPUS } from "@/content/corpus";
import { diffText, sameLines } from "@/solver/diff";
import { pick, seededRandom } from "@/tasks/random";
import { typesOverLines } from "@/tasks/task";
import { editTask } from "@/tasks/testing";
import type { Position } from "@/vim";
import { readable, textDiff, type LineDiff, type TextDiff } from "./diffView";

const lineDiffs = (a: string[], b: string[]) => textDiff(a, b).lines;

/** The diff drawn as text: `-` and `+` rows, `[-x-]` and `{+x+}` in a line. */
function drawn(lines: string[], { lines: diffs, added }: TextDiff): string[] {
  const text = (line: string, diff: LineDiff | undefined) => {
    if (!diff) return `  ${line}`;
    if (diff.removed) return `- ${line}`;
    let out = "  ";
    for (let col = 0; col <= line.length; col++) {
      if (diff.inserts.has(col)) out += `{+${diff.inserts.get(col)}+}`;
      if (col < line.length)
        out += diff.deleted.has(col) ? `[-${line[col]}-]` : line[col];
    }
    return `${out}${diff.joinsNext ? "↵" : ""}`.replaceAll("-][-", "");
  };
  const news = (at: number) => (added.get(at) ?? []).map((t) => `+ ${t}`);
  return [
    ...lines.flatMap((line, i) => [...news(i), text(line, diffs.get(i))]),
    ...news(lines.length),
  ];
}

const draw = (a: string[], b: string[], region?: number[]) =>
  drawn(a, textDiff(a, b, { region: new Set(region) }));

describe("textDiff", () => {
  it("marks deleted cells and places inserted text by column", () => {
    const diffs = lineDiffs(["  wait: number,"], ["  foo: number,"]);
    expect(diffs.get(0)).toEqual({
      removed: false,
      deleted: new Set([2, 3, 4, 5]),
      inserts: new Map([[6, "foo"]]),
      joinsNext: false,
    });
  });

  it("shows text added at the end of a line", () => {
    const diffs = lineDiffs(["let x = 1", "y"], ["let x = 1;", "y"]);
    expect(diffs.get(0)?.inserts).toEqual(new Map([[9, ";"]]));
    expect(diffs.has(1)).toBe(false);
  });

  it("shows new lines on rows of their own", () => {
    expect(draw(["one", "two"], ["one", "new", "two"])).toEqual([
      "  one",
      "+ new",
      "  two",
    ]);
    expect(draw(["one"], ["zero", "one", "", "two"])).toEqual([
      "+ zero",
      "  one",
      "+ ",
      "+ two",
    ]);
  });

  it("tells a line that goes from a line that loses its text", () => {
    expect(draw(["one", "two", "x"], ["one", "x"])).toEqual([
      "  one",
      "- two",
      "  x",
    ]);
    expect(draw(["one", "two", "x"], ["one", "", "x"])).toEqual([
      "  one",
      "  [-two-]",
      "  x",
    ]);
  });

  it("shows lines that move whole, the ones to select if it can", () => {
    const lines = ["    @wraps(fn)", "    def wrapper(*args):"];
    const rest = [
      "        for attempt in range(1, times):",
      "            try:",
    ];
    expect(draw([...lines, ...rest], [...rest, ...lines])).toEqual([
      ...lines.map((l) => `- ${l}`),
      ...rest.map((l) => `  ${l}`),
      ...lines.map((l) => `+ ${l}`),
    ]);
    expect(draw(["a", "b"], ["b", "a"])).toEqual(["- a", "  b", "+ a"]);
    expect(draw(["a", "b"], ["b", "a"], [1])).toEqual(["+ b", "  a", "- b"]);
    expect(draw(["}", "}", "}"], ["}", "}"], [1])).toEqual([
      "  }",
      "- }",
      "  }",
    ]);
  });

  it("shows the lines to select as going, however few they move past", () => {
    const lines = ["aaa one", "bbb two", "ccc three", "end"];
    const moved = ["ccc three", "aaa one", "bbb two", "end"];
    expect(draw(lines, moved, [0, 1])).toEqual([
      "- aaa one",
      "- bbb two",
      "  ccc three",
      "+ aaa one",
      "+ bbb two",
      "  end",
    ]);
    expect(draw(moved, lines, [1, 2])).toEqual([
      "+ aaa one",
      "+ bbb two",
      "  ccc three",
      "- aaa one",
      "- bbb two",
      "  end",
    ]);
    // Alike as they are, lines that swap still show whole.
    expect(draw(["f(1);", "f(2);"], ["f(2);", "f(1);"], [0])).toEqual([
      "- f(1);",
      "  f(2);",
      "+ f(1);",
    ]);
  });

  it("shows no line to select as going when it stays", () => {
    const lines = ["aaa one", "bbb two", "ccc three"];
    expect(draw(lines, [...lines, "aaa one", "bbb two"], [0, 1])).toEqual([
      "  aaa one",
      "  bbb two",
      "  ccc three",
      "+ aaa one",
      "+ bbb two",
    ]);
    expect(draw(lines, ["aaa 1", "bbb 2", "ccc three"], [0, 1])).toEqual([
      "  aaa [-one-]{+1+}",
      "  bbb [-two-]{+2+}",
      "  ccc three",
    ]);
    const row = "<li key={item.id}>";
    expect(draw([row, row, "x"], ["---->", "---->", "x"], [0, 1])).toEqual([
      "  [-<li key={item.id}-]{+----+}>",
      "  [-<li key={item.id}-]{+----+}>",
      "  x",
    ]);
  });

  it("shows every line to select as going, also ones equal to others", () => {
    const lines = [
      "const TAX_RATE = 0.2;",
      "",
      "function subtotal(items) {",
      "  return items.length;",
      "}",
      "",
      "function total(items) {",
      "}",
    ];
    const plain = (from: number, to: number) =>
      lines.slice(from, to).map((line) => `  ${line}`);
    const rows = (sign: string, from: number, to: number) =>
      lines.slice(from, to).map((line) => `${sign} ${line}`);
    const move = (from: number, to: number, at: number) => {
      const rest = lines.toSpliced(from, to - from);
      return draw(
        lines,
        rest.toSpliced(at, 0, ...lines.slice(from, to)),
        [...lines.keys()].slice(from, to),
      );
    };
    expect(move(0, 5, 1)).toEqual([
      ...rows("-", 0, 5),
      ...plain(5, 6),
      ...rows("+", 0, 5),
      ...plain(6, 8),
    ]);
    expect(move(2, 7, 1)).toEqual([
      ...plain(0, 1),
      ...rows("+", 2, 7),
      ...plain(1, 2),
      ...rows("-", 2, 7),
      ...plain(7, 8),
    ]);
  });

  it("marks exactly the lines to select, whatever moves where", () => {
    const wrong: unknown[] = [];
    for (const { lines } of CORPUS) {
      for (let from = 0; from < lines.length; from++) {
        for (let to = from + 2; to <= Math.min(from + 6, lines.length); to++) {
          const block = lines.slice(from, to);
          const rest = lines.toSpliced(from, to - from);
          for (let at = Math.max(0, from - 6); at <= from + 6; at++) {
            const target = rest.toSpliced(at, 0, ...block);
            if (at > rest.length || sameLines(lines, target)) continue;
            const region = [...lines.keys()].slice(from, to);
            const diff = textDiff(lines, target, {
              region: new Set(region),
            });
            const marked = [...diff.lines.keys()];
            const added = [...diff.added.values()];
            // An `expect` for each of so many cases would take most of the time.
            const exact =
              marked.length === region.length &&
              marked.every((line, i) => line === region[i]) &&
              [...diff.lines.values()].every((d) => d.removed) &&
              added.length === 1 &&
              added[0]?.length === block.length;
            if (!exact) wrong.push({ lines, from, to, at });
          }
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it("shows an indent in each line, though it makes some lines equal", () => {
    const lines = ["      x();", "    }", "  }", "y"];
    const indented = ["        x();", "      }", "    }", "y"];
    expect(draw(lines, indented, [0, 1, 2])).toEqual([
      "        {+  +}x();",
      "      {+  +}}",
      "    {+  +}}",
      "  y",
    ]);
    expect(draw(indented, lines, [0, 1, 2])).toEqual([
      "        [-  -]x();",
      "      [-  -]}",
      "    [-  -]}",
      "  y",
    ]);
  });

  it("strikes only the text that goes from each of several lines", () => {
    expect(
      draw(
        ["const alpha = 1;", "const gamma = 2;", "const delta = 3;"],
        ["1;", "2;", "3;"],
      ),
    ).toEqual([
      "  [-const alpha = -]1;",
      "  [-const gamma = -]2;",
      "  [-const delta = -]3;",
    ]);
    expect(draw(["return foo;", "return bar;"], ["foo;", "bar;"])).toEqual([
      "  [-return -]foo;",
      "  [-return -]bar;",
    ]);
  });

  it("shows old and new text in each of several lines that change", () => {
    expect(
      draw(["abc def ghi", "jkl mno"], ["ABC DEF GHI", "JKL MNO"]),
    ).toEqual(["  [-abc def ghi-]{+ABC DEF GHI+}", "  [-jkl mno-]{+JKL MNO+}"]);
    expect(
      draw(
        ["const alpha = 1;", "const gamma = 2;"],
        ["--------------1;", "--------------2;"],
      ),
    ).toEqual([
      "  [-const alpha = -]{+--------------+}1;",
      "  [-const gamma = -]{+--------------+}2;",
    ]);
  });

  it("shows lines replaced by as many unrelated ones whole", () => {
    expect(
      draw(["return a + b;", "}", "x"], ["with open", "for k, v", "x"]),
    ).toEqual(["- return a + b;", "- }", "+ with open", "+ for k, v", "  x"]);
  });

  it("shows joined lines, and text that goes across lines, by character", () => {
    expect(draw(["one", "  two", "x"], ["one two", "x"])).toEqual([
      "  one↵",
      "  [- -] two",
      "  x",
    ]);
    expect(draw(["<li>", "  <b></b>", "</li>"], ["<li></li>"])).toEqual([
      "  <li>↵",
      "-   <b></b>",
      "  </li>",
    ]);
  });

  it("shows lines replaced by a new one as such", () => {
    const lines = ["    return fn(*args)", "except OSError:", "x"];
    expect(draw(lines, ["    f", "x"])).toEqual([
      "-     return fn(*args)",
      "- except OSError:",
      "+     f",
      "  x",
    ]);
    expect(draw(["", "x"], ["one", "two", "x"])).toEqual([
      "  {+one+}",
      "+ two",
      "  x",
    ]);
  });

  it("shows lines whole where text is typed over several of them", () => {
    const over = (lines: string[], typed: string) => {
      const [from, to] = [
        ["x", "", ...lines, "", "y"],
        ["x", "", typed, "", "y"],
      ];
      expect(drawn(from, textDiff(from, to, { typedOver: true }))).toEqual([
        "  x",
        "  ",
        ...lines.map((line) => `- ${line}`),
        `+ ${typed}`,
        "  ",
        "  y",
      ]);
    };
    over(
      ["    pub fn push(&mut self) {", "        self.items.push(item);"],
      "    po",
    );
    over(["    return foo;", "}"], "    res");
    over(["possession of a good fortune", "", "However little known"], "po");
    // What stays of the lines is typed around, and shows whole all the same.
    over(["    timer = undefined;", "  }, wait);"], "    timer");
    over(["const total = items", "  .map(price);"], "const total = foo");
    over(["fn main() {", "    one();", "    two();", "}"], "fn main() {foo}");
    over(["foo(abc);", "bar();"], "foo(xyz);");
  });

  it("shows other changes inside their lines when text is typed over some", () => {
    const [from, to] = [
      ["a b", "x", "c d", "e"],
      ["a z", "x", "c"],
    ];
    expect(drawn(from, textDiff(from, to, { typedOver: true }))).toEqual([
      "  a [-b-]{+z+}",
      "  x",
      "- c d",
      "- e",
      "+ c",
    ]);
  });

  it("shows what a hint does the way it does it", () => {
    const hinted = (lines: string[], start: Position, keys: string) => {
      const task = editTask(lines, start, keys);
      const typedOver = typesOverLines(task, "neovim");
      return drawn(lines, textDiff(lines, task.target, { typedOver }));
    };
    const at = (line: number, col = 0) => ({ line, col });
    const timer = ["  timer = undefined;", "}, wait);", "x"];
    expect(hinted(timer, at(0, 2), "2Stimer<Esc>")).toEqual([
      "-   timer = undefined;",
      "- }, wait);",
      "+   timer",
      "  x",
    ]);
    // The same text, by a delete.
    expect(hinted(timer, at(0, 7), "vjf;d")).toEqual([
      "    timer[- = undefined;-]↵",
      "  [-}, wait);-]",
      "  x",
    ]);
    expect(hinted(["// one", "// two", "// three"], at(0), "3J")).toEqual([
      "  // one↵",
      "  [-//-] two↵",
      "  [-//-] three",
    ]);
    const doc = ["/**", " * Calls fn once.", " */", "x"];
    expect(
      hinted(doc, at(0), "V2jJ").filter((row) => /^[-+] /.test(row)),
    ).toEqual([]);
    expect(hinted(["foo(abc);", "bar();"], at(0, 4), "cwxyz<Esc>jdd")).toEqual([
      "  foo([-abc-]{+xyz+});",
      "- bar();",
    ]);
  });

  it("goes by character where nothing is typed over several lines", () => {
    expect(draw(["a(b, c);", "d(e);"], ["a(b, e);"])).toEqual([
      "  a(b, [-c);-]↵",
      "  [-d(-]e);",
    ]);
    expect(
      draw(["    pop()", "  }", "}", "x"], ["    pop() } }", "x"]),
    ).toEqual(["      pop()↵", "  [- -] }↵", "  {+ +}}", "  x"]);
    // An edit inside a line, next to a line that goes on its own.
    expect(draw(["foo(abc);", "bar();"], ["foo(xyz);"])).toEqual([
      "  foo([-abc-]{+xyz+});",
      "- bar();",
    ]);
    expect(draw(["bar();", "foo(abc);"], ["foo(xyz);"])).toEqual([
      "- bar();",
      "  foo([-abc-]{+xyz+});",
    ]);
  });

  it("splits a line that text of several lines goes into", () => {
    expect(draw(["let a = b;"], ["let a = one", "two", "three b;"])).toEqual([
      "  let a = [-b;-]{+one+}",
      "+ two",
      "+ three b;",
    ]);
  });

  it("shows the same change on short lines in each of them", () => {
    const lines = ["#include <a>", "}", "  x();"];
    expect(
      draw(
        lines,
        lines.map((l) => `va${l}!`),
      ),
    ).toEqual([
      "  {+va+}#include <a>{+!+}",
      "  {+va+}}{+!+}",
      "  {+va+}  x();{+!+}",
    ]);
  });

  it("keeps no letters of lines that something else replaces", () => {
    const lines = ["then, I account it high time to", "sea as I can.", "", "x"];
    expect(draw(lines, ["with", "", "x"])).toEqual([
      "- then, I account it high time to",
      "- sea as I can.",
      "+ with",
      "  ",
      "  x",
    ]);
    expect(draw(["struct A {", "    items: Vec<T>,", "}"], ["item"])).toEqual([
      "- struct A {",
      "-     items: Vec<T>,",
      "- }",
      "+ item",
    ]);
  });

  it("shows a copy put on a blank line there, and joined lines unmoved", () => {
    expect(
      draw(["", "one", "two", "x"], ["one", "two", "th", "one", "two", "x"]),
    ).toEqual(["  {+one+}", "+ two", "+ th", "  one", "  two", "  x"]);
    expect(draw(["a();", "}", "", "b();"], ["a();}b();"])).toEqual([
      "  a();↵",
      "  }↵",
      "- ",
      "  b();",
    ]);
  });

  it("always adds up to the target", () => {
    const random = seededRandom(4);
    const pieces = ["", "  a b", "  a c", "}", "a b c d", "    foo(bar);"];
    const text = () =>
      Array.from({ length: 1 + Math.floor(random() * 6) }, () =>
        pick(random, pieces),
      );
    for (let round = 0; round < 3000; round++) {
      const [a, b] = [text(), text()];
      const region = new Set(a.keys().filter(() => random() < 0.3));
      const typedOver = round % 2 === 0;
      const { lines, added } = textDiff(a, b, { region, typedOver });
      let made = "";
      a.forEach((line, i) => {
        for (const row of added.get(i) ?? []) made += `${row}\n`;
        const diff = lines.get(i);
        if (diff?.removed) return;
        for (let col = 0; col <= line.length; col++) {
          made += diff?.inserts.get(col) ?? "";
          if (col < line.length && !diff?.deleted.has(col)) made += line[col];
        }
        if (!diff?.joinsNext) made += "\n";
      });
      for (const row of added.get(a.length) ?? []) made += `${row}\n`;
      expect(made).toBe(`${b.join("\n")}\n`);
    }
  });

  it("is empty when the text matches", () => {
    expect(lineDiffs(["same"], ["same"]).size).toBe(0);
  });

  it("shows a replaced line as one change, not letters kept here and there", () => {
    const diffs = lineDiffs(["There is nothing here"], ["in"]);
    expect(diffs.get(0)?.deleted.size).toBe("There is nothing here".length);
    expect(diffs.get(0)?.inserts).toEqual(new Map([[21, "in"]]));
  });
});

describe("readable", () => {
  it("folds short shared runs between changes, but keeps long ones", () => {
    expect(
      readable([
        { kind: "delete", text: "ab" },
        { kind: "same", text: "c" },
        { kind: "delete", text: "de" },
        { kind: "insert", text: "x" },
        { kind: "same", text: " long shared run" },
        { kind: "insert", text: "y" },
      ]),
    ).toEqual([
      { kind: "delete", text: "abcde" },
      { kind: "insert", text: "cx" },
      { kind: "same", text: " long shared run" },
      { kind: "insert", text: "y" },
    ]);
  });

  it("shows text put in front of an indent in one piece", () => {
    const lines = ["    if (a) {", "      b();", "        c();", "    }"];
    const target = lines.map((line) => `    # ${line.slice(4)}`);
    const diffs = lineDiffs(lines, target);
    expect(
      lines.map((_, line) => [...(diffs.get(line)?.inserts ?? [])]),
    ).toEqual(lines.map(() => [[4, "# "]]));
    // Taking it out again strikes the same text.
    const back = lineDiffs(target, lines);
    for (const line of lines.keys()) {
      expect([...(back.get(line)?.deleted ?? [])]).toEqual([4, 5]);
    }
  });

  it("keeps both texts whatever it moves", () => {
    const pairs: [string, string][] = [
      ["a b b c", "a b b b c"],
      ["  x\n  y", "    x\n    y"],
      ["one  two", "one # # two"],
      ["# a # b", "a b"],
      [" a  a ", "a a"],
    ];
    for (const [a, b] of pairs) {
      const parts = readable(diffText(a, b));
      const join = (skip: string) =>
        parts
          .filter((p) => p.kind !== skip)
          .map((p) => p.text)
          .join("");
      expect(join("insert")).toBe(a);
      expect(join("delete")).toBe(b);
    }
  });
});
