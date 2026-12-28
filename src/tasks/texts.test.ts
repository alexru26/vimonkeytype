import { describe, expect, it } from "vitest";
import { TEXTS } from "@/content/corpus";
import { isLong, type Snippet } from "@/content/snippet";
import { EVERY_SOURCE, SOURCES, type SourceId } from "@/content/sources";
import type { GroupId } from "@/skills/catalog";
import { seededRandom } from "./random";
import { TaskStream, taskDocument } from "./stream";
import { NoTaskError } from "./task";
import { TextPool } from "./texts";

const mine: Snippet = {
  id: "own-1",
  kind: "prose",
  language: "english",
  lines: ["Buy 3 lemons and some mint.", "Call the plumber back."],
};

/** Which source each of `count` texts drawn came from, and how often. */
function drawn(
  groups: readonly GroupId[],
  sources: readonly SourceId[],
  own: readonly Snippet[] = [mine],
  count = 400,
): Map<SourceId, number> {
  const pool = new TextPool(groups, { sources, own }, seededRandom(1));
  const from = new Map<string, SourceId>([["own-1", "own"]]);
  for (const [source, texts] of Object.entries(TEXTS))
    for (const { id } of texts) from.set(id, source as SourceId);
  const found = new Map<SourceId, number>();
  let last: string | null = null;
  for (let n = 0; n < count; n++) {
    const text = pool.next(groups, last);
    if (!text) break;
    if (pool.size > 1) expect(text.id).not.toBe(last);
    last = text.id;
    const source = from.get(text.id);
    if (source) found.set(source, (found.get(source) ?? 0) + 1);
  }
  return found;
}

describe("TextPool", () => {
  it("draws from the chosen sources only, each about as often", () => {
    const all = SOURCES.map((s) => s.id);
    const found = drawn(["word-motions"], all, [mine, { ...mine, id: "b" }]);
    expect([...found.keys()].sort()).toEqual([...all].sort());
    for (const count of found.values()) expect(count).toBeGreaterThan(15);
    expect([...drawn(["word-motions"], ["go", "own"]).keys()].sort()).toEqual([
      "go",
      "own",
    ]);
    expect([...drawn(["word-motions"], ["rust"]).keys()]).toEqual(["rust"]);
  });

  it("draws texts that have what the next groups need", () => {
    const sources = SOURCES.map((s) => s.id);
    expect([...drawn(["tag-objects"], sources).keys()]).toEqual(["html-jsx"]);
    expect(drawn(["quote-objects"], sources).has("own")).toBe(false);
  });

  it("draws long texts for the screen commands, and short ones otherwise", () => {
    for (const long of [true, false]) {
      const groups: GroupId[] = long
        ? ["screen-scrolling", "word-motions"]
        : ["word-motions"];
      const pool = new TextPool(groups, EVERY_SOURCE, seededRandom(2));
      for (let n = 0; n < 40; n++) {
        const text = pool.next(groups, null);
        expect(text && isLong(text)).toBe(long);
      }
    }
  });

  it("varies the curated texts, and leaves a person's own alone", () => {
    const pool = (source: SourceId) =>
      new TextPool([], { sources: [source], own: [mine] }, seededRandom(3));
    const go = pool("go");
    const seen = new Set<string>();
    for (let n = 0; n < 100; n++)
      seen.add(go.next([], null)?.lines.join() ?? "");
    expect(seen.size).toBeGreaterThan(TEXTS.go.length * 2);
    const own = pool("own");
    for (let n = 0; n < 5; n++) expect(own.next([], "own-1")).toBe(mine);
  });
});

describe("tasks on a person's own texts", { timeout: 60_000 }, () => {
  const texts = { sources: ["own"], own: [mine] } as const;

  it("starts the text over after a few tasks", () => {
    const groups: GroupId[] = ["word-motions", "delete-operator"];
    const stream = new TaskStream(groups, seededRandom(1), "neovim", texts);
    const tasks = Array.from({ length: 11 }, () => stream.next());
    expect(tasks.every((t) => t.snippetId === "own-1")).toBe(true);
    for (const n of [0, 5, 10]) expect(tasks[n]?.lines).toEqual(mine.lines);
  });

  it("leaves out skills the texts have nothing for", () => {
    const stream = new TaskStream(
      ["word-motions", "tag-objects", "delete-operator", "screen-scrolling"],
      seededRandom(1),
      "neovim",
      texts,
    );
    for (let n = 0; n < 10; n++)
      expect(stream.next().groups).not.toContain("tag-objects");
    expect(
      () =>
        new TaskStream(
          ["tag-objects", "delete-operator"].slice(0, 1) as GroupId[],
          seededRandom(1),
          "neovim",
          texts,
        ),
    ).toThrow(NoTaskError);
  });

  it("comments as the text's language does", () => {
    const python: Snippet = {
      id: "own-2",
      kind: "code",
      language: "python",
      lines: ["a = 1", "b = 2", "print(a + b)"],
    };
    const stream = new TaskStream(
      ["commenting", "basic-movement"],
      seededRandom(4),
      "neovim",
      { sources: ["own"], own: [python] },
    );
    const targets = Array.from({ length: 10 }, () => stream.next())
      .filter((t) => t.kind === "edit")
      .flatMap((t) => t.target);
    expect(targets.some((line) => line.startsWith("# "))).toBe(true);
  });

  it("gives up soon on a text too small for a document", () => {
    expect(() =>
      taskDocument(["word-motions"], 50, seededRandom(1), "neovim", {
        sources: ["own"],
        own: [{ ...mine, lines: ["a b c"] }],
      }),
    ).toThrow(NoTaskError);
  });
});
