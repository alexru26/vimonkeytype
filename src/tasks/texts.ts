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
import { pick, shuffle, type Random } from "./random";
import { scrolls, suits } from "./suits";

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

/** The chosen texts, to draw from for the groups whose turn comes up. */
export class TextPool {
  private readonly candidates: readonly Candidate[];

  constructor(
    groups: readonly GroupId[],
    choice: TextChoice,
    private readonly random: Random,
  ) {
    const long = scrolls(groups, choice);
    const curated = choice.sources.flatMap((source) =>
      source === "own"
        ? []
        : TEXTS[source]
            .filter((text) => isLong(text) === long)
            .map((text) => ({
              source,
              id: text.id,
              has: curatedFeatures(text),
              draw: () => vary(text, random),
            })),
    );
    const own = ownTexts(choice, long).map((text) => ({
      source: "own" as const,
      id: text.id,
      has: featureSet(text.lines),
      draw: () => text,
    }));
    this.candidates = [...curated, ...own];
  }

  get size(): number {
    return this.candidates.length;
  }

  /** How many of `groups` a text has something for. */
  private score(text: Candidate, groups: readonly GroupId[]): number {
    return groups.filter((g) => suits(g, text.has)).length;
  }

  /**
   * A text, other than the last one if it can be, that suits the most of the
   * groups whose turns come next. Among those each source is as likely as
   * another, so a person's few texts are not lost among the many others.
   */
  next(turns: readonly GroupId[], last: string | null): Snippet | null {
    const others = this.candidates.filter((c) => c.id !== last);
    const from = others.length > 0 ? others : this.candidates;
    if (from.length === 0) return null;
    const top = Math.max(...from.map((c) => this.score(c, turns)));
    const best = from.filter((c) => this.score(c, turns) === top);
    const source = pick(this.random, [...new Set(best.map((c) => c.source))]);
    return pick(
      this.random,
      best.filter((c) => c.source === source),
    ).draw();
  }

  /** Up to `count` texts in random order, those that suit most groups first. */
  ranked(groups: readonly GroupId[], count: number): Snippet[] {
    return shuffle(this.random, this.candidates)
      .sort((a, b) => this.score(b, groups) - this.score(a, groups))
      .slice(0, count)
      .map((c) => c.draw());
  }
}
