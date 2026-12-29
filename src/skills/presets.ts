/** Named skill selections: the built-in ones, and the ones people save. */
import {
  CATEGORIES,
  GROUPS,
  flavorGroups,
  group,
  isGroupId,
  practiceGroups,
  type CategoryId,
  type GroupId,
} from "./catalog";
import type { Flavor } from "@/vim";

export interface Preset {
  readonly name: string;
  readonly groups: readonly GroupId[];
}

/** A preset someone saved. */
export interface StoredPreset extends Preset {
  readonly id: number;
}

export const MAX_PRESETS = 50;
export const MAX_PRESET_NAME = 40;

function inCategories(...categories: CategoryId[]): GroupId[] {
  return GROUPS.filter((g) => categories.includes(g.category)).map((g) => g.id);
}

const MOTIONS: readonly GroupId[] = [
  "basic-movement",
  "word-motions",
  "line-positions",
  "find-in-line",
];

/** Each makes tasks for every skill in it, in either flavor (see the test). */
export const BUILT_IN_PRESETS: readonly Preset[] = [
  { name: "beginner movement", groups: ["basic-movement", "word-motions"] },
  { name: "all movement", groups: inCategories("movement") },
  {
    name: "operators and motions",
    groups: [
      ...MOTIONS,
      "delete-operator",
      "change-operator",
      "yank-put",
      "case-operators",
      "indent",
    ],
  },
  {
    name: "text objects",
    groups: [
      "delete-operator",
      "change-operator",
      "yank-put",
      ...inCategories("text-objects"),
    ],
  },
  {
    name: "visual mode",
    groups: [
      ...MOTIONS,
      "line-jumps",
      "delete-operator",
      "change-operator",
      ...inCategories("visual"),
    ],
  },
  { name: "everything", groups: GROUPS.map((g) => g.id) },
];

const NONE: ReadonlySet<GroupId> = new Set();

/**
 * Whether two selections practice the same skills in the flavor, leaving out
 * the `unavailable` ones.
 */
export function sameSkills(
  a: readonly GroupId[],
  b: readonly GroupId[],
  flavor: Flavor,
  unavailable: ReadonlySet<GroupId> = NONE,
): boolean {
  const [first, second] = [a, b].map(
    (g) =>
      new Set(flavorGroups(g, flavor).filter((id) => !unavailable.has(id))),
  );
  return (
    first !== undefined &&
    second !== undefined &&
    first.size === second.size &&
    [...first].every((id) => second.has(id))
  );
}

/** The preset with exactly these skills, one's own first, or null. */
export function presetOf(
  groups: readonly GroupId[],
  flavor: Flavor,
  own: readonly Preset[],
  unavailable: ReadonlySet<GroupId> = NONE,
): Preset | null {
  if (flavorGroups(groups, flavor).every((id) => unavailable.has(id)))
    return null;
  return (
    [...own, ...BUILT_IN_PRESETS].find((p) =>
      sameSkills(p.groups, groups, flavor, unavailable),
    ) ?? null
  );
}

/**
 * A selection in a few words: its preset's name, its skills when they are
 * only one or two, or how many of each category it has. A list of them all is
 * in `skillNames`.
 */
export function skillsLabel(
  groups: readonly GroupId[],
  flavor: Flavor,
  own: readonly Preset[],
  unavailable: ReadonlySet<GroupId> = NONE,
): string {
  const preset = presetOf(groups, flavor, own, unavailable);
  if (preset) return preset.name;
  const names = skillNames(groups, flavor);
  if (names.length === 0) return "no skills";
  if (names.length <= 2) return names.join(", ");
  const chosen = new Set(groups);
  return CATEGORIES.flatMap(({ id, name }) => {
    const all = practiceGroups(id, flavor);
    const mine = all.filter((g) => chosen.has(g.id)).length;
    const possible = all.filter(
      (g) => chosen.has(g.id) || !unavailable.has(g.id),
    ).length;
    return mine > 0 ? [`${name} ${mine}/${possible}`] : [];
  }).join(", ");
}

/** The names of the selected skills the flavor has, in catalog order. */
export function skillNames(
  groups: readonly GroupId[],
  flavor: Flavor,
): string[] {
  const usable = new Set(flavorGroups(groups, flavor));
  return GROUPS.filter((g) => usable.has(g.id)).map((g) => group(g.id).name);
}

/** Reads a stored preset without its id, or null for one of no use. */
export function readPreset(value: unknown): Preset | null {
  if (typeof value !== "object" || value === null) return null;
  const { name, groups } = value as Record<string, unknown>;
  if (typeof name !== "string" || !Array.isArray(groups)) return null;
  const known = new Set<GroupId>(groups.filter(isGroupId));
  const trimmed = name.trim();
  if (trimmed === "" || trimmed.length > MAX_PRESET_NAME || known.size === 0)
    return null;
  return {
    name: trimmed,
    groups: GROUPS.map((g) => g.id).filter((id) => known.has(id)),
  };
}

/** The stored presets that can be used. */
export function readPresets(values: readonly unknown[]): StoredPreset[] {
  return values.flatMap((value) => {
    const preset = readPreset(value);
    const id = (value as { id?: unknown } | null)?.id;
    return preset && typeof id === "number" ? [{ id, ...preset }] : [];
  });
}
