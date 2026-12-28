import type { SnippetKind } from "../snippet";
import type { CuratedText } from "../vary";

/**
 * The lines of a text written between backticks, without the first and last
 * newline. Backslashes stand for themselves, except before a backtick or
 * `${`, which could not be written otherwise.
 */
export function text(strings: TemplateStringsArray): readonly string[] {
  const [source = ""] = strings.raw;
  return source
    .replace(/\\(`|\$\{)/g, "$1")
    .replace(/^\n/, "")
    .replace(/\n$/, "")
    .split("\n");
}

/** The texts of one source, which are all code or all prose. */
export function texts(
  kind: SnippetKind,
  list: readonly Omit<CuratedText, "kind">[],
): readonly CuratedText[] {
  return list.map((t) => ({ ...t, kind }));
}
