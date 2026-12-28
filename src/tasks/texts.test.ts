import { describe, expect, it } from "vitest";
import { TEXTS } from "@/content/corpus";
import { isLong, type Snippet } from "@/content/snippet";
import { EVERY_SOURCE, SOURCES, type SourceId } from "@/content/sources";
import type { GroupId } from "@/skills/catalog";
import { seededRandom } from "./random";
import { addTasks, newSession, pressKey, staleHint } from "./session";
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
    expect(text.id).not.toBe(last);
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

  it("draws a long text when a turn of the screen commands is near", () => {
    const groups: GroupId[] = ["screen-scrolling", "word-motions"];
    const pool = new TextPool(groups, EVERY_SOURCE, seededRandom(2));
    const lengths = (turns: GroupId[]) => {
      const drawn = Array.from({ length: 200 }, () => pool.next(turns, null));
      return new Set(drawn.map((text) => text && isLong(text)));
    };
    expect(lengths(["screen-scrolling", "word-motions"])).toEqual(
      new Set([true]),
    );
    expect(lengths(["word-motions", "screen-scrolling"])).toEqual(
      new Set([true]),
    );
    expect(lengths(["word-motions"])).toEqual(new Set([true, false]));
  });

  it("leaves the long curated texts out without the screen commands", () => {
    const pool = new TextPool(["word-motions"], EVERY_SOURCE, seededRandom(2));
    for (let n = 0; n < 200; n++) {
      const text = pool.next(["word-motions"], null);
      expect(text && isLong(text)).toBe(false);
    }
  });

  it("suits the turn first, even with the text it was on last", () => {
    const quoted = { ...mine, id: "quoted", lines: ['say "hello" to them'] };
    const other = { ...mine, id: "other", lines: ["f(1) and g(2)", "", "a"] };
    const pool = new TextPool(
      [],
      { sources: ["own"], own: [quoted, other] },
      seededRandom(5),
    );
    const turns: GroupId[] = ["quote-objects", "matching-pair", "increment"];
    for (const last of [null, "quoted", "other"])
      expect(pool.next(turns, last)?.id).toBe("quoted");
  });

  it("ranks texts for a document as evenly by source", () => {
    const choice = { ...EVERY_SOURCE, own: [mine] };
    const pool = new TextPool(["word-motions"], choice, seededRandom(6));
    let first = 0;
    for (let n = 0; n < 800; n++) {
      const ranked = pool.ranked(["word-motions"], 3).map((t) => t.id);
      expect(new Set(ranked).size).toBe(3);
      if (ranked[0] === mine.id) first++;
    }
    // One source of eight, so about 100 times.
    expect(first).toBeGreaterThan(60);
    expect(first).toBeLessThan(140);
  });

  it("ranks the texts that suit most groups first", () => {
    const plain = { ...mine, id: "plain", lines: ["some words"] };
    const pool = new TextPool(
      [],
      { sources: ["own"], own: [plain, mine] },
      seededRandom(7),
    );
    for (let n = 0; n < 20; n++) {
      const ranked = pool.ranked(["increment", "word-motions"], 5);
      expect(ranked.map((t) => t.id)).toEqual([mine.id, "plain"]);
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

  it("finds a start for a skill that needs one, on the only text", () => {
    const code: Snippet = {
      id: "own-3",
      kind: "code",
      language: "python",
      lines: [
        "def total(items, tax):",
        "    result = 0",
        "    for item in items:",
        "        result += item.price",
        "    if result > limit:",
        "        result = limit",
        "    log.write(result)",
        "    return result * tax",
      ],
    };
    const choice = { sources: ["own"], own: [code] } as const;
    for (let seed = 0; seed < 20; seed++) {
      for (const g of ["matching-pair", "increment"] as const) {
        const random = seededRandom(seed);
        const stream = new TaskStream([g], random, "neovim", choice);
        for (let n = 0; n < 15; n++) expect(stream.next().groups).toEqual([g]);
      }
      const tasks = taskDocument(
        ["increment"],
        10,
        seededRandom(seed),
        "neovim",
        choice,
      );
      expect(tasks).toHaveLength(10);
    }
  });

  it("gives each skill its turns on the texts that suit it", () => {
    const long: Snippet = {
      ...mine,
      id: "long",
      lines: Array.from({ length: 30 }, () => "one plain line of words"),
    };
    const short: Snippet = {
      ...mine,
      id: "short",
      lines: ['say "hello there" to (all of) them', 'or "nothing at all" 12'],
    };
    const groups: GroupId[] = [
      "screen-scrolling",
      "quote-objects",
      "bracket-objects",
      "increment",
      "delete-operator",
    ];
    const tasks = Array.from({ length: 10 }, (_, seed) => {
      const stream = new TaskStream(groups, seededRandom(seed), "neovim", {
        sources: ["own"],
        own: [long, short],
      });
      return Array.from({ length: 20 }, () => stream.next());
    }).flat();
    // Each has 40 turns, though a turn may end in a task without its skill.
    for (const g of groups) {
      const used = tasks.filter((t) => t.groups.includes(g));
      const fitting = g === "screen-scrolling" ? used.filter(isLong) : used;
      expect(fitting.length, g).toBeGreaterThan(10);
    }
  });

  it("can be solved by the hints, one after another", () => {
    const long: Snippet = {
      ...mine,
      id: "long",
      lines: Array.from({ length: 30 }, (_, n) => `line ${n} of (some) words`),
    };
    const short: Snippet = { ...mine, id: "short", lines: ["a (b) c", "(d)"] };
    const selections: [GroupId[], Snippet[]][] = [
      [["matching-pair"], [short]],
      [
        ["screen-scrolling", "matching-pair", "delete-operator"],
        [long, short],
      ],
    ];
    for (const [groups, own] of selections) {
      const choice = { sources: ["own"], own } as const;
      const stream = new TaskStream(groups, seededRandom(3), "neovim", choice);
      const tasks = Array.from({ length: 25 }, () => stream.next());
      let session = addTasks(
        newSession({ mode: "unlimited" }, groups, true),
        tasks,
      );
      for (const [n, task] of tasks.entries()) {
        expect(session.index).toBe(n);
        expect(staleHint(session)).toBeNull();
        for (const key of task.hint.flatMap((s) => s.keys))
          session = pressKey(session, key, n);
      }
      expect(session.records).toHaveLength(tasks.length);
      expect(session.mistakes).toBe(0);
    }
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
