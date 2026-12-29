/** How numbers and dates read across the results and stats. */

export function percent(ratio: number): string {
  return `${Math.round(ratio * 100)}%`;
}

export function seconds(ms: number): string {
  const s = ms / 1000;
  return `${s < 9.95 ? s.toFixed(1) : Math.round(s)}s`;
}

/** Tasks per minute, as a whole number. */
export function speed(tasksPerMinute: number): string {
  return String(Math.round(tasksPerMinute));
}

/** "45s", "12m" or "3h 20m". */
export function duration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`;
  if (minutes < 60) return `${minutes}m`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)}h${rest > 0 ? ` ${rest}m` : ""}`;
}

export function count(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
}

/** "Dec 28, 2026". */
export function day(date: string): string {
  return new Date(date).toLocaleDateString("en", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/** "Dec 28, 2026, 21:05". */
export function moment(date: string): string {
  return new Date(date).toLocaleString("en", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

/** "a, b and c". */
export function listOf(items: readonly string[], joiner = "and"): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} ${joiner} ${items.at(-1) ?? ""}`;
}
