/**
 * The short texts: hand-written code snippets and public-domain prose. The
 * ones that scroll are in `long.ts`. M8 grows the corpus and adds generated
 * variations and user text.
 *
 * Rules, checked by tests: printable ASCII only (every character can be
 * typed as an `f` argument), no tabs, no trailing blanks, at most 72
 * columns, and 8 to 16 lines, so a text fits the editor without scrolling.
 */

/** The size of the largest of these texts, which the editor shows whole. */
export const MAX_COLUMNS = 72;
export const MAX_LINES = 16;

export type SnippetKind = "code" | "prose";

export interface Snippet {
  readonly id: string;
  readonly kind: SnippetKind;
  /** The code language, or "english" for prose. */
  readonly language: string;
  readonly lines: readonly string[];
}

/** Splits a template literal into lines, dropping the first and last newline. */
function text(source: string): readonly string[] {
  return source.replace(/^\n/, "").replace(/\n$/, "").split("\n");
}

export const CORPUS: readonly Snippet[] = [
  {
    id: "ts-debounce",
    kind: "code",
    language: "typescript",
    lines: text(`
/**
 * Calls fn once the calls stop for wait milliseconds.
 */
export function debounce<T extends unknown[]>(
  fn: (...args: T) => void,
  wait: number,
): (...args: T) => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return (...args: T) => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      fn(...args);
    }, wait);
  };
}
`),
  },
  {
    id: "js-cart",
    kind: "code",
    language: "javascript",
    lines: text(`
const TAX_RATE = 0.08;

function subtotal(items) {
  return items.reduce((sum, item) => sum + item.price * item.qty, 0);
}

function total(items, coupon = null) {
  let amount = subtotal(items);
  if (coupon && coupon.percent > 0) {
    amount -= amount * (coupon.percent / 100);
  }
  return Math.round(amount * (1 + TAX_RATE) * 100) / 100;
}

const cart = [{ name: "tea", price: 4.5, qty: 2 }];
console.log(total(cart, { percent: 10 }));
`),
  },
  {
    id: "ts-queue",
    kind: "code",
    language: "typescript",
    lines: text(`
export class Queue<T> {
  private items: T[] = [];
  private head = 0;

  get size(): number {
    return this.items.length - this.head;
  }

  push(item: T): void {
    this.items.push(item);
  }

  shift(): T | undefined {
    return this.size > 0 ? this.items[this.head++] : undefined;
  }
}
`),
  },
  {
    id: "py-words",
    kind: "code",
    language: "python",
    lines: text(`
import re
from collections import Counter


def top_words(text: str, count: int = 3) -> list[tuple[str, int]]:
    """Return the most common words, longest first on ties."""
    words = re.findall(r"[a-z']+", text.lower())
    counts = Counter(w for w in words if len(w) > 2)
    ranked = sorted(counts.items(), key=lambda p: (-p[1], -len(p[0])))
    return ranked[:count]


if __name__ == "__main__":
    sample = "the cat sat on the mat, and the cat napped."
    for word, n in top_words(sample):
        print(f"{word:>8} {n}")
`),
  },
  {
    id: "py-retry",
    kind: "code",
    language: "python",
    lines: text(`
import time
from functools import wraps


def retry(fn, times=3, delay=0.5):
    """Call fn again on OSError, waiting a little longer each time."""
    @wraps(fn)
    def wrapper(*args, **kwargs):
        for attempt in range(1, times):
            try:
                return fn(*args, **kwargs)
            except OSError:
                time.sleep(delay * attempt)
        return fn(*args, **kwargs)

    return wrapper
`),
  },
  {
    id: "rust-stack",
    kind: "code",
    language: "rust",
    lines: text(`
#[derive(Debug, Default)]
pub struct Stack<T> {
    items: Vec<T>,
}

impl<T> Stack<T> {
    pub fn push(&mut self, item: T) {
        self.items.push(item);
    }

    pub fn pop(&mut self) -> Option<T> {
        self.items.pop()
    }
}
`),
  },
  {
    id: "rust-parse",
    kind: "code",
    language: "rust",
    lines: text(`
use std::collections::HashMap;

fn parse_pairs(input: &str) -> HashMap<String, i64> {
    let mut map = HashMap::new();
    for line in input.lines().map(str::trim) {
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some((key, value)) = line.split_once('=') {
            if let Ok(n) = value.trim().parse::<i64>() {
                map.insert(key.trim().to_string(), n);
            }
        }
    }
    map
}
`),
  },
  {
    id: "c-reverse",
    kind: "code",
    language: "c",
    lines: text(`
#include <stdio.h>
#include <string.h>

static char *reverse(char *s) {
    for (size_t i = 0, len = strlen(s); i < len / 2; i++) {
        char tmp = s[i];
        s[i] = s[len - 1 - i];
        s[len - 1 - i] = tmp;
    }
    return s;
}

int main(void) {
    char word[] = "stressed";
    puts(reverse(word));
}
`),
  },
  {
    id: "cpp-average",
    kind: "code",
    language: "cpp",
    lines: text(`
#include <numeric>
#include <optional>
#include <vector>

// The mean of the values, or nothing for an empty list.
std::optional<double> average(const std::vector<double>& values) {
    if (values.empty()) return std::nullopt;
    double sum = std::accumulate(values.begin(), values.end(), 0.0);
    return sum / static_cast<double>(values.size());
}

int main() {
    std::vector<double> scores{91.5, 78.0, 88.25};
    auto mean = average(scores);
    return mean ? 0 : 1;
}
`),
  },
  {
    id: "html-signup",
    kind: "code",
    language: "html",
    lines: text(`
<form class="signup" action="/join" method="post">
  <h2>Join the club</h2>
  <label for="name">Name</label>
  <input id="name" name="name" type="text" required>
  <label for="email">Email</label>
  <input id="email" name="email" type="email">
  <p class="note">We send <em>one</em> letter a month.</p>
  <button type="submit">Sign up</button>
</form>
`),
  },
  {
    id: "jsx-card",
    kind: "code",
    language: "jsx",
    lines: text(`
export function Card({ title, items, onOpen }) {
  return (
    <section className="card">
      <h3 onClick={() => onOpen(title)}>{title}</h3>
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <span className="name">{item.name}</span>
            <b>{item.count}</b>
          </li>
        ))}
      </ul>
    </section>
  );
}
`),
  },
  {
    id: "prose-moby-dick",
    kind: "prose",
    language: "english",
    lines: text(`
Call me Ishmael. Some years ago - never mind how long precisely -
having little or no money in my purse, and nothing particular to
interest me on shore, I thought I would sail about a little and see
the watery part of the world. It is a way I have of driving off the
spleen, and regulating the circulation.

Whenever I find myself growing grim about the mouth; whenever it is
a damp, drizzly November in my soul; whenever I find myself
involuntarily pausing before coffin warehouses, and bringing up the
rear of every funeral I meet; then, I account it high time to get to
sea as soon as I can. This is my substitute for pistol and ball.

There is nothing surprising in this. If they but knew it, almost all
men in their degree, some time or other, cherish very nearly the
same feelings towards the ocean with me.
`),
  },
  {
    id: "prose-pride",
    kind: "prose",
    language: "english",
    lines: text(`
It is a truth universally acknowledged, that a single man in
possession of a good fortune, must be in want of a wife.

However little known the feelings or views of such a man may be on
his first entering a neighbourhood, this truth is so well fixed in
the minds of the surrounding families, that he is considered the
rightful property of some one or other of their daughters.

"My dear Mr. Bennet," said his lady to him one day, "have you heard
that Netherfield Park is let at last?"

Mr. Bennet replied that he had not.

"But it is," returned she; "for Mrs. Long has just been here, and
she told me all about it."
`),
  },
  {
    id: "prose-alice",
    kind: "prose",
    language: "english",
    lines: text(`
Alice was beginning to get very tired of sitting by her sister on
the bank, and of having nothing to do: once or twice she had peeped
into the book her sister was reading, but it had no pictures or
conversations in it, "and what is the use of a book," thought Alice,
"without pictures or conversations?"

So she was considering in her own mind (as well as she could, for
the hot day made her feel very sleepy and stupid), whether the
pleasure of making a daisy-chain would be worth the trouble of
getting up and picking the daisies, when suddenly a White Rabbit
with pink eyes ran close by her.

There was nothing so very remarkable in that; nor did Alice think it
so very much out of the way to hear the Rabbit say to itself, "Oh
dear! Oh dear! I shall be late!"
`),
  },
  {
    id: "prose-two-cities",
    kind: "prose",
    language: "english",
    lines: text(`
It was the best of times, it was the worst of times, it was the age
of wisdom, it was the age of foolishness, it was the epoch of belief,
it was the epoch of incredulity, it was the season of Light, it was
the season of Darkness, it was the spring of hope, it was the winter
of despair.

We had everything before us, we had nothing before us, we were all
going direct to Heaven, we were all going direct the other way. In
short, the period was so far like the present period, that some of
its noisiest authorities insisted on its being received, for good or
for evil, in the superlative degree of comparison only.
`),
  },
];

