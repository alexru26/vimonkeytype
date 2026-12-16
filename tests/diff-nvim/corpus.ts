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
  html: [
    '<div class="box">',
    "  <p>Hello <b>bold</b> world</p>",
    "  <ul>",
    "    <li>one</li>",
    '    <li><a href="x>y">two</a></li>',
    "  </ul>",
    "  <br>",
    '  <img src="a.png"/>',
    "</div>",
  ],
  js: [
    "const msg = `hi ${name}`;",
    'let s = \'it\\\'s\' + "say \\"hi\\"";',
    "foo(bar, [1, 2], { a: 'b' });",
    "  if (x < y && f(g(1))) {",
    "    return <T,>(v: T) => v;",
    "  }",
  ],
  numbers: [
    "x = 0x1f + 0b101 - 007;",
    "count: -5, total=42",
    "max 18446744073709551615 big",
    "id-12 abc FF 0xFF 0Xab",
    "no digits here",
    "  * 99 bottles",
  ],
};

export type TextName = keyof typeof TEXTS;

export function text(name: string): readonly string[] {
  const lines = TEXTS[name];
  if (!lines) throw new Error(`No text named ${name}`);
  return lines;
}
