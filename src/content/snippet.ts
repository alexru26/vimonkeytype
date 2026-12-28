/** What a practice text is, whoever wrote it, and what it offers. */

/** The widest line a text may have, which the editor shows without wrapping. */
export const MAX_COLUMNS = 72;
/** The most lines the editor shows at once. A longer text scrolls. */
export const MAX_LINES = 16;

export type SnippetKind = "code" | "prose";

export interface Snippet {
  readonly id: string;
  readonly kind: SnippetKind;
  /** The code language, or "english" for prose. */
  readonly language: string;
  readonly lines: readonly string[];
}

/** Whether a text is taller than the window, so that it scrolls. */
export function isLong({ lines }: Pick<Snippet, "lines">): boolean {
  return lines.length > MAX_LINES;
}

/**
 * The 'commentstring' Neovim's filetype plugins set for each language, which
 * `gc` comments with. Prose gets a shell-style one, so it can be commented
 * too.
 */
const COMMENTSTRINGS: Readonly<Record<string, string>> = {
  c: "/* %s */",
  cpp: "// %s",
  go: "// %s",
  html: "<!-- %s -->",
  javascript: "// %s",
  jsx: "// %s",
  python: "# %s",
  rust: "// %s",
  typescript: "// %s",
  english: "# %s",
};

export function commentstring(language: string): string {
  return COMMENTSTRINGS[language] ?? "";
}

/** What a text offers, for picking one that suits the selected skills. */
export interface TextFeatures {
  /** A bracket and the one that closes it, for `%`. */
  readonly brackets: boolean;
  /** Blank-line separated paragraphs for `{` and `}`. */
  readonly paragraphs: boolean;
  /** Several sentences for `(` and `)`. */
  readonly sentences: boolean;
  /** Quoted strings for the quote objects. */
  readonly quotes: boolean;
  /** Markup tags for `it` and `at`. */
  readonly tags: boolean;
  /** Numbers for `<C-a>` and `<C-x>`. */
  readonly numbers: boolean;
  /** More lines than the window shows, for the screen commands. */
  readonly long: boolean;
}

export type Feature = keyof TextFeatures;

export const FEATURES: readonly Feature[] = [
  "brackets",
  "paragraphs",
  "sentences",
  "quotes",
  "tags",
  "numbers",
  "long",
];

export function features(lines: readonly string[]): TextFeatures {
  const joined = lines.join("\n");
  const blocks = joined.split(/\n\s*\n/).filter((b) => b.trim() !== "");
  return {
    brackets: /\([^]*?\)|\[[^]*?\]|\{[^]*?\}/.test(joined),
    paragraphs: blocks.length >= 2,
    sentences: (joined.match(/[.!?]["')\]]*(\s|$)/g) ?? []).length >= 3,
    quotes: lines.some((line) => /(["'`]).*?\1/.test(line)),
    tags: /<([A-Za-z][\w-]*)[^<>]*>[^]*?<\/\1>/.test(joined),
    numbers: /\d/.test(joined),
    long: isLong({ lines }),
  };
}

/** The features a text has, as a set. */
export function featureSet(lines: readonly string[]): ReadonlySet<Feature> {
  const found = features(lines);
  return new Set(FEATURES.filter((f) => found[f]));
}
