import type { Key } from "@/vim";

/** The parts of a `KeyboardEvent` that decide which vim key it is. */
export interface KeyInput {
  key: string;
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  isComposing: boolean;
}

const NAMED: Readonly<Record<string, Key>> = {
  Escape: "<Esc>",
  Enter: "<CR>",
  Backspace: "<BS>",
  Tab: "<Tab>",
  Delete: "<Del>",
  ArrowUp: "<Up>",
  ArrowDown: "<Down>",
  ArrowLeft: "<Left>",
  ArrowRight: "<Right>",
};

/** Control keys that vim treats as other keys, as a terminal sends them. */
const CTRL_ALIASES: Readonly<Record<string, Key>> = {
  "[": "<Esc>",
  m: "<CR>",
  i: "<Tab>",
  j: "<NL>",
};

/** One user-perceived character, so `é` or `👍🏽` count as a single key. */
function isSingleCharacter(text: string): boolean {
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  let count = 0;
  for (const segment of segmenter.segment(text)) {
    count++;
    if (count > 1 || segment.segment.length === 0) return false;
  }
  return count === 1;
}

/**
 * The key a control chord stands for. With a non-Latin layout `event.key`
 * holds the local letter, so the physical key decides instead.
 */
function controlLetter({ key, code }: KeyInput): string | null {
  if (/^[a-z[\]\\^_@]$/i.test(key)) return key.toLowerCase();
  const physical = /^Key([A-Z])$/.exec(code);
  if (physical?.[1]) return physical[1].toLowerCase();
  if (code === "BracketLeft") return "[";
  return null;
}

/**
 * Translates a keyboard event into a vim key, or null when the editor should
 * leave the event alone (modifier keys, IME composition, `Cmd` and `Alt`
 * shortcuts that belong to the browser or the app). On Apple platforms
 * Option types characters, such as `{` on German keyboards, so `apple` makes
 * Option chords type what they produce. Shift+Tab is left to the browser too,
 * as the way out of the editor for people who use no mouse.
 */
export function toVimKey(input: KeyInput, apple: boolean): Key | null {
  const { key, ctrlKey, altKey, shiftKey, metaKey, isComposing } = input;
  if (
    isComposing ||
    key === "Process" ||
    key === "Dead" ||
    key === "Unidentified"
  ) {
    return null;
  }
  if (metaKey) return null;
  // AltGr arrives as Ctrl+Alt and types a character on many layouts.
  if (altKey) return (ctrlKey || apple) && isSingleCharacter(key) ? key : null;
  if (ctrlKey) {
    const letter = controlLetter(input);
    if (letter === null) return null;
    return CTRL_ALIASES[letter] ?? `<C-${letter}>`;
  }
  if (key === "Tab" && shiftKey) return null;
  const named = NAMED[key];
  if (named !== undefined) return named;
  return isSingleCharacter(key) ? key : null;
}