/**
 * The 'commentstring' Neovim's filetype plugins set for each language, which
 * `gc` comments with. Prose gets a shell-style one, so it can be commented
 * too.
 */
const COMMENTSTRINGS: Readonly<Record<string, string>> = {
  c: "/* %s */",
  cpp: "// %s",
  go: "// %s",
  html: "<!-- %s -->",
  javascript: "// %s",
  jsx: "// %s",
  python: "# %s",
  rust: "// %s",
  typescript: "// %s",
  english: "# %s",
};

export function commentstring(language: string): string {
  return COMMENTSTRINGS[language] ?? "";
}

/** What a text offers, for picking one that suits the selected skills. */
export interface TextFeatures {
  /** Bracket pairs for `%`. */
  readonly brackets: boolean;
  /** Blank-line separated paragraphs for `{` and `}`. */
  readonly paragraphs: boolean;
  /** Several sentences for `(` and `)`. */
  readonly sentences: boolean;
  /** Quoted strings for the quote objects. */
  readonly quotes: boolean;
  /** Markup tags for `it` and `at`. */
  readonly tags: boolean;
  /** Numbers for `<C-a>` and `<C-x>`. */
  readonly numbers: boolean;
}

export function features(lines: readonly string[]): TextFeatures {
  const joined = lines.join("\n");
  const blocks = joined.split(/\n\s*\n/).filter((b) => b.trim() !== "");
  return {
    brackets: /[()[\]{}]/.test(joined),
    paragraphs: blocks.length >= 2,
    sentences: (joined.match(/[.!?]["')\]]*(\s|$)/g) ?? []).length >= 3,
    quotes: lines.some((line) => /(["'`]).*?\1/.test(line)),
    tags: /<([A-Za-z][\w-]*)[^<>]*>[^]*?<\/\1>/.test(joined),
    numbers: /\d/.test(joined),
  };
}
