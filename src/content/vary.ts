/**
 * Generated variations of the curated texts, so a text that comes back is
 * not learned by heart. Each text says itself what may change, which keeps
 * every variation sensible code: names and literals that change together,
 * and arguments or lines that may trade places.
 */
import { pick, shuffle, type Random } from "@/tasks/random";
import type { Snippet } from "./snippet";

export interface Variations {
  /**
   * Words to replace everywhere, one string for each set that changes
   * together: "Queue queue / Buffer buffer" turns both words of the text
   * into those of one of the options. The first option is what the text has.
   */
  readonly words?: readonly string[];
  /**
   * Parts that trade places, marked in a piece of the text: "f(‹a›, ‹b›)".
   * The pieces of one rule are shuffled alike, such as a function's
   * parameters and the arguments of its calls.
   */
  readonly orders?: readonly (readonly string[])[];
}

/** A curated text with its variations. */
export interface CuratedText extends Snippet, Variations {}

/** The options of a word set, each with its words in the same order. */
export function wordOptions(set: string): string[][] {
  return set.split(" / ").map((option) => option.split(" "));
}

/**
 * Matches any of `words` where it stands alone. A number is not found in a
 * longer one, so not `1.5` in `21.5` or `1.55`, but a name is in `name.0`.
 */
export function wordPattern(words: readonly string[]): RegExp {
  const each = [...words]
    .sort((a, b) => b.length - a.length)
    .map((word) => {
      const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const before = /^\d/.test(word) ? "(?<!\\w|\\d\\.)" : "(?<!\\w)";
      const after = /^[\d.]+$/.test(word) ? "(?!\\w|\\.\\d)" : "(?!\\w)";
      return before + escaped + after;
    });
  return new RegExp(each.join("|"), "g");
}

interface Span {
  readonly start: number;
  readonly end: number;
}

/** Where the marked parts of `piece` are in `text`, which has it once. */
export function markedParts(text: string, piece: string): Span[] {
  const plain = piece.replace(/[‹›]/g, "");
  const at = text.indexOf(plain);
  if (at < 0 || text.indexOf(plain, at + 1) >= 0)
    throw new Error(`Not in the text exactly once: ${plain}`);
  const spans: Span[] = [];
  let offset = at;
  let start = at;
  for (const char of piece) {
    if (char === "‹") start = offset;
    else if (char === "›") spans.push({ start, end: offset });
    else offset += char.length;
  }
  return spans;
}

function reorder(
  text: string,
  orders: readonly (readonly string[])[],
  random: Random,
): string {
  const changes: { at: Span; by: string }[] = [];
  for (const pieces of orders) {
    const spans = pieces.map((piece) => markedParts(text, piece));
    const order = shuffle(random, [...(spans[0] ?? []).keys()]);
    for (const parts of spans) {
      parts.forEach((at, i) => {
        const from = parts[order[i] ?? i] ?? at;
        changes.push({ at, by: text.slice(from.start, from.end) });
      });
    }
  }
  changes.sort((a, b) => a.at.start - b.at.start);
  let out = "";
  let done = 0;
  for (const { at, by } of changes) {
    out += text.slice(done, at.start) + by;
    done = at.end;
  }
  return out + text.slice(done);
}

/** `curated` with its words, literals, arguments and lines varied. */
export function vary(curated: CuratedText, random: Random): Snippet {
  const { id, kind, language, lines, words = [], orders = [] } = curated;
  let text = reorder(lines.join("\n"), orders, random);
  const by = new Map<string, string>();
  for (const set of words) {
    const options = wordOptions(set);
    const chosen = pick(random, options);
    options[0]?.forEach((word, i) => by.set(word, chosen[i] ?? word));
  }
  if (by.size > 0)
    text = text.replace(wordPattern([...by.keys()]), (w) => by.get(w) ?? w);
  return { id, kind, language, lines: text.split("\n") };
}
