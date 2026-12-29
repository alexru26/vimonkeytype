/**
 * Key mappings as a vimrc writes them (`inoremap jk <Esc>`), and how typed
 * keys go through them before the engine sees them. This follows Neovim's
 * `vgetorpeek` and `handle_mapping`: keys wait while a longer mapping may
 * still match, and what a mapping types goes back in front of them, to be
 * mapped again unless it was made with `noremap`.
 */
import { OPERATORS, readCount, readPrefix } from "./commands";
import { isVisualMode } from "./editor";
import { parseKeys, type Key } from "./keys";
import type { EditorState } from "./state";

/** Normal, Visual, operator-pending and insert mode, as in `:map`. */
export type MapMode = "n" | "x" | "o" | "i";

export interface Mapping {
  readonly modes: readonly MapMode[];
  /** The keys to type. */
  readonly lhs: readonly Key[];
  /** The keys typed in their place; none for `<Nop>`. */
  readonly rhs: readonly Key[];
  /** The keys in `rhs` may be mapped themselves (`nmap`, not `nnoremap`). */
  readonly remap: boolean;
}

/** A line that was left out, and why. */
export interface MappingProblem {
  /** Counted from 1. */
  readonly line: number;
  readonly message: string;
}

export interface ParsedMappings {
  readonly mappings: readonly Mapping[];
  readonly problems: readonly MappingProblem[];
}

/** Each command's shortest abbreviation, the rest of its name and its modes. */
const COMMANDS: readonly (readonly [string, string, readonly MapMode[]])[] = [
  ["map", "", ["n", "x", "o"]],
  ["no", "remap", ["n", "x", "o"]],
  ["nm", "ap", ["n"]],
  ["nn", "oremap", ["n"]],
  ["xm", "ap", ["x"]],
  ["xn", "oremap", ["x"]],
  ["vm", "ap", ["x"]],
  ["vn", "oremap", ["x"]],
  ["om", "ap", ["o"]],
  ["ono", "remap", ["o"]],
  ["im", "ap", ["i"]],
  ["ino", "remap", ["i"]],
];

function findCommand(
  name: string,
): { modes: readonly MapMode[]; remap: boolean } | null {
  for (const [short, rest, modes] of COMMANDS) {
    if (name.startsWith(short) && (short + rest).startsWith(name))
      return { modes, remap: !(short + rest).endsWith("remap") };
  }
  return null;
}

/** Arguments that change nothing here, before the keys of a mapping. */
const IGNORED_ARGUMENTS = /^<(silent|buffer|nowait|unique)>\s*/i;

/** Key names the engine has no key for, such as `<M-j>` or `<F2>`. */
const KEY_NAME =
  /^<([acdmst]-[^>]+|f\d+|plug|cmd|home|end|insert|pageup|pagedown|sid|scriptcmd)>/i;

/**
 * Reads the keys of a mapping, or returns what is wrong with them. Text in
 * `<...>` that names no key at all is typed as it is, as vim does.
 */
function readKeys(
  notation: string,
  leader: string,
  localLeader: string,
): Key[] | string {
  const text = notation
    .replace(/<leader>/gi, () => leader)
    .replace(/<localleader>/gi, () => localLeader);
  for (let at = text.indexOf("<"); at >= 0; at = text.indexOf("<", at + 1)) {
    const name = KEY_NAME.exec(text.slice(at))?.[0];
    if (name !== undefined && parseKeys(name).length !== 1)
      return `${name} is not supported`;
  }
  return parseKeys(text);
}

/** The value of `"\<Space>"`, `" "` or `','`, in key notation. */
function readString(value: string): string | null {
  const single = /^'((?:[^']|'')*)'\s*(?:".*)?$/.exec(value);
  if (single) return (single[1] ?? "").replace(/''/g, "'");
  const double = /^"((?:[^"\\]|\\.)*)"\s*(?:".*)?$/.exec(value);
  return double ? (double[1] ?? "").replace(/\\(.)/g, "$1") : null;
}

/**
 * Reads mappings and `let mapleader` from vimrc lines. A line it cannot use is
 * left out and named, so the others still work.
 */
