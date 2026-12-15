/** Buffers the differential tests run against, chosen to hit edge cases. */
export const TEXTS: Readonly<Record<string, readonly string[]>> = {
  go: [
    "package main",
    "",
    'import "fmt"',
    "",
    "// greet prints a greeting.",
    "func greet(name string) {",
    '\tif name == "" {',
    '\t\tname = "world"',
    "\t}",
    '\tfmt.Printf("hello, %s!\\n", name)',
    "}",
  ],
  prose: [
    "The quick brown fox jumps over the lazy dog. It barked!  Then it ran away.",
    '"Really?" she asked. (Nobody knew.) Fine...',
    "",
    "",
    "A second paragraph starts here.  It has two sentences.",
    "Mr. Smith went to Washington. The end",
  ],
  c: [
    "#include <stdio.h>",
    "#ifdef DEBUG",
    "/* debug build */",
    "int x = (a[1] + b[2]) * f({3});",
    "#elif defined(TEST)",
    'char *s = "(not a paren";',
    "#else",
    "int x = 0; /* zero",
    "   still a comment */",
    "#endif",
  ],
  rust: [
    "fn main() {",
    "    let v: Vec<i32> = vec![1, 2, 3];",
    "    for x in v.iter() {",
    '        println!("{}", x);',
    "    }",
    "",
    "    // trailing   ",
    "}",
  ],
  unicode: [
    "café olé naïve",
    "日本語のテキスト、です。",
    "emoji 🎉 party 👍🏽 ok",
    "    indented with spaces",
    "\ttab\tseparated\tvalues",
    "x",
  ],
  blank: ["", "   ", "\t", "word", "", "  two words  "],
  single: ["one line with words, punctuation; and more."],
  nroff: [".PP", "Text in a paragraph.", ".SH NAME", "more text", ".", "last"],
};

export type TextName = keyof typeof TEXTS;

export function text(name: string): readonly string[] {
  const lines = TEXTS[name];
  if (!lines) throw new Error(`No text named ${name}`);
  return lines;
}
