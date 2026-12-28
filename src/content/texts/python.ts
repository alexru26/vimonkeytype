/** Python texts. */
import { text, texts } from "./text";

export const PYTHON = texts("code", [
  {
    id: "py-words",
    language: "python",
    lines: text`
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
`,
    words: [
      "words / terms / tokens",
      "top_words / most_used / favorites",
      "ranked / ordered / best",
      "cat mat / dog rug / hen nest",
      "3 / 5 / 10",
    ],
    orders: [["‹import re›\n‹from collections import Counter›"]],
  },
  {
    id: "py-retry",
    language: "python",
    lines: text`
import time
from functools import wraps


def retry(fn, times=3, delay=0.5):
    """Call fn again on OSError, waiting longer each time."""
    @wraps(fn)
    def wrapper(*args, **kwargs):
        for attempt in range(1, times):
            try:
                return fn(*args, **kwargs)
            except OSError:
                time.sleep(delay * attempt)
        return fn(*args, **kwargs)

    return wrapper
`,
    words: [
      "retry / persist / insist",
      "times 3 / tries 5 / limit 4",
      "delay 0.5 / pause 0.2 / wait 1.5",
      "wrapper / inner / guarded",
      "OSError / TimeoutError / EOFError",
    ],
    orders: [
      ["‹import time›\n‹from functools import wraps›"],
      ["fn, ‹times=3›, ‹delay=0.5›"],
    ],
  },
  {
    id: "py-temperature",
    language: "python",
    lines: text`
READINGS = {"mon": 18.5, "tue": 21.0, "wed": 19.5, "thu": 23.5}


def to_fahrenheit(celsius):
    return celsius * 9 / 5 + 32


def warmest(readings):
    """Return the day with the highest reading, and that reading."""
    return max(readings.items(), key=lambda pair: pair[1])


day, celsius = warmest(READINGS)
print(f"{day}: {to_fahrenheit(celsius):.1f} F")
`,
    words: [
      "READINGS readings reading / SAMPLES samples sample / VALUES values value",
      "warmest / hottest / peak_day",
      "18.5 21.0 / 12.5 14.0 / 7.5 9.0",
      "19.5 23.5 / 16.0 11.5 / 8.5 6.0",
      "to_fahrenheit / as_fahrenheit / convert",
    ],
    orders: [[`{‹"mon": 18.5›, ‹"tue": 21.0›, ‹"wed": 19.5›, ‹"thu": 23.5›}`]],
  },
  {
    id: "py-account",
    language: "python",
    lines: text`
class Account:
    """Money that belongs to one owner."""

    def __init__(self, owner, balance=0):
        self.owner = owner
        self.balance = balance

    def deposit(self, amount):
        self.balance += amount

    def withdraw(self, amount):
        if amount > self.balance:
            raise ValueError(f"only {self.balance} left")
        self.balance -= amount
        return amount
`,
    words: [
      "Account / Wallet / Purse",
      "owner / holder / person",
      "balance / total / funds",
      "amount / sum / value",
      "deposit withdraw / add take / put_in take_out",
    ],
    orders: [
      ["        ‹self.owner = owner›\n        ‹self.balance = balance›"],
    ],
  },
  {
    id: "py-csv",
    language: "python",
    lines: text`
import csv
from pathlib import Path


def total_sales(path: Path, region: str = "north") -> float:
    """Add up the sales of one region, where there is a price."""
    total = 0.0
    with path.open(newline="") as file:
        for row in csv.DictReader(file):
            if row["region"] == region and row["price"]:
                total += float(row["price"]) * int(row["units"])
    return round(total, 2)


print(total_sales(Path("sales.csv"), "south"))
`,
    words: [
      'total_sales sales "sales.csv" / sum_orders orders "orders.csv"',
      '"north" "south" / "east" "west" / "city" "coast"',
      "total / result / amount",
      '"units" / "count" / "boxes"',
    ],
    orders: [
      ["‹import csv›\n‹from pathlib import Path›"],
      [`if ‹row["region"] == region› and ‹row["price"]›:`],
      [`‹float(row["price"])› * ‹int(row["units"])›`],
    ],
  },
  {
    id: "py-tree",
    language: "python",
    lines: text`
from dataclasses import dataclass

@dataclass
class Node:
    value: int
    left: "Node | None" = None
    right: "Node | None" = None


def depth(node):
    if node:
        return 1 + max(depth(node.left), depth(node.right))
    return 0


print(depth(Node(5, Node(3, Node(1)), Node(8))))
`,
    words: [
      "Node node / Branch branch / Item item",
      "depth / height / levels",
      "value / number / weight",
      "5 3 8 / 50 20 70 / 12 4 31",
    ],
    orders: [
      ["max(‹depth(node.left)›, ‹depth(node.right)›)"],
      [`    ‹left: "Node | None" = None›\n    ‹right: "Node | None" = None›`],
    ],
  },
  {
    id: "py-dice",
    language: "python",
    lines: text`
import random

SIDES = 6
FACES = ["one", "two", "three", "four", "five", "six"]


def roll(count=2):
    return [random.randint(1, SIDES) for _ in range(count)]


throws = [roll() for _ in range(100)]
doubles = [t for t in throws if t[0] == t[1]]

print(f"{len(doubles)} doubles, best {max(map(sum, throws))}")
print("last:", ", ".join(FACES[n - 1] for n in throws[-1]))
`,
    words: [
      "roll / throw / cast",
      "throws / turns / rounds",
      "doubles / pairs / matches",
      "100 / 250 / 40 / 1000",
      "best / highest / top",
    ],
    orders: [
      [`‹SIDES = 6›\n‹FACES = ["one", "two", "three", "four", "five", "six"]›`],
    ],
  },
  {
    id: "py-path",
    language: "python",
    lines: text`
GRID = ["..#.", ".#..", "...."]


def neighbors(row, col):
    """Yield the open cells above, below and beside a cell."""
    for dr, dc in [(-1, 0), (1, 0), (0, -1), (0, 1)]:
        r, c = row + dr, col + dc
        inside = 0 <= r < len(GRID) and 0 <= c < len(GRID[0])
        if inside and GRID[r][c] != "#":
            yield (r, c)


print(sorted(neighbors(1, 2)))
print(sorted(neighbors(2, 1)))
`,
    words: [
      "GRID / MAZE / BOARD",
      "neighbors / steps_from / exits",
      "inside / valid / on_map",
      "row col / y x / line column",
    ],
    orders: [
      ["[‹(-1, 0)›, ‹(1, 0)›, ‹(0, -1)›, ‹(0, 1)›]"],
      ["‹print(sorted(neighbors(1, 2)))›\n‹print(sorted(neighbors(2, 1)))›"],
    ],
  },
  {
    id: "long-py-inventory",
    language: "python",
    lines: text`
"""Stock for a small shop: what is on the shelves, and what to order."""

import json
import sys
from collections import defaultdict

LOW_STOCK = 5
TAX = 0.21


class OutOfStock(Exception):
    """Raised when a sale asks for more than there is."""


class Inventory:
    def __init__(self, items=()):
        self.prices = {}
        self.stock = defaultdict(int)
        for name, price, count in items:
            self.receive(name, count, price)

    def receive(self, name, count, price=None):
        if count < 1:
            raise ValueError("count must be at least 1")
        if price is not None:
            self.prices[name] = price
        self.stock[name] += count

    def sell(self, name, count=1):
        left = self.stock[name]
        if count > left:
            raise OutOfStock(f"{name}: wanted {count}, have {left}")
        self.stock[name] -= count
        return round(self.prices[name] * count * (1 + TAX), 2)

    def low(self):
        return sorted(n for n, c in self.stock.items() if c < LOW_STOCK)

    def value(self):
        return sum(self.prices[n] * c for n, c in self.stock.items())


def load(path):
    with open(path, encoding="utf-8") as file:
        rows = json.load(file)
    return Inventory((r["name"], r["price"], r["count"]) for r in rows)


def report(inventory):
    print(f"{'item':<12} {'count':>5} {'price':>8}")
    for name in sorted(inventory.stock):
        count = inventory.stock[name]
        price = inventory.prices[name]
        flag = " *" if count < LOW_STOCK else ""
        print(f"{name:<12} {count:>5} {price:>8.2f}{flag}")
    print(f"total value: {inventory.value():.2f}")


def main(args):
    if len(args) != 1:
        print("usage: inventory.py FILE", file=sys.stderr)
        return 2
    inventory = load(args[0])
    report(inventory)
    for name in inventory.low():
        print(f"order more {name}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
`,
    words: [
      "Inventory inventory / Stockroom stockroom / Warehouse warehouse",
      "LOW_STOCK 5 / ORDER_AT 10 / MINIMUM 3",
      "TAX 0.21 / VAT 0.19 / DUTY 0.07",
      "sell / take / remove",
      "receive / restock / add",
      "report / show_table / summarize",
      "OutOfStock / SoldOut / NotEnough",
    ],
    orders: [
      ["‹import json›\n‹import sys›\n‹from collections import defaultdict›"],
      ["‹LOW_STOCK = 5›\n‹TAX = 0.21›"],
      ["        ‹self.prices = {}›\n        ‹self.stock = defaultdict(int)›"],
    ],
  },
  {
    id: "long-py-library",
    language: "python",
    lines: text`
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
`,
    words: [
      "LOAN_DAYS 21 / LOAN_PERIOD 14 / DAYS_OUT 28",
      "DAILY_FINE 0.25 / LATE_FEE 0.1 / FINE_PER_DAY 0.5",
      "MAX_LOANS 5 / LOAN_LIMIT 3 / MOST_LOANS 8",
      "Member member members / Reader reader readers",
      "lent / gone / taken",
      "available / on_shelf / copies_left",
      "overdue / late_loans / missing",
    ],
    orders: [
      ["‹LOAN_DAYS = 21›\n‹DAILY_FINE = 0.25›\n‹MAX_LOANS = 5›"],
      ["    ‹isbn: str›\n    ‹title: str›\n    ‹author: str›"],
    ],
  },
]);
