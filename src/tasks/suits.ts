/**
 * Which skills the chosen texts have something for. Known from what each
 * source offers, so the page can say it without loading the texts.
 */
import type { Feature } from "@/content/snippet";
import { offered, type TextChoice } from "@/content/sources";
import type { GroupId } from "@/skills/catalog";

/** What a group needs a text to have, at least one of these. */
const NEEDS: Partial<Readonly<Record<GroupId, readonly Feature[]>>> = {
  "sentences-paragraphs": ["paragraphs", "sentences"],
  "sentence-objects": ["paragraphs", "sentences"],
  "matching-pair": ["brackets"],
  "bracket-objects": ["brackets"],
  "quote-objects": ["quotes"],
  surround: ["quotes", "brackets"],
  "tag-objects": ["tags"],
  increment: ["numbers"],
  "screen-scrolling": ["long"],
};

/** The features a group needs one of; none for a group any text suits. */
export function needs(id: GroupId): readonly Feature[] {
  return NEEDS[id] ?? [];
}

/** Whether a text, or a set of texts, has what a group needs. */
export function suits(id: GroupId, has: ReadonlySet<Feature>): boolean {
  const any = needs(id);
  return any.length === 0 || any.some((f) => has.has(f));
}

/** The selected groups that no chosen text has anything for. */
export function unsuitedGroups(
  groups: readonly GroupId[],
  choice: TextChoice,
): GroupId[] {
  const has = offered(choice);
  return groups.filter((g) => !has || !suits(g, has));
}
