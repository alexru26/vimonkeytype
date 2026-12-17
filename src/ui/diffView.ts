/**
 * How the text on screen differs from an edit task's target, line by line:
 * which cells go, and what text comes where. The editor draws it over the
 * text, so the change to make is visible as it happens.
 */
import { diffText, flatText, type DiffPart } from "@/solver/diff";

/** The differences on one line of the current text. */
export interface LineDiff {
  /** Columns of characters the target does not have. */
  readonly deleted: ReadonlySet<number>;
  /**
   * Text the target has that the line lacks, by the column it goes before;
   * the line's length for its end. A line break shows as `↵`.
   */
  readonly inserts: ReadonlyMap<number, string>;
  /** Whether the line break after the line goes, joining the next line. */
  readonly joinsNext: boolean;
}

/** Shown for a line break to add or remove. */
export const BREAK = "↵";

interface MutableLineDiff {
  deleted: Set<number>;
  inserts: Map<number, string>;
  joinsNext: boolean;
}

/** The differences from `lines` to `target`, keyed by line. */
export function lineDiffs(
  lines: readonly string[],
  target: readonly string[],
): Map<number, LineDiff> {
  const out = new Map<number, MutableLineDiff>();
  const at = (line: number): MutableLineDiff => {
    let diff = out.get(line);
    if (!diff) {
      diff = { deleted: new Set(), inserts: new Map(), joinsNext: false };
      out.set(line, diff);
    }
    return diff;
  };
  let line = 0;
  let col = 0;
  for (const part of readable(diffText(flatText(lines), flatText(target)))) {
    if (part.kind === "insert") {
      const diff = at(line);
      const text = part.text.replaceAll("\n", BREAK);
      diff.inserts.set(col, (diff.inserts.get(col) ?? "") + text);
      continue;
    }
    for (const ch of part.text) {
      if (ch === "\n") {
        if (part.kind === "delete") at(line).joinsNext = true;
        line++;
        col = 0;
        continue;
      }
      if (part.kind === "delete") at(line).deleted.add(col);
      col += ch.length;
    }
  }
  return out;
}

interface Change {
  readonly deleted: string;
  readonly inserted: string;
}

type Run = { readonly same: string } | Change;

/**
 * Folds a short shared run between two changes into one change, the way a
 * person reads it: "wait" to "in" is one replacement, not a kept `i` here
 * and an `n` there. A run is short when neither change next to it is
 * shorter, as in diff-match-patch's semantic cleanup. Line breaks are never
 * folded.
 */
export function readable(parts: readonly DiffPart[]): DiffPart[] {
  const runs: Run[] = [];
  for (const part of parts) {
    const last = runs[runs.length - 1];
    if (part.kind === "same") {
      runs.push({ same: part.text });
    } else if (last && !("same" in last)) {
      runs[runs.length - 1] =
        part.kind === "delete"
          ? { ...last, deleted: last.deleted + part.text }
          : { ...last, inserted: last.inserted + part.text };
    } else {
      runs.push(
        part.kind === "delete"
          ? { deleted: part.text, inserted: "" }
          : { deleted: "", inserted: part.text },
      );
    }
  }
  const size = (run: Run | undefined): number =>
    !run || "same" in run
      ? 0
      : Math.max(run.deleted.length, run.inserted.length);
  for (let i = 1; i < runs.length - 1; i++) {
    const run = runs[i];
    const before = runs[i - 1];
    const after = runs[i + 1];
    if (!run || !before || !after || !("same" in run)) continue;
    if ("same" in before || "same" in after) continue;
    const text = run.same;
    if (text.includes("\n")) continue;
    if (text.length > size(before) || text.length > size(after)) continue;
    runs.splice(i - 1, 3, {
      deleted: before.deleted + text + after.deleted,
      inserted: before.inserted + text + after.inserted,
    });
    // The merged change may now swallow the run before it.
    i = Math.max(0, i - 2);
  }
  return settle(runs).flatMap((run): DiffPart[] =>
    "same" in run
      ? [{ kind: "same", text: run.same }]
      : [
          ...(run.deleted
            ? [{ kind: "delete" as const, text: run.deleted }]
            : []),
          ...(run.inserted
            ? [{ kind: "insert" as const, text: run.inserted }]
            : []),
        ],
  );
}

/** The text of a change that only inserts or only deletes, or null. */
function pure(change: Change): string | null {
  if (change.deleted === "") return change.inserted;
  return change.inserted === "" ? change.deleted : null;
}

function samePure(a: Change, b: Change): boolean {
  return pure(a) !== null && pure(b) !== null && !a.deleted === !b.deleted;
}

/**
 * Puts each insertion or deletion where a person would. Next to text like its
 * own it can go in several places: `# ` in front of an indent is as well a
 * `#` there and a blank after it, or a ` #` one column earlier. It goes in
 * one piece, starting with its own text rather than a blank.
 */
function settle(runs: readonly Run[]): Run[] {
  const out: Run[] = [];
  for (const run of runs) {
    const same = out.at(-1);
    const change = out.at(-2);
    if (
      same &&
      change &&
      "same" in same &&
      !("same" in change) &&
      !("same" in run) &&
      samePure(change, run)
    ) {
      const text = pure(run) ?? "";
      if (!same.same.includes("\n") && same.same + text === text + same.same) {
        out[out.length - 2] = {
          deleted: change.deleted + run.deleted,
          inserted: change.inserted + run.inserted,
        };
        continue;
      }
    }
    out.push(run);
  }
  for (let i = 0; i < out.length; i++) {
    const run = out[i];
    const after = out[i + 1];
    if (!run || "same" in run || !after || !("same" in after)) continue;
    const text = pure(run);
    const blanks = /^ +(?=\S)/.exec(text ?? "")?.[0] ?? "";
    if (!text || blanks === "" || !after.same.startsWith(blanks)) continue;
    const moved = text.slice(blanks.length) + blanks;
    const before = out[i - 1];
    out[i] = run.deleted
      ? { deleted: moved, inserted: "" }
      : { deleted: "", inserted: moved };
    out[i + 1] = { same: after.same.slice(blanks.length) };
    if (before && "same" in before) {
      out[i - 1] = { same: before.same + blanks };
    } else {
      out.splice(i, 0, { same: blanks });
      i++;
    }
  }
  return out.filter((run) => !("same" in run) || run.same !== "");
}
