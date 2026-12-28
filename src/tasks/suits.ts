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

/**
 * Whether tasks are made on texts that scroll: when the screen commands are
 * practiced, and some chosen text is long enough for them.
 */
export function scrolls(
  groups: readonly GroupId[],
  choice: TextChoice,
): boolean {
  return groups.includes("screen-scrolling") && offered(choice, true) !== null;
}

/** The selected groups that no chosen text has anything for. */
export function unsuitedGroups(
  groups: readonly GroupId[],
  choice: TextChoice,
): GroupId[] {
  const long = scrolls(groups, choice);
  const has = offered(choice, long);
  if (!has) return [...groups];
  return groups.filter((g) =>
    g === "screen-scrolling" ? !long : !suits(g, has),
  );
}
