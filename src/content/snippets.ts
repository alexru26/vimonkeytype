/** Every text, short and long, looked up by id. */
import { CORPUS, type Snippet } from "./corpus";
import { LONG_CORPUS } from "./long";

const BY_ID = new Map<string, Snippet>(
  [...CORPUS, ...LONG_CORPUS].map((s) => [s.id, s]),
);

export function snippetById(id: string): Snippet | null {
  return BY_ID.get(id) ?? null;
}

/** The language of a text, or "" for one that is not in the corpus. */
export function snippetLanguage(id: string): string {
  return BY_ID.get(id)?.language ?? "";
}
