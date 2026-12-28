/**
 * The curated texts: hand-written code, public-domain prose and stories.
 * Most are short enough to show whole. The long ones scroll, and are used
 * when the screen commands are practiced, for every group's tasks then.
 *
 * Rules, checked by tests: printable ASCII only (every character can be
 * typed as an `f` argument), no tabs, no trailing blanks, at most 72
 * columns, and 8 to 16 lines, or 40 to 100 for a long one. They hold for
 * every variation too.
 */
import { isLong } from "./snippet";
import type { CuratedSourceId } from "./sources";
import { C_CPP } from "./texts/c-cpp";
import { GO } from "./texts/go";
import { HTML_JSX } from "./texts/html-jsx";
import { JS_TS } from "./texts/js-ts";
import { PROSE } from "./texts/prose";
import { PYTHON } from "./texts/python";
import { RUST } from "./texts/rust";
import type { CuratedText } from "./vary";

export const TEXTS: Readonly<Record<CuratedSourceId, readonly CuratedText[]>> =
  {
    "js-ts": JS_TS,
    python: PYTHON,
    go: GO,
    rust: RUST,
    "c-cpp": C_CPP,
    "html-jsx": HTML_JSX,
    prose: PROSE,
  };

const ALL = Object.values(TEXTS).flat();

/** The texts the window shows whole. */
export const CORPUS: readonly CuratedText[] = ALL.filter((t) => !isLong(t));

/** The texts that scroll. */
export const LONG_CORPUS: readonly CuratedText[] = ALL.filter(isLong);