export function parseMappings(source: string): ParsedMappings {
  const mappings: Mapping[] = [];
  const problems: MappingProblem[] = [];
  let leader = "\\";
  let localLeader = "\\";
  source.split(/\r\n|\n|\r/).forEach((raw, i) => {
    const problem = (message: string): void => {
      problems.push({ line: i + 1, message });
    };
    const text = raw.replace(/^[\s:]+/, "");
    if (text === "" || text.startsWith('"')) return;
    const variable =
      /^let\s+(?:g:)?(mapleader|maplocalleader)\s*=\s*(.*)$/.exec(text);
    if (variable) {
      const value = readString(variable[2] ?? "");
      if (value === null) problem("the leader must be a string in quotes");
      else if (variable[1] === "mapleader") leader = value || "\\";
      else localLeader = value || "\\";
      return;
    }
    const [, name = "", rest = ""] = /^([a-z]+!?)\s*(.*)$/s.exec(text) ?? [];
    const command = findCommand(name);
    if (!command) {
      problem(
        /^([nxvoictsl]?(nore)?map!?|[ct]no|sno|smap|[a-z]?unmap)$/.test(name)
          ? `${name} is not supported`
          : "only mappings and let mapleader are read",
      );
      return;
    }
    let keys = rest;
    while (IGNORED_ARGUMENTS.test(keys))
      keys = keys.replace(IGNORED_ARGUMENTS, "");
    const special = /^<(expr|script)>/i.exec(keys);
    if (special) {
      problem(`${special[0]} is not supported`);
      return;
    }
    // The first blank ends the keys to type. Blanks at the end of the line
    // are part of what they map to, as in vim.
    const split = /^(\S+)\s+(.+)$/s.exec(keys);
    if (!split) {
      problem("a mapping needs the keys to type and what they do");
      return;
    }
    const [, from = "", to = ""] = split;
    if (/(^|[^\\])\|/.test(to)) {
      problem("write <Bar> for a | in a mapping");
      return;
    }
    const lhs = readKeys(from, leader, localLeader);
    const rhs = /^<nop>\s*$/i.test(to)
      ? []
      : readKeys(to.replace(/\\\|/g, "|"), leader, localLeader);
    if (typeof lhs === "string") return problem(lhs);
    if (typeof rhs === "string") return problem(rhs);
    // A later mapping of the same keys takes the place of an earlier one.
    for (let k = mappings.length - 1; k >= 0; k--) {
      const old = mappings[k];
      if (!old || !sameKeys(old.lhs, lhs)) continue;
      const modes = old.modes.filter((m) => !command.modes.includes(m));
      if (modes.length > 0) mappings[k] = { ...old, modes };
      else mappings.splice(k, 1);
    }
    mappings.push({ modes: command.modes, lhs, rhs, remap: command.remap });
  });
  return { mappings, problems };
}

function sameKeys(a: readonly Key[], b: readonly Key[]): boolean {
  return a.length === b.length && a.every((key, i) => key === b[i]);
}

/**
 * The mode whose mappings apply to the next key, or null when none do: for
 * a character `f` or `"` waits for, the second key of `gg` or `iw`, and on
 * the command line.
 */
export function mappingMode(state: EditorState): MapMode | null {
  if (state.mode === "cmdline") return null;
  if (state.insert) return state.insert.ctrlR === null ? "i" : null;
  if (state.surround.prompt !== null) return null;
  const keys = state.pending;
  const prefix = readPrefix(keys);
  if (typeof prefix === "string") return null;
  const rest = keys.slice(prefix.next);
  if (rest.length === 0) return isVisualMode(state.mode) ? "x" : "n";
  if (isVisualMode(state.mode)) return null;
  const operators: readonly string[] = state.options.surround
    ? [...OPERATORS, "ys"]
    : OPERATORS;
  for (const length of [2, 1]) {
    const operator = rest.slice(0, length).join("");
    if (rest.length < length || !operators.includes(operator)) continue;
    return readCount(rest, length).next === rest.length ? "o" : null;
  }
  return null;
}

/** A key on its way to the engine. */
export interface QueuedKey {
  readonly key: Key;
  /** Typed by hand, rather than by a mapping. */
  readonly typed: boolean;
  /** Mappings may still apply to it. */
  readonly remap: boolean;
}

/** The keys typed, or put there by mappings, that have not run yet. */
export interface Typeahead {
  readonly keys: readonly QueuedKey[];
  /** Mappings applied since the keys left were all typed by hand. */
  readonly depth: number;
}

