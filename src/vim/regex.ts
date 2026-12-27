/**
 * The subset of Vim's regular expressions that searches and ex commands use,
 * ported from Neovim's `regexp.c`: the lexer (`peekchr`, `skipchr`,
 * `ungetchr`), the parser (`reg`, `regbranch`, `regconcat`, `regpiece`,
 * `regatom`, `read_limits`) and the backtracking matcher (`regmatch`,
 * `regtry`).
 *
 * Supported: literal characters; `.`; collections `[...]` with ranges,
 * `^`, character classes like `[:alpha:]` and the `\e \t \r \b \\ \] \^ \-`
 * escapes; the classes `\s \S \d \D \w \W \a \A \l \L \u \U \x \X \o \O
 * \h \H \i \I \k \K \f \F \p \P`; the multis `*`, `\+`, `\=`, `\?` and
 * `\{n,m}` (with `\{-n,m}` for as few as possible); `^`, `$`, `\_^`,
 * `\_$`, `\<` and `\>`; groups `\(...\)` and `\%(...\)`; alternatives
 * `\|`; back references `\1` to `\9`; `\zs` and `\ze`; `\c` and `\C`; and
 * the magic levels `\v`, `\m`, `\M` and `\V`.
 *
 * A pattern only ever matches within one line. Everything that could span
 * lines (`\n`, `\_x`), and the rarer items (`\&`, `\@`, `\%[`, `\%d`, `\%V`
 * and the like), are refused with a message, like Vim's own errors.
 */
import { charClass, isWordChar, nextCol, prevCol } from "./text";

/** Neovim's `reg_magic` levels: `\V`, `\M`, `\m` and `\v`. */
const MAGIC_NONE = 1;
const MAGIC_OFF = 2;
const MAGIC_ON = 3;
const MAGIC_ALL = 4;

/** Neovim's `MAX_LIMIT` for `\{n,}`. */
const MAX_LIMIT = 32767 << 16;

/** A lexed character: magic (Neovim's `Magic(c)`) or literal. "" ends the pattern. */
interface Token {
  readonly magic: boolean;
  readonly c: string;
}

const END: Token = { magic: false, c: "" };

/** The characters that a backslash may make magic (Neovim's `META_flags`). */
const META = new Set(
  "%&()*+.123456789<=>?@ACDFHIKLMOPSUVWXZ[_acdfhiklmnopsuvwxz{|~",
);

/** Backslash abbreviations outside collections (Neovim's `REGEXP_ABBR`). */
const ABBR = new Set("nrtebdoxuU");

function backslashTrans(c: string): string {
  switch (c) {
    case "r":
      return "\r";
    case "t":
      return "\t";
    case "e":
      return "\x1b";
    case "b":
      return "\b";
  }
  return c;
}

type Node =
  | { readonly t: "char"; readonly c: string }
  | {
      readonly t: "set";
      /** Whether `ch` is in the set, with 'ignorecase' when `ic`. */
      readonly test: (ch: string, ic: boolean) => boolean;
    }
  | { readonly t: "any" | "bol" | "eol" | "bow" | "eow" | "zs" | "ze" }
  | {
      readonly t: "group";
      /** The number of a capturing group, or null for `\%(`. */
      readonly n: number | null;
      readonly body: Node;
    }
  | { readonly t: "ref"; readonly n: number }
  | { readonly t: "alt"; readonly branches: readonly Node[] }
  | { readonly t: "seq"; readonly items: readonly Node[] }
  | {
      readonly t: "repeat";
      readonly body: Node;
      readonly min: number;
      readonly max: number;
      readonly lazy: boolean;
    };

/** A compiled pattern. */
export interface Regex {
  readonly source: string;
  readonly node: Node;
  readonly ignoreCase: boolean;
  /** How many capturing groups it has. */
  readonly groups: number;
  /** Text that every match holds, or "" when none is known. */
  readonly must: string;
}

export type RegexResult =
  | { readonly ok: true; readonly regex: Regex }
  | { readonly ok: false; readonly error: string };

export interface RegexOptions {
  readonly ignorecase?: boolean;
  readonly smartcase?: boolean;
  /** The 'magic' option; off starts the pattern as if with `\M`. */
  readonly magic?: boolean;
}

class RegexError extends Error {}

/** The Neovim `%s` in its messages: nothing with `\v`, a backslash otherwise. */
function slash(noSlash: boolean): string {
  return noSlash ? "" : "\\";
}

