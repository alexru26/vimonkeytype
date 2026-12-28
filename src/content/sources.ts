/**
 * The sources practice texts come from: the curated texts by language, and
 * the texts people add themselves. This says what each source offers without
 * loading its texts, which only the task worker needs.
 */
import {
  FEATURES,
  featureSet,
  isLong,
  type Feature,
  type Snippet,
} from "./snippet";

export type CuratedSourceId =
  "js-ts" | "python" | "go" | "rust" | "c-cpp" | "html-jsx" | "prose";

export type SourceId = CuratedSourceId | "own";

export interface TextSource {
  readonly id: SourceId;
  readonly name: string;
  readonly kind: "code" | "prose" | "own";
}

export const SOURCES: readonly TextSource[] = [
  { id: "js-ts", name: "JavaScript and TypeScript", kind: "code" },
  { id: "python", name: "Python", kind: "code" },
  { id: "go", name: "Go", kind: "code" },
  { id: "rust", name: "Rust", kind: "code" },
  { id: "c-cpp", name: "C and C++", kind: "code" },
  { id: "html-jsx", name: "HTML and JSX", kind: "code" },
  { id: "prose", name: "English prose", kind: "prose" },
  { id: "own", name: "your own texts", kind: "own" },
];

/** The texts to practice on: the sources chosen, and the person's own. */
export interface TextChoice {
  readonly sources: readonly SourceId[];
  /** Used only when `sources` has "own". */
  readonly own: readonly Snippet[];
}

export const EVERY_SOURCE: TextChoice = {
  sources: SOURCES.map((s) => s.id),
  own: [],
};

/**
 * What no text of a source has. Anything else some short text and some long
 * one has, except that sentences are not told: the skills that take them take
 * paragraphs too, which every source has. Checked by a test.
 */
export const LACKS: Readonly<Record<CuratedSourceId, readonly Feature[]>> = {
  "js-ts": ["tags"],
  python: ["tags"],
  go: ["tags"],
  rust: ["tags"],
  "c-cpp": ["tags"],
  "html-jsx": [],
  prose: ["tags"],
};

/** The chosen texts of the person's own; only those that scroll if `long`. */
export function ownTexts(
  { sources, own }: TextChoice,
  long: boolean,
): readonly Snippet[] {
  if (!sources.includes("own")) return [];
  return long ? own.filter(isLong) : own;
}

/**
 * What some chosen text has, or null when there is no text at all. With
 * `long`, only texts that scroll count.
 */
export function offered(
  choice: TextChoice,
  long: boolean,
): ReadonlySet<Feature> | null {
  const curated = choice.sources.filter((s) => s !== "own");
  const own = ownTexts(choice, long).map((s) => featureSet(s.lines));
  if (curated.length === 0 && own.length === 0) return null;
  return new Set(
    FEATURES.filter(
      (f) =>
        curated.some((id) => !LACKS[id].includes(f)) ||
        own.some((o) => o.has(f)),
    ),
  );
}
