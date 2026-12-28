/**
 * The texts tasks are made on: those of the chosen sources, the curated ones
 * in a new variation each time.
 */
import { TEXTS } from "@/content/corpus";
import {
  featureSet,
  isLong,
  type Feature,
  type Snippet,
} from "@/content/snippet";
import { ownTexts, type SourceId, type TextChoice } from "@/content/sources";
import { vary, type CuratedText } from "@/content/vary";
import type { GroupId } from "@/skills/catalog";
import { pick, type Random } from "./random";
import { suits } from "./suits";

interface Candidate {
  readonly source: SourceId;
  readonly has: ReadonlySet<Feature>;
  readonly id: string;
  /** The text as it comes this time. */
  readonly draw: () => Snippet;
}

/** What the curated texts have, worked out once each. */
const known = new WeakMap<CuratedText, ReadonlySet<Feature>>();

function curatedFeatures(text: CuratedText): ReadonlySet<Feature> {
  const found = known.get(text) ?? featureSet(text.lines);
  known.set(text, found);
  return found;
}

/** The items that pass `test`, or all of them when none does. */
function preferring<T>(
  items: readonly T[],
  test: (item: T) => boolean,
): readonly T[] {
  const passing = items.filter(test);
  return passing.length > 0 ? passing : items;
}

/**
 * The chosen texts, to draw from for the groups whose turn comes up. The long
 * curated ones are among them only when the screen commands are practiced.
 */
export class TextPool {
  private readonly candidates: readonly Candidate[];

  constructor(
    groups: readonly GroupId[],
    choice: TextChoice,
    private readonly random: Random,
  ) {
    const scrolling = groups.includes("screen-scrolling");
    const curated = choice.sources.flatMap((source) =>
      source === "own"
        ? []
        : TEXTS[source]
            .filter((text) => scrolling || !isLong(text))
            .map((text) => ({
              source,
              id: text.id,
              has: curatedFeatures(text),
              draw: () => vary(text, random),
            })),
    );
    const own = ownTexts(choice).map((text) => ({
      source: "own" as const,
      id: text.id,
      has: featureSet(text.lines),
      draw: () => text,
    }));
    this.candidates = [...curated, ...own];
  }

  /**
   * One of `texts` that suits the most of `groups`. Among those each source is
   * as likely as another, so a person's few texts are not lost among the many
   * others.
   */
  private best(
    texts: readonly Candidate[],
    groups: readonly GroupId[],
  ): Candidate | null {
    if (texts.length === 0) return null;
    const score = (text: Candidate): number =>
      groups.filter((g) => suits(g, text.has)).length;
    const top = Math.max(...texts.map(score));
    const best = texts.filter((c) => score(c) === top);
    const source = pick(this.random, [...new Set(best.map((c) => c.source))]);
    return pick(
      this.random,
      best.filter((c) => c.source === source),
    );
  }

  /**
   * A text that suits the first of `turns`, the groups whose turns come next,
   * other than the last text if it can be, and then as many more of them as
   * it can.
   */
  next(turns: readonly GroupId[], last: string | null): Snippet | null {
    const able = preferring(this.candidates, (c) =>
      turns.slice(0, 1).every((g) => suits(g, c.has)),
    );
    const fresh = preferring(able, (c) => c.id !== last);
    return this.best(fresh, turns)?.draw() ?? null;
  }

  /** Up to `count` texts, those that suit most of the groups first. */
  ranked(groups: readonly GroupId[], count: number): Snippet[] {
    const left = [...this.candidates];
    const texts: Snippet[] = [];
    while (texts.length < count) {
      const text = this.best(left, groups);
      if (!text) break;
      left.splice(left.indexOf(text), 1);
      texts.push(text.draw());
    }
    return texts;
  }
}