const CHAR_CLASSES: Readonly<Record<string, (ch: string) => boolean>> = {
  alnum: (ch) => /^[0-9A-Za-z]$/.test(ch),
  alpha: (ch) => /^[A-Za-z]$/.test(ch),
  blank: (ch) => ch === " " || ch === "\t",
  cntrl: (ch) => /^[\x01-\x1f\x7f]$/.test(ch),
  digit: (ch) => /^[0-9]$/.test(ch),
  graph: (ch) => /^[\x21-\x7e]$/.test(ch),
  lower: (ch) => isLower(ch) && ch !== "\xaa" && ch !== "\xba",
  print: (ch) => isPrint(ch),
  punct: (ch) => /^[!-/:-@[-`{-~]$/.test(ch),
  space: (ch) => /^[\t\n\v\f\r ]$/.test(ch),
  upper: (ch) => isUpper(ch),
  xdigit: (ch) => /^[0-9A-Fa-f]$/.test(ch),
  tab: (ch) => ch === "\t",
  return: (ch) => ch === "\r",
  backspace: (ch) => ch === "\b",
  escape: (ch) => ch === "\x1b",
  ident: (ch) => isIdent(ch),
  keyword: (ch) => isWordChar(ch),
  fname: (ch) => isFname(ch),
};

function codePoint(ch: string): number {
  return ch.codePointAt(0) ?? 0;
}

function isLower(ch: string): boolean {
  const cp = codePoint(ch);
  if (cp > 0xff) return false;
  return ch !== ch.toUpperCase() && ch === ch.toLowerCase();
}

function isUpper(ch: string): boolean {
  const cp = codePoint(ch);
  if (cp > 0xff) return false;
  return ch !== ch.toLowerCase() && ch === ch.toUpperCase();
}

/** 'isprint' at its default `@,161-255`. */
function isPrint(ch: string): boolean {
  const cp = codePoint(ch);
  return (cp >= 0x20 && cp < 0x7f) || cp >= 0xa1;
}

/** 'isident' at its default `@,48-57,_,192-255`. */
function isIdent(ch: string): boolean {
  const cp = codePoint(ch);
  if (cp > 0xff) return false;
  return /^[0-9A-Za-z_]$/.test(ch) || cp >= 0xc0;
}

/** 'isfname' at its default `@,48-57,/,.,-,_,+,,,#,$,%,~,=`. */
function isFname(ch: string): boolean {
  const cp = codePoint(ch);
  if (cp >= 0x100) return true;
  return /^[0-9A-Za-z/.\-_+,#$%~=]$/.test(ch) || cp >= 0xc0;
}

function isAlpha(ch: string): boolean {
  return /^[A-Za-z]$/.test(ch);
}

/** The `\s`, `\d`, ... classes (Neovim's `classchars` and `classcodes`). */
const BACKSLASH_CLASSES: Readonly<Record<string, (ch: string) => boolean>> = {
  i: isIdent,
  I: (ch) => isIdent(ch) && !/^[0-9]$/.test(ch),
  k: isWordChar,
  K: (ch) => isWordChar(ch) && !/^[0-9]$/.test(ch),
  f: isFname,
  F: (ch) => isFname(ch) && !/^[0-9]$/.test(ch),
  p: isPrint,
  P: (ch) => isPrint(ch) && !/^[0-9]$/.test(ch),
  s: (ch) => ch === " " || ch === "\t",
  S: (ch) => ch !== " " && ch !== "\t",
  d: (ch) => /^[0-9]$/.test(ch),
  D: (ch) => !/^[0-9]$/.test(ch),
  x: (ch) => /^[0-9A-Fa-f]$/.test(ch),
  X: (ch) => !/^[0-9A-Fa-f]$/.test(ch),
  o: (ch) => /^[0-7]$/.test(ch),
  O: (ch) => !/^[0-7]$/.test(ch),
  w: (ch) => /^[0-9A-Za-z_]$/.test(ch),
  W: (ch) => !/^[0-9A-Za-z_]$/.test(ch),
  h: (ch) => /^[A-Za-z_]$/.test(ch),
  H: (ch) => !/^[A-Za-z_]$/.test(ch),
  a: isAlpha,
  A: (ch) => !isAlpha(ch),
  l: (ch) => /^[a-z]$/.test(ch),
  L: (ch) => !/^[a-z]$/.test(ch),
  u: (ch) => /^[A-Z]$/.test(ch),
  U: (ch) => !/^[A-Z]$/.test(ch),
};

/** The parser, with the lexer state Neovim keeps in globals. */
class Parser {
  private pos = 0;
  private curchr: Token | null = null;
  private prevchr: Token | null = null;
  private prevprevchr: Token | null = null;
  private nextchr: Token | null = null;
  private atStart = true;
  private prevAtStart = false;
  private afterSlash = 0;
  /** Length of the last skipped token in the source. */
  private prevchrLen = 0;
  magic: number;
  ignoreCase: boolean | null = null;
  groups = 0;
  /** The groups whose `\)` was seen (Neovim's `had_endbrace`). */
  private closed = new Set<number>();

  constructor(
    private readonly src: string,
    magic: boolean,
  ) {
    this.magic = magic ? MAGIC_ON : MAGIC_OFF;
  }

  private charAt(i: number): string {
    const cp = this.src.codePointAt(i);
    return cp === undefined ? "" : String.fromCodePoint(cp);
  }

  private is(t: Token | null, c: string, magic = true): boolean {
    return t !== null && t.c === c && t.magic === magic;
  }

  peekchr(): Token {
    if (this.curchr !== null) return this.curchr;
    const c = this.charAt(this.pos);
    let tok: Token;
    switch (c) {
      case ".":
      case "[":
      case "~":
        tok = { magic: this.magic >= MAGIC_ON, c };
        break;
      case "(":
      case ")":
      case "{":
      case "%":
      case "+":
      case "=":
      case "?":
      case "@":
      case "!":
      case "&":
      case "|":
      case "<":
      case ">":
      case "#":
      case '"':
      case "'":
      case ",":
      case "-":
      case ":":
      case ";":
      case "`":
      case "/":
        tok = { magic: this.magic === MAGIC_ALL, c };
        break;
      case "*":
        tok = {
          magic:
            this.magic >= MAGIC_ON &&
            !this.atStart &&
            !(this.prevAtStart && this.is(this.prevchr, "^")) &&
            (this.afterSlash > 0 ||
              (!this.is(this.prevchr, "(") &&
                !this.is(this.prevchr, "&") &&
                !this.is(this.prevchr, "|"))),
          c,
        };
        break;
      case "^": {
        const magic =
          this.magic >= MAGIC_OFF &&
          (this.atStart ||
            this.magic === MAGIC_ALL ||
            this.is(this.prevchr, "(") ||
            this.is(this.prevchr, "|") ||
            this.is(this.prevchr, "&") ||
            this.is(this.prevchr, "n") ||
            (this.prevchr?.c === "(" && this.is(this.prevprevchr, "%")));
        tok = { magic, c };
        if (magic) {
          this.atStart = true;
          this.prevAtStart = false;
        }
        break;
      }
      case "$": {
        let magic = false;
        if (this.magic >= MAGIC_OFF) {
          let p = this.pos + 1;
          let magicAll = this.magic === MAGIC_ALL;
          while (
            this.src[p] === "\\" &&
            "cCmMvVZ".includes(this.src[p + 1] ?? "~")
          ) {
            const flag = this.src[p + 1];
            if (flag === "v") magicAll = true;
            else if (flag === "m" || flag === "M" || flag === "V")
              magicAll = false;
            p += 2;
          }
          const p0 = this.src[p] ?? "";
          const p1 = this.src[p + 1] ?? "";
          magic =
            p0 === "" ||
            (p0 === "\\" && "|&)n".includes(p1) && p1 !== "") ||
            (magicAll && "|&)".includes(p0)) ||
            this.magic === MAGIC_ALL;
        }
        tok = { magic, c };
        break;
      }
      case "\\": {
        const next = this.charAt(this.pos + 1);
        if (next === "") {
          tok = { magic: false, c: "\\" };
        } else if (next.length === 1 && META.has(next)) {
          // Lex the next character, then toggle its magic.
          this.curchr = null;
          this.prevAtStart = this.atStart;
          this.atStart = false;
          this.pos++;
          this.afterSlash++;
          const inner = this.peekchr();
          this.pos--;
          this.afterSlash--;
          tok = { magic: !inner.magic, c: inner.c };
        } else if (ABBR.has(next)) {
          tok = { magic: false, c: backslashTrans(next) };
        } else if (
          this.magic === MAGIC_NONE &&
          (next === "$" || next === "^")
        ) {
          tok = { magic: true, c: next };
        } else {
          tok = { magic: false, c: next };
        }
        break;
      }
      default:
        tok = c === "" ? END : { magic: false, c };
    }
    this.curchr = tok;
    return tok;
  }

  skipchr(): void {
    this.prevchrLen = this.src[this.pos] === "\\" ? 1 : 0;
    if (this.pos + this.prevchrLen < this.src.length)
      this.prevchrLen += this.charAt(this.pos + this.prevchrLen).length;
    this.pos += this.prevchrLen;
    this.prevAtStart = this.atStart;
    this.atStart = false;
    this.prevprevchr = this.prevchr;
    this.prevchr = this.curchr;
    this.curchr = this.nextchr;
    this.nextchr = null;
  }

  private skipchrKeepstart(): void {
    const as = this.prevAtStart;
    const pr = this.prevchr;
    const prpr = this.prevprevchr;
    this.skipchr();
    this.atStart = as;
    this.prevchr = pr;
    this.prevprevchr = prpr;
  }

  getchr(): Token {
    const tok = this.peekchr();
    this.skipchr();
    return tok;
  }

  private ungetchr(): void {
    this.nextchr = this.curchr;
    this.curchr = this.prevchr;
    this.prevchr = this.prevprevchr;
    this.atStart = this.prevAtStart;
    this.prevAtStart = false;
    this.pos -= this.prevchrLen;
  }

  private unsupported(what: string): never {
    throw new RegexError(`Not supported in patterns here: ${what}`);
  }

  /** Neovim's `reg`: alternatives, inside a group when `paren` is set. */
  reg(paren: "none" | "paren" | "npar"): Node {
    let n: number | null = null;
    if (paren === "paren") {
      if (this.groups >= 9) throw new RegexError("E51: Too many \\(");
      n = ++this.groups;
    }
    const branches = [this.regbranch()];
    while (this.is(this.peekchr(), "|")) {
      this.skipchr();
      branches.push(this.regbranch());
    }
    const body: Node =
      branches.length === 1 ? (branches[0] as Node) : { t: "alt", branches };
    if (paren !== "none") {
      if (!this.is(this.peekchr(), ")")) {
        if (paren === "npar")
          throw new RegexError(
            `E53: Unmatched ${slash(this.magic === MAGIC_ALL)}%(`,
          );
        throw new RegexError(
          `E54: Unmatched ${slash(this.magic === MAGIC_ALL)}(`,
        );
      }
      this.skipchr();
      if (n !== null) this.closed.add(n);
      return { t: "group", n, body };
    }
    if (this.peekchr() !== END) {
      if (this.is(this.peekchr(), ")"))
        throw new RegexError(
          `E55: Unmatched ${slash(this.magic === MAGIC_ALL)})`,
        );
      throw new RegexError("E488: Trailing characters");
    }
    return body;
  }

  /** Neovim's `regbranch`: `\&` is not supported. */
  private regbranch(): Node {
    const node = this.regconcat();
    if (this.is(this.peekchr(), "&")) this.unsupported("\\&");
    return node;
  }

  /** Neovim's `regconcat`. */
  private regconcat(): Node {
    const items: Node[] = [];
    for (;;) {
      const tok = this.peekchr();
      if (
        tok === END ||
        this.is(tok, "|") ||
        this.is(tok, "&") ||
        this.is(tok, ")")
      )
        break;
      if (tok.magic && "cCvmMVZ".includes(tok.c)) {
        if (tok.c === "c") this.ignoreCase = true;
        else if (tok.c === "C") this.ignoreCase ??= false;
        else if (tok.c === "v") this.magic = MAGIC_ALL;
        else if (tok.c === "m") this.magic = MAGIC_ON;
        else if (tok.c === "M") this.magic = MAGIC_OFF;
        else if (tok.c === "V") this.magic = MAGIC_NONE;
        this.skipchrKeepstart();
        this.curchr = null;
        continue;
      }
      items.push(this.regpiece());
    }
    return items.length === 1 ? (items[0] as Node) : { t: "seq", items };
  }

  /** Neovim's `re_multi_type`: 0 for none, 1 for `\=`-like, 2 for `*`-like. */
  private multiType(tok: Token): number {
    if (!tok.magic) return 0;
    if (tok.c === "@" || tok.c === "=" || tok.c === "?") return 1;
    if (tok.c === "*" || tok.c === "+" || tok.c === "{") return 2;
    return 0;
  }

  /** Neovim's `regpiece`. */
  private regpiece(): Node {
    const atom = this.regatom();
    const op = this.peekchr();
    if (this.multiType(op) === 0) return atom;
    this.skipchr();
    let node: Node;
    switch (op.c) {
      case "*":
        node = { t: "repeat", body: atom, min: 0, max: MAX_LIMIT, lazy: false };
        break;
      case "+":
        node = { t: "repeat", body: atom, min: 1, max: MAX_LIMIT, lazy: false };
        break;
      case "=":
      case "?":
        node = { t: "repeat", body: atom, min: 0, max: 1, lazy: false };
        break;
      case "{": {
        const [minval, maxval] = this.readLimits();
        node = {
          t: "repeat",
          body: atom,
          min: Math.min(minval, maxval),
          max: Math.max(minval, maxval),
          lazy: minval > maxval,
        };
        break;
      }
      default:
        this.unsupported("\\@");
    }
    if (this.multiType(this.peekchr()) !== 0)
      throw new RegexError(
        "E871: (NFA regexp) Can't have a multi follow a multi",
      );
    return node;
  }

  /** Neovim's `read_limits`, after `\{`. */
  private readLimits(): [number, number] {
    let reverse = false;
    if (this.src[this.pos] === "-") {
      this.pos++;
      reverse = true;
    }
    const digits = (): number | null => {
      const m = /^\d+/.exec(this.src.slice(this.pos));
      if (!m) return null;
      this.pos += m[0].length;
      return Math.min(Number(m[0]), MAX_LIMIT);
    };
    const first = digits();
    let minval = first ?? 0;
    let maxval: number;
    if (this.src[this.pos] === ",") {
      this.pos++;
      maxval = digits() ?? MAX_LIMIT;
    } else if (first !== null) {
      maxval = minval;
    } else {
      maxval = MAX_LIMIT;
    }
    if (this.src[this.pos] === "\\") this.pos++;
    if (this.src[this.pos] !== "}")
      throw new RegexError(
        `E554: Syntax error in ${slash(this.magic === MAGIC_ALL)}{...}`,
      );
    if ((!reverse && minval > maxval) || (reverse && minval < maxval))
      [minval, maxval] = [maxval, minval];
    // Skip the "}" as a token, so the lexer is in step again.
    this.curchr = null;
    this.skipchr();
    return [minval, maxval];
  }

  /** Neovim's `regatom`. */
  private regatom(): Node {
    const tok = this.getchr();
    if (!tok.magic) {
      if (tok === END)
        throw new RegexError("E865: (NFA) Regexp end encountered prematurely");
      return { t: "char", c: tok.c };
    }
    switch (tok.c) {
      case "^":
        return { t: "bol" };
      case "$":
        return { t: "eol" };
      case "<":
        return { t: "bow" };
      case ">":
        return { t: "eow" };
      case "_": {
        const next = this.getchr();
        if (next.c === "^") return { t: "bol" };
        if (next.c === "$") return { t: "eol" };
        return this.unsupported(`\\_${next.c}`);
      }
      case ".":
        return { t: "any" };
      case "n":
        return this.unsupported("\\n");
      case "(":
        return this.reg("paren");
      case "|":
      case "&":
      case ")":
      case "=":
      case "?":
      case "+":
      case "@":
      case "{":
      case "*":
        throw new RegexError(`E866: (NFA regexp) Misplaced ${tok.c}`);
      case "~":
        throw new RegexError("E33: No previous substitute regular expression");
      case "z": {
        const next = this.getchr();
        if (next.c !== "s" && next.c !== "e")
          return this.unsupported(`\\z${next.c}`);
        // Neovim's `re_mult_next`.
        if (this.multiType(this.peekchr()) === 2)
          throw new RegexError(`E888: (NFA regexp) cannot repeat \\z${next.c}`);
        return { t: next.c === "s" ? "zs" : "ze" };
      }
      case "%": {
        const next = this.getchr();
        if (next.c === "(") return this.reg("npar");
        return this.unsupported(`\\%${next.c}`);
      }
      case "[":
        return this.collection();
    }
    if (tok.c >= "1" && tok.c <= "9") {
      const n = Number(tok.c);
      if (!this.closed.has(n))
        throw new RegexError("E65: Illegal back reference");
      return { t: "ref", n };
    }
    const test = BACKSLASH_CLASSES[tok.c];
    // Classes do not change with 'ignorecase'.
    if (test) return { t: "set", test: (ch) => test(ch) };
    return { t: "char", c: tok.c };
  }

  /**
   * `[...]`, after the `[`: Neovim's collection code in `regatom`. Without
   * a matching `]` the `[` is a literal character.
   */
  private collection(): Node {
    const close = skipAnyof(this.src, this.pos);
    if (this.src[close] !== "]") return { t: "char", c: "[" };
    const chars = new Set<string>();
    const tests: ((ch: string) => boolean)[] = [];
    let negate = false;
    let startc: number | null = null;
    const add = (ch: string): void => {
      chars.add(ch);
    };
    if (this.src[this.pos] === "^") {
      negate = true;
      this.pos++;
    }
    if (this.src[this.pos] === "]" || this.src[this.pos] === "-") {
      startc = codePoint(this.src[this.pos] ?? "");
      add(this.src[this.pos] ?? "");
      this.pos++;
    }
    while (this.pos < this.src.length && this.src[this.pos] !== "]") {
      const c = this.src[this.pos] ?? "";
      if (c === "-") {
        this.pos++;
        const next = this.src[this.pos] ?? "";
        if (
          next === "]" ||
          next === "" ||
          startc === null ||
          (next === "\\" && this.src[this.pos + 1] === "n")
        ) {
          add("-");
          startc = codePoint("-");
        } else {
          let end = this.charAt(this.pos);
          this.pos += end.length;
          if (end === "\\") {
            const esc = this.src[this.pos] ?? "";
            if ("]^-\\".includes(esc) && esc !== "") {
              end = esc;
              this.pos++;
            } else if ("rteb".includes(esc) && esc !== "") {
              end = backslashTrans(esc);
              this.pos++;
            }
          }
          const endc = codePoint(end);
          if (startc > endc)
            throw new RegexError("E944: Reverse range in character class");
          if ((startc > 0x7f || endc > 0x7f) && endc > startc + 256)
            throw new RegexError("E945: Range too large in character class");
          for (let cp = startc + 1; cp <= endc; cp++)
            add(String.fromCodePoint(cp));
          startc = null;
        }
      } else if (
        c === "\\" &&
        "]^-n\\rtebdoxuU".includes(this.src[this.pos + 1] ?? "~")
      ) {
        const esc = this.src[this.pos + 1] ?? "";
        if (esc === "n" || "doxuU".includes(esc))
          this.unsupported(`[\\${esc}]`);
        this.pos += 2;
        const ch = backslashTrans(esc);
        startc = codePoint(ch);
        add(ch);
      } else if (c === "[") {
        const m = /^\[:([a-z]+):\]/.exec(this.src.slice(this.pos));
        const test = m ? CHAR_CLASSES[m[1] ?? ""] : undefined;
        if (m && test) {
          tests.push(test);
          this.pos += m[0].length;
          startc = null;
        } else if (/^\[[=.]/.test(this.src.slice(this.pos))) {
          this.unsupported("[[= =]] and [[. .]]");
        } else {
          startc = codePoint("[");
          add("[");
          this.pos++;
        }
      } else {
        const ch = this.charAt(this.pos);
        startc = codePoint(ch);
        add(ch);
        this.pos += ch.length;
      }
    }
    // Skip the "]" as a token, so the lexer is in step again.
    this.curchr = null;
    this.skipchr();
    // With 'ignorecase' the characters and ranges match either case, but
    // `[:upper:]` and the like do not.
    const folded = new Set([...chars].map(fold));
    return {
      t: "set",
      test: (ch, ic) =>
        (chars.has(ch) ||
          (ic && folded.has(fold(ch))) ||
          tests.some((test) => test(ch))) !== negate,
    };
  }
}

/**
 * Neovim's `skip_anyof`: where the `]` that ends the collection starting at
 * `from` (just after its `[`) is, or the end of `src` when there is none.
 */
export function skipAnyof(src: string, from: number): number {
  let p = from;
  const charLength = (i: number): number =>
    (src.codePointAt(i) ?? 0) > 0xffff ? 2 : 1;
  if (src[p] === "^") p++;
  if (src[p] === "]" || src[p] === "-") p++;
  while (p < src.length && src[p] !== "]") {
    if (src[p] === "-") {
      p++;
      if (p < src.length && src[p] !== "]") p += charLength(p);
    } else if (
      src[p] === "\\" &&
      ("]^-n\\".includes(src[p + 1] ?? "~") || ABBR.has(src[p + 1] ?? "~"))
    ) {
      p += 2;
    } else if (src[p] === "[") {
      const m = /^\[(:[a-z]+:|=.=|\..\.)\]/.exec(src.slice(p));
      p += m ? m[0].length : 1;
    } else {
      p += charLength(p);
    }
  }
  return p;
}

/** Neovim's `pat_has_uppercase`, for 'smartcase' (with 'magic' on). */
function hasUppercase(pattern: string): boolean {
  let p = 0;
  while (p < pattern.length) {
    const c = pattern[p] ?? "";
    const next = pattern[p + 1] ?? "";
    if (c === "\\") {
      // Skip "\_X" and "\%X", and any other escaped character.
      if ((next === "_" || next === "%") && p + 2 < pattern.length) p += 3;
      else p += next === "" ? 1 : 2;
      continue;
    }
    const ch = String.fromCodePoint(pattern.codePointAt(p) ?? 0);
    if (ch !== ch.toLowerCase() && ch === ch.toUpperCase()) return true;
    p += ch.length;
  }
  return false;
}

/**
 * The longest run of literal characters a match has to hold (Neovim's
 * `regmust`), so lines without it are passed over quickly.
 */
function mustHold(node: Node): string {
  let longest = "";
  let run = "";
  for (const item of node.t === "seq" ? node.items : [node]) {
    run = item.t === "char" ? run + item.c : "";
    if (run.length > longest.length) longest = run;
  }
  return longest;
}

/** Compiles `pattern`, or gives the error message Neovim would show. */
export function compileRegex(
  pattern: string,
  options: RegexOptions = {},
): RegexResult {
  const parser = new Parser(pattern, options.magic ?? true);
  try {
    const node = parser.reg("none");
    let ignoreCase = options.ignorecase ?? false;
    if (ignoreCase && options.smartcase && hasUppercase(pattern))
      ignoreCase = false;
    if (parser.ignoreCase !== null) ignoreCase = parser.ignoreCase;
    return {
      ok: true,
      regex: {
        source: pattern,
        node,
        ignoreCase,
        groups: parser.groups,
        must: ignoreCase ? "" : mustHold(node),
      },
    };
  } catch (e) {
    if (e instanceof RegexError) return { ok: false, error: e.message };
    throw e;
  }
}

/** A match: its text is `line.slice(start, end)`. */
export interface RegexMatch {
  readonly start: number;
  readonly end: number;
  /** The text of `\1` to `\9`, empty for a group that did not match. */
  readonly groups: readonly string[];
}

/** Neovim's `utf_fold`, for comparing without case. */
function fold(ch: string): string {
  const lower = ch.toLowerCase();
  return lower.length === ch.length ? lower : ch;
}

interface MatchState {
  readonly line: string;
  readonly ic: boolean;
  starts: number[];
  ends: number[];
  zs: number | null;
  ze: number | null;
}

type Cont = (pos: number) => boolean;

/**
 * Length of the character at `pos`, with what combines with it, as
 * Neovim's matcher steps over it (`utfc_ptr2len`).
 */
function charLen(line: string, pos: number): number {
  return nextCol(line, pos) - pos;
}

/** The first code point of the character at `pos`, which is what is compared. */
function charAtPos(line: string, pos: number): string {
  const cp = line.codePointAt(pos);
  return cp === undefined ? "" : String.fromCodePoint(cp);
}

/** The class of the character before `pos` (Neovim's `reg_prev_class`). */
function prevClass(line: string, pos: number): number {
  if (pos === 0) return -1;
  return charClass(charAtPos(line, prevCol(line, pos)));
}

function matchNode(node: Node, pos: number, st: MatchState, k: Cont): boolean {
  const line = st.line;
  switch (node.t) {
    case "char": {
      if (pos >= line.length) return false;
      const ch = charAtPos(line, pos);
      const same = st.ic ? fold(ch) === fold(node.c) : ch === node.c;
      return same && k(pos + charLen(line, pos));
    }
    case "set": {
      if (pos >= line.length) return false;
      const ch = charAtPos(line, pos);
      return node.test(ch, st.ic) && k(pos + charLen(line, pos));
    }
    case "any":
      return pos < line.length && k(pos + charLen(line, pos));
    case "bol":
      return pos === 0 && k(pos);
    case "eol":
      return pos === line.length && k(pos);
    case "bow": {
      if (pos >= line.length) return false;
      const cls = charClass(charAtPos(line, pos));
      return cls > 1 && prevClass(line, pos) !== cls && k(pos);
    }
    case "eow": {
      if (pos === 0) return false;
      const cls = pos < line.length ? charClass(charAtPos(line, pos)) : 0;
      const prev = prevClass(line, pos);
      return cls !== prev && prev !== 0 && prev !== 1 && k(pos);
    }
    case "zs": {
      const saved = st.zs;
      st.zs = pos;
      if (k(pos)) return true;
      st.zs = saved;
      return false;
    }
    case "ze": {
      const saved = st.ze;
      st.ze = pos;
      if (k(pos)) return true;
      st.ze = saved;
      return false;
    }
    case "group": {
      const n = node.n;
      if (n === null) return matchNode(node.body, pos, st, k);
      const oldStart = st.starts[n] ?? -1;
      const oldEnd = st.ends[n] ?? -1;
      const ok = matchNode(node.body, pos, st, (end) => {
        const innerStart = st.starts[n] ?? -1;
        const innerEnd = st.ends[n] ?? -1;
        st.starts[n] = pos;
        st.ends[n] = end;
        if (k(end)) return true;
        st.starts[n] = innerStart;
        st.ends[n] = innerEnd;
        return false;
      });
      if (!ok) {
        st.starts[n] = oldStart;
        st.ends[n] = oldEnd;
      }
      return ok;
    }
    case "ref": {
      const start = st.starts[node.n] ?? -1;
      const end = st.ends[node.n] ?? -1;
      // A group that did not match matches the empty string.
      if (start < 0 || end < 0) return k(pos);
      const text = line.slice(start, end);
      const here = line.slice(pos, pos + text.length);
      const same = st.ic
        ? Array.from(here).map(fold).join("") ===
          Array.from(text).map(fold).join("")
        : here === text;
      return here.length === text.length && same && k(pos + text.length);
    }
    case "alt":
      return node.branches.some((branch) => matchNode(branch, pos, st, k));
    case "seq": {
      const run = (i: number, p: number): boolean =>
        i === node.items.length
          ? k(p)
          : matchNode(node.items[i] as Node, p, st, (q) => run(i + 1, q));
      return run(0, pos);
    }
    case "repeat": {
      const { body, min, max, lazy } = node;
      const iterate = (count: number, p: number): boolean => {
        const more = (): boolean =>
          count < max &&
          matchNode(body, p, st, (q) =>
            // Another empty match would loop forever, so after one the
            // repeat ends, as Neovim's NFA does not add a state twice.
            q === p && count + 1 >= min ? k(q) : iterate(count + 1, q),
          );
        if (lazy) return (count >= min && k(p)) || more();
        return more() || (count >= min && k(p));
      };
      return iterate(0, pos);
    }
  }
}

/** Tries a match that starts exactly at `pos` (Neovim's `regtry`). */
function tryAt(regex: Regex, line: string, pos: number): RegexMatch | null {
  const st: MatchState = {
    line,
    ic: regex.ignoreCase,
    starts: [],
    ends: [],
    zs: null,
    ze: null,
  };
  let end = -1;
  const ok = matchNode(regex.node, pos, st, (p) => {
    end = p;
    return true;
  });
  if (!ok) return null;
  const groups: string[] = [];
  for (let n = 1; n <= 9; n++) {
    const s = st.starts[n] ?? -1;
    const e = st.ends[n] ?? -1;
    groups.push(s >= 0 && e >= s ? line.slice(s, e) : "");
  }
  const start = st.zs ?? pos;
  const stop = st.ze ?? end;
  return { start, end: Math.max(stop, start), groups };
}

/** Text in which every character is one code unit and none combine. */
const PLAIN = /^[\t -~]*$/;

/**
 * The first match in `line` tried from column `from` on (Neovim's
 * `vim_regexec_multi` for one line). With `\zs` its start may be further
 * on than where the match was tried.
 */
export function execRegex(
  regex: Regex,
  line: string,
  from = 0,
): RegexMatch | null {
  // Only in plain text: elsewhere a combining character can split the run.
  if (!line.includes(regex.must, from) && PLAIN.test(line)) return null;
  for (
    let pos = from;
    pos <= line.length;
    pos += pos < line.length ? charLen(line, pos) : 1
  ) {
    const match = tryAt(regex, line, pos);
    if (match) return match;
  }
  return null;
}