export const NO_TYPEAHEAD: Typeahead = { keys: [], depth: 0 };

/** Adds a key typed by hand. */
export function typeKey({ keys, depth }: Typeahead, key: Key): Typeahead {
  return { keys: [...keys, { key, typed: true, remap: true }], depth };
}

/** Neovim's 'maxmapdepth'. */
const MAX_DEPTH = 1000;

/** How long a key waits for the rest of a mapping: 'timeoutlen'. */
export const MAPPING_TIMEOUT_MS = 1000;

export type NextKey =
  /** More keys may complete a mapping. */
  | { readonly status: "wait" }
  /** A mapping calls itself without end, so all the keys are dropped. */
  | {
      readonly status: "recursive";
      /** How many of them were typed by hand. */
      readonly presses: number;
    }
  | {
      readonly status: "key";
      /** The key to run, or null when mappings to nothing left none. */
      readonly key: Key | null;
      readonly rest: Typeahead;
      /** How many keys typed by hand this used up. */
      readonly presses: number;
    };

/**
 * Takes the next key to run in `state` off the typeahead, after mappings.
 * With `timedOut` it no longer waits for a longer mapping.
 */
export function nextKey(
  state: EditorState,
  typeahead: Typeahead,
  mappings: readonly Mapping[],
  timedOut = false,
): NextKey {
  let { keys, depth } = typeahead;
  let presses = 0;
  const mode = mappings.length > 0 ? mappingMode(state) : null;
  const counting = /^\d$/.test(state.pending.at(-1) ?? "");
  while (keys.length > 0) {
    const head = keys[0];
    let best: Mapping | null = null;
    // A 0 in a count is a digit, whatever it is mapped to.
    if (mode !== null && !(counting && head?.key === "0")) {
      for (const mapping of mappings) {
        const { lhs } = mapping;
        if (!mapping.modes.includes(mode)) continue;
        const shared = Math.min(lhs.length, keys.length);
        let same = 0;
        while (
          same < shared &&
          keys[same]?.remap === true &&
          keys[same]?.key === lhs[same]
        )
          same++;
        if (same < shared) continue;
        if (lhs.length > keys.length) {
          if (!timedOut) return { status: "wait" };
        } else if (!best || lhs.length > best.lhs.length) best = mapping;
      }
    }
    if (!best) break;
    if (++depth > MAX_DEPTH)
      return {
        status: "recursive",
        presses: presses + keys.filter((k) => k.typed).length,
      };
    const { lhs, rhs, remap } = best;
    presses += keys.slice(0, lhs.length).filter((k) => k.typed).length;
    // A mapping that starts with its own keys does not map the first again.
    const own = sameKeys(rhs.slice(0, lhs.length), lhs) ? 1 : 0;
    keys = [
      ...rhs.map((key, i) => ({ key, typed: false, remap: remap && i >= own })),
      ...keys.slice(lhs.length),
    ];
  }
  const [next, ...rest] = keys;
  if (!next) return { status: "key", key: null, rest: NO_TYPEAHEAD, presses };
  return {
    status: "key",
    key: next.key,
    rest: { keys: rest, depth: rest[0]?.typed === false ? depth : 0 },
    presses: presses + (next.typed ? 1 : 0),
  };
}

/** What is left when a command fails: the keys typed by hand. */
export function withoutMapped({ keys }: Typeahead): Typeahead {
  return { keys: keys.filter((k) => k.typed), depth: 0 };
}

/**
 * The keys to type for `key` in `state`: the key itself, unless a mapping or
 * the browser (`reserved`) takes it for something else and another mapping
 * types it.
 */
export function keysFor(
  state: EditorState,
  key: Key,
  mappings: readonly Mapping[],
  reserved: ReadonlySet<Key>,
): readonly Key[] {
  const mode = mappingMode(state);
  if (mode === null) return [key];
  const mine = mappings.filter((m) => m.modes.includes(mode));
  const types = (m: Mapping): boolean => sameKeys(m.rhs, [key]);
  const taken = mine.some((m) => sameKeys(m.lhs, [key]) && !types(m));
  if (!taken && !reserved.has(key)) return [key];
  return (
    mine.find((m) => types(m) && !m.lhs.some((k) => reserved.has(k)))?.lhs ?? [
      key,
    ]
  );
}
