/**
 * The texts people add themselves: what they may be, and how a pasted text
 * is tidied. A text that is too long or too wide is refused, never cut.
 */
import { MAX_COLUMNS, type Snippet } from "./snippet";

/** A text as a person saved it. */
export interface OwnText {
  readonly name: string;
  /** The language it is commented in, or "english" for prose. */
  readonly language: string;
  readonly lines: readonly string[];
}

export interface StoredText extends OwnText {
  readonly id: number;
}

export const MAX_OWN_TEXTS = 50;
export const MAX_NAME = 40;
export const MAX_OWN_LINES = 100;
export const MAX_OWN_COLUMNS = MAX_COLUMNS;
/**
 * About as much as the longest curated texts. The more text there is, the
 * longer a task takes to solve, and at half as much again the wait shows.
 */
export const MAX_OWN_CHARACTERS = 2_000;

/** The languages a text may be in, by the names people know them by. */
export const OWN_LANGUAGES: readonly (readonly [id: string, name: string])[] = [
  ["english", "plain text"],
  ["c", "C"],
  ["cpp", "C++"],
  ["go", "Go"],
  ["html", "HTML"],
  ["javascript", "JavaScript"],
  ["jsx", "JSX"],
  ["python", "Python"],
  ["rust", "Rust"],
  ["typescript", "TypeScript"],
];

const TAB = 4;

/** What typographic characters are typed as. */
const PLAIN: readonly (readonly [RegExp, string])[] = [
  [/[\u2018\u2019\u201a\u2032]/g, "'"],
  [/[\u201c\u201d\u201e\u2033]/g, '"'],
  [/[\u2010-\u2015\u2212]/g, "-"],
  [/\u2026/g, "..."],
  [/[\u00a0\u2000-\u200a\u202f\u3000]/g, " "],
  [/[\u00ad\u200b-\u200d\u2060\ufeff]/g, ""],
];

function withoutTabs(line: string): string {
  let out = "";
  for (const char of line)
    out += char === "\t" ? " ".repeat(TAB - (out.length % TAB)) : char;
  return out;
}

/** The tidied lines, and how many blank ones were dropped on top. */
function tidy(source: string): { lines: string[]; dropped: number } {
  let text = source;
  for (const [pattern, plain] of PLAIN) text = text.replace(pattern, plain);
  const lines = text
    .split(/\r\n|[\n\r\u2028\u2029]/)
    .map((line) => withoutTabs(line).trimEnd());
  while (lines.at(-1) === "") lines.pop();
  const first = lines.findIndex((line) => line !== "");
  const dropped = Math.max(0, first);
  return { lines: lines.slice(dropped), dropped };
}

/**
 * The lines of a pasted text: tabs as spaces, plain quotes and dashes, no
 * blanks at the ends of lines and no blank lines around it.
 */
export function tidyLines(source: string): string[] {
  return tidy(source).lines;
}

/** How large a text is, for the counters, and what keeps it from use. */
export interface TextCheck {
  readonly lines: readonly string[];
  /** The length of the widest line. */
  readonly columns: number;
  /** Its length, counting the ends of lines. */
  readonly characters: number;
  /** What to fix, in the order to show it. Empty for a text to save. */
  readonly problems: readonly string[];
}

/** "line 3", or "lines 3, 5 and 2 more". */
function lineList(numbers: readonly number[]): string {
  if (numbers.length === 1) return `line ${numbers[0]}`;
  const shown = numbers.slice(0, 3);
  const more = numbers.length - shown.length;
  return more > 0
    ? `lines ${shown.join(", ")} and ${more} more`
    : `lines ${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
}

/** Checks a text as typed or pasted, naming lines as they are there. */
export function checkText(source: string): TextCheck {
  const { lines, dropped } = tidy(source);
  const columns = Math.max(0, ...lines.map((line) => line.length));
  const characters = lines.join("\n").length;
  const problems: string[] = [];
  const numbers = (bad: (line: string) => boolean): number[] =>
    lines.flatMap((line, i) => (bad(line) ? [dropped + i + 1] : []));
  const over = (count: number, unit: string): void => {
    if (count > 0)
      problems.push(`take out ${count} ${unit}${count > 1 ? "s" : ""}`);
  };
  over(lines.length - MAX_OWN_LINES, "line");
  over(characters - MAX_OWN_CHARACTERS, "character");
  const wide = numbers((line) => line.length > MAX_OWN_COLUMNS);
  if (wide.length > 0)
    problems.push(
      `${lineList(wide)} ${wide.length > 1 ? "are" : "is"} longer than ${MAX_OWN_COLUMNS} columns`,
    );
  const strange = numbers((line) => /[^\x20-\x7e]/.test(line));
  const chars = new Set(lines.join("").match(/[^\x20-\x7e]/gu) ?? []);
  if (strange.length > 0) {
    const some = [...chars].slice(0, 5).join(" ");
    problems.push(
      `${lineList(strange)} ${strange.length > 1 ? "have" : "has"} characters other than plain ASCII (${some})`,
    );
  }
  return { lines, columns, characters, problems };
}

/** A saved text as the texts tasks are made on. */
export function ownSnippet({ id, language, lines }: StoredText): Snippet {
  return {
    id: `own-${id}`,
    kind: language === "english" ? "prose" : "code",
    language,
    lines,
  };
}

function isText(value: unknown): value is StoredText {
  if (typeof value !== "object" || value === null) return false;
  const { id, name, language, lines } = value as Record<string, unknown>;
  return (
    typeof id === "number" &&
    typeof name === "string" &&
    OWN_LANGUAGES.some(([known]) => known === language) &&
    Array.isArray(lines) &&
    lines.every((line) => typeof line === "string") &&
    lines.length > 0 &&
    checkText(lines.join("\n")).problems.length === 0
  );
}

/** The stored texts that can be practiced on, anything unreadable left out. */
export function readTexts(values: readonly unknown[]): StoredText[] {
  return values.filter(isText);
}
