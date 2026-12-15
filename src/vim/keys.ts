/**
 * Keys in vim notation. A key is either one printable character (`"a"`,
 * `"<"`, `"é"`) or a special key written the way vim writes it (`"<Esc>"`,
 * `"<CR>"`, `"<C-w>"`).
 *
 * Special keys are normalized: `<C-[>` is `<Esc>`, `<C-m>` is `<CR>`, `<C-i>`
 * is `<Tab>`, `<C-j>` is `<NL>` and `<Space>` is `" "`. Control keys use a
 * lowercase letter, so `<C-W>` becomes `<C-w>`.
 */
export type Key = string;

const NAMED: Readonly<Record<string, Key>> = {
  esc: "<Esc>",
  cr: "<CR>",
  enter: "<CR>",
  return: "<CR>",
  nl: "<NL>",
  bs: "<BS>",
  tab: "<Tab>",
  space: " ",
  lt: "<",
  bslash: "\\",
  bar: "|",
  del: "<Del>",
  up: "<Up>",
  down: "<Down>",
  left: "<Left>",
  right: "<Right>",
};

const CTRL_ALIASES: Readonly<Record<string, Key>> = {
  "[": "<Esc>",
  m: "<CR>",
  i: "<Tab>",
  j: "<NL>",
};

/** Normalizes the inside of a `<...>` key name, or returns null if unknown. */
function normalizeSpecial(name: string): Key | null {
  const lower = name.toLowerCase();
  const named = NAMED[lower];
  if (named !== undefined) return named;
  const ctrl = /^c-(.)$/i.exec(name);
  if (ctrl?.[1] !== undefined) {
    const ch = ctrl[1].toLowerCase();
    return CTRL_ALIASES[ch] ?? `<C-${ch}>`;
  }
  return null;
}

/**
 * Splits vim key notation into keys. An unknown `<...>` sequence is taken
 * literally, character by character, like vim does.
 */
export function parseKeys(notation: string): Key[] {
  const keys: Key[] = [];
  const chars = Array.from(notation);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i] ?? "";
    if (ch === "<") {
      const close = chars.indexOf(">", i + 1);
      if (close > i + 1) {
        const special = normalizeSpecial(chars.slice(i + 1, close).join(""));
        if (special !== null) {
          keys.push(special);
          i = close;
          continue;
        }
      }
    }
    keys.push(ch);
  }
  return keys;
}

/** Writes keys back in vim notation, escaping a literal `<` as `<lt>`. */
export function formatKeys(keys: readonly Key[]): string {
  return keys
    .map((key) => {
      if (key === "<") return "<lt>";
      if (key === " ") return "<Space>";
      return key;
    })
    .join("");
}

/** True for a key that inserts itself as text. */
export function isPrintable(key: Key): boolean {
  return key.length > 0 && !(key.startsWith("<") && key.length > 1);
}
