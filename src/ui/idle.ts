import { group, type GroupId } from "@/skills/catalog";
import { idleGroups, partners } from "@/tasks/edit";

/**
 * Says which selected groups make no tasks and what they need, or null.
 * Groups needing the same partners are named together.
 */
export function idleNotice(groups: readonly GroupId[]): string | null {
  const idle = idleGroups(groups);
  if (idle.length === 0) return null;
  const byNeed = new Map<string, GroupId[]>();
  for (const g of idle) {
    const need = (partners(g) ?? []).join(",");
    byNeed.set(need, [...(byNeed.get(need) ?? []), g]);
  }
  return [...byNeed]
    .map(([need, list]) => {
      const names = list.map((g) => group(g).name);
      const options = need.split(",").map((g) => group(g as GroupId).name);
      const verb = list.length > 1 ? "need" : "needs";
      return `${listOf(names, "and")} ${verb} ${listOf(options, "or")} too`;
    })
    .join(". ");
}

function listOf(items: readonly string[], joiner: string): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} ${joiner} ${items.at(-1) ?? ""}`;
}
