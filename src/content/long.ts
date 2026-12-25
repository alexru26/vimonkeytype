/**
 * Long texts: whole hand-written files and longer prose, for the groups that
 * need a text taller than the window (screen motions and scrolling). When
 * those are selected, the tasks of every other selected group are on these
 * texts too; otherwise all tasks are on the short snippets of `corpus.ts`.
 *
 * Rules, checked by tests: printable ASCII only, no tabs, no trailing
 * blanks, at most 72 columns, and 40 to 100 lines.
 */
import { MAX_COLUMNS, type Snippet } from "./corpus";

export { MAX_COLUMNS };
export const MIN_LONG_LINES = 40;
export const MAX_LONG_LINES = 100;

/** Splits a template literal into lines, dropping the first and last newline. */
function text(source: string): readonly string[] {
  return source.replace(/^\n/, "").replace(/\n$/, "").split("\n");
}

export const LONG_CORPUS: readonly Snippet[] = [
  {
    id: "long-ts-queue",
    kind: "code",
    language: "typescript",
    lines: text(`
/**
 * A small job queue: jobs run one at a time, in the order they were
 * added, and each can be retried a few times before it fails for good.
 */
export interface Job<T> {
  readonly id: string;
  readonly run: () => Promise<T>;
  attempts: number;
}

export interface QueueOptions {
  /** How many times a job may fail before it is given up on. */
  readonly retries: number;
  /** Milliseconds to wait before a failed job runs again. */
  readonly backoff: number;
}

const DEFAULTS: QueueOptions = { retries: 3, backoff: 250 };

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class JobQueue<T> {
  private readonly jobs: Job<T>[] = [];
  private readonly results = new Map<string, T>();
  private readonly failures = new Map<string, unknown>();
  private running = false;

  constructor(private readonly options: QueueOptions = DEFAULTS) {}

  add(id: string, run: () => Promise<T>): void {
    this.jobs.push({ id, run, attempts: 0 });
    if (!this.running) void this.drain();
  }

  get pending(): number {
    return this.jobs.length;
  }

  result(id: string): T | undefined {
    return this.results.get(id);
  }

  failure(id: string): unknown {
    return this.failures.get(id);
  }

  private async drain(): Promise<void> {
    this.running = true;
    while (this.jobs.length > 0) {
      const job = this.jobs.shift();
      if (job === undefined) break;
      await this.attempt(job);
    }
    this.running = false;
  }

  private async attempt(job: Job<T>): Promise<void> {
    for (;;) {
      job.attempts += 1;
      try {
        this.results.set(job.id, await job.run());
        return;
      } catch (error) {
        if (job.attempts > this.options.retries) {
          this.failures.set(job.id, error);
          return;
        }
        await sleep(this.options.backoff * job.attempts);
      }
    }
  }
}
`),
  },
  {
    id: "long-py-library",
    kind: "code",
    language: "python",
    lines: text(`
"""A lending library: books, members and the loans between them."""

from dataclasses import dataclass, field
from datetime import date, timedelta

LOAN_DAYS = 21
DAILY_FINE = 0.25
MAX_LOANS = 5


@dataclass
class Book:
    isbn: str
    title: str
    author: str
    copies: int = 1


@dataclass
class Member:
    card: str
    name: str
    loans: list = field(default_factory=list)

    def can_borrow(self):
        return len(self.loans) < MAX_LOANS


@dataclass
class Loan:
    book: Book
    member: Member
    due: date

    def fine(self, today):
        late = (today - self.due).days
        return round(max(late, 0) * DAILY_FINE, 2)


class Library:
    def __init__(self):
        self.books = {}
        self.members = {}

    def add_book(self, book):
        known = self.books.get(book.isbn)
        if known:
            known.copies += book.copies
        else:
            self.books[book.isbn] = book

    def join(self, member):
        self.members[member.card] = member

    def available(self, isbn):
        book = self.books[isbn]
        lent = sum(
            1
            for member in self.members.values()
            for loan in member.loans
            if loan.book.isbn == isbn
        )
        return book.copies - lent

    def lend(self, isbn, card, today):
        member = self.members[card]
        if not member.can_borrow():
            raise ValueError(f"{member.name} has too many books")
        if self.available(isbn) < 1:
            raise ValueError("no copies left")
        due = today + timedelta(LOAN_DAYS)
        loan = Loan(self.books[isbn], member, due)
        member.loans.append(loan)
        return loan

    def give_back(self, isbn, card, today):
        member = self.members[card]
        for loan in member.loans:
            if loan.book.isbn == isbn:
                member.loans.remove(loan)
                return loan.fine(today)
        raise KeyError(isbn)

    def overdue(self, today):
        return [
            loan
            for member in self.members.values()
            for loan in member.loans
            if loan.due < today
        ]
`),
  },
  {
    id: "long-rust-grid",
    kind: "code",
    language: "rust",
    lines: text(`
//! A grid of cells for a game of life, with wrapping edges.

use std::fmt;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Cell {
    Dead,
    Alive,
}

pub struct Grid {
    width: usize,
    height: usize,
    cells: Vec<Cell>,
}

impl Grid {
    pub fn new(width: usize, height: usize) -> Self {
        Grid {
            width,
            height,
            cells: vec![Cell::Dead; width * height],
        }
    }

    fn index(&self, row: usize, col: usize) -> usize {
        (row % self.height) * self.width + (col % self.width)
    }

    pub fn get(&self, row: usize, col: usize) -> Cell {
        self.cells[self.index(row, col)]
    }

    pub fn set(&mut self, row: usize, col: usize, cell: Cell) {
        let i = self.index(row, col);
        self.cells[i] = cell;
    }

    fn neighbours(&self, row: usize, col: usize) -> usize {
        let mut count = 0;
        for dr in [self.height - 1, 0, 1] {
            for dc in [self.width - 1, 0, 1] {
                if dr == 0 && dc == 0 {
                    continue;
                }
                if self.get(row + dr, col + dc) == Cell::Alive {
                    count += 1;
                }
            }
        }
        count
    }

    pub fn step(&self) -> Grid {
        let mut next = Grid::new(self.width, self.height);
        for row in 0..self.height {
            for col in 0..self.width {
                let alive = self.get(row, col) == Cell::Alive;
                let cell = match (alive, self.neighbours(row, col)) {
                    (true, 2) | (true, 3) | (false, 3) => Cell::Alive,
                    _ => Cell::Dead,
                };
                next.set(row, col, cell);
            }
        }
        next
    }
}

impl fmt::Display for Grid {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        for row in 0..self.height {
            for col in 0..self.width {
                let c = match self.get(row, col) {
                    Cell::Alive => '#',
                    Cell::Dead => '.',
                };
                write!(f, "{}", c)?;
            }
            writeln!(f)?;
        }
        Ok(())
    }
}
`),
  },
  {
    id: "long-c-ring",
    kind: "code",
    language: "c",
    lines: text(`
/* A fixed-size ring buffer of bytes, for a serial port driver. */

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>

#define RING_SIZE 256

struct ring {
    uint8_t data[RING_SIZE];
    size_t head; /* next slot to write */
    size_t tail; /* next slot to read */
    size_t count;
};

void ring_init(struct ring *r)
{
    memset(r, 0, sizeof(*r));
}

bool ring_empty(const struct ring *r)
{
    return r->count == 0;
}

bool ring_full(const struct ring *r)
{
    return r->count == RING_SIZE;
}

size_t ring_space(const struct ring *r)
{
    return RING_SIZE - r->count;
}

bool ring_put(struct ring *r, uint8_t byte)
{
    if (ring_full(r))
        return false;
    r->data[r->head] = byte;
    r->head = (r->head + 1) % RING_SIZE;
    r->count++;
    return true;
}

bool ring_get(struct ring *r, uint8_t *byte)
{
    if (ring_empty(r))
        return false;
    *byte = r->data[r->tail];
    r->tail = (r->tail + 1) % RING_SIZE;
    r->count--;
    return true;
}

/* Copies up to len bytes out; returns how many were copied. */
size_t ring_read(struct ring *r, uint8_t *out, size_t len)
{
    size_t n = 0;
    while (n < len && ring_get(r, &out[n]))
        n++;
    return n;
}

/* Copies bytes in until the ring is full; returns how many fit. */
size_t ring_write(struct ring *r, const uint8_t *in, size_t len)
{
    size_t n = 0;
    while (n < len && ring_put(r, in[n]))
        n++;
    return n;
}

/* Looks at the next byte without taking it. */
bool ring_peek(const struct ring *r, uint8_t *byte)
{
    if (ring_empty(r))
        return false;
    *byte = r->data[r->tail];
    return true;
}
`),
  },
  {
    id: "long-go-cache",
    kind: "code",
    language: "go",
    lines: text(`
// Package cache keeps recently used values and drops the oldest ones
// once it holds too many.
package cache

import (
    "container/list"
    "sync"
)

type entry struct {
    key   string
    value []byte
}

// LRU is a least recently used cache, safe to use from many goroutines.
type LRU struct {
    mu       sync.Mutex
    capacity int
    order    *list.List
    items    map[string]*list.Element
    hits     int
    misses   int
}

// New makes a cache that holds at most capacity values.
func New(capacity int) *LRU {
    return &LRU{
        capacity: capacity,
        order:    list.New(),
        items:    make(map[string]*list.Element),
    }
}

// Get returns the value for key, and whether it was there.
func (c *LRU) Get(key string) ([]byte, bool) {
    c.mu.Lock()
    defer c.mu.Unlock()
    el, ok := c.items[key]
    if !ok {
        c.misses++
        return nil, false
    }
    c.hits++
    c.order.MoveToFront(el)
    return el.Value.(*entry).value, true
}

// Put stores value under key, dropping the oldest value when full.
func (c *LRU) Put(key string, value []byte) {
    c.mu.Lock()
    defer c.mu.Unlock()
    if el, ok := c.items[key]; ok {
        el.Value.(*entry).value = value
        c.order.MoveToFront(el)
        return
    }
    c.items[key] = c.order.PushFront(&entry{key, value})
    if c.order.Len() > c.capacity {
        oldest := c.order.Back()
        c.order.Remove(oldest)
        delete(c.items, oldest.Value.(*entry).key)
    }
}

// Stats reports how many lookups found a value and how many did not.
func (c *LRU) Stats() (hits, misses int) {
    c.mu.Lock()
    defer c.mu.Unlock()
    return c.hits, c.misses
}
`),
  },
  {
    id: "long-prose-lighthouse",
    kind: "prose",
    language: "english",
    lines: text(`
The lighthouse stood at the end of a long spit of grey stones, and for
most of the year the only way to reach it was on foot, at low tide,
with one eye on the water. The keeper had lived there for eleven
winters. He kept a log of every ship he saw, every storm, and every
gull that took a liking to the railing outside his kitchen window.

In the mornings he climbed the hundred and twelve steps to the lamp
room. He wiped the great lens with a soft cloth, checked the wick and
the oil, and wound the clockwork that turned the light. The work took
an hour if nothing was wrong. It was rarely less than two.

The village on the mainland sent a boat once a fortnight with flour,
lamp oil, letters and news. The boatman, a quiet woman named Edda,
never stayed longer than it took to unload. She did not like the way
the tower hummed when the wind came from the north. She said it sounded
like someone trying to remember a song.

One autumn the boat did not come. The keeper waited three days, then
four. On the fifth day he saw it, far out, drifting with its sail torn
and no one at the tiller. He rang the bell until his arms ached, and
then he did the only other thing he could. He lit the lamp in the
middle of the afternoon and turned it toward the boat.

Nobody in the village could say afterwards who had seen the light
first. A fisherman said it was his son. The baker said it was her
mother, who could not sleep and had been standing at the window. But
by evening six boats had gone out, and by midnight they came back with
Edda wrapped in a blanket, cold and furious and very much alive.

She brought the flour herself the next time, and the oil, and a letter
from the harbour master thanking the keeper for his quick thinking. She
also stayed for supper. When the wind came from the north and the tower
began to hum, she listened for a long while without saying anything.

"It is not a song," she said at last. "It is a door that someone left
open." The keeper laughed, because he had thought the same thing for
eleven winters and never once said it out loud.

After that the boat came every week instead of every fortnight, and
nobody in the village asked why. The keeper added a new column to his
log, between the ships and the storms. He wrote a name in it most
Thursdays, and on the other days he left it blank and waited.
`),
  },
];
