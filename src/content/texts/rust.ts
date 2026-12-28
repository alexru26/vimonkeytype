/** Rust texts. */
import { text, texts } from "./text";

export const RUST = texts("code", [
  {
    id: "rust-stack",
    language: "rust",
    lines: text`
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
`,
    words: [
      "Stack / Pile / Shelf",
      "items item / values value / entries entry",
    ],
    orders: [
      ["‹Debug›, ‹Default›"],
      [
        `‹    pub fn push(&mut self, item: T) {
        self.items.push(item);
    }›

‹    pub fn pop(&mut self) -> Option<T> {
        self.items.pop()
    }›`,
      ],
    ],
  },
  {
    id: "rust-parse",
    language: "rust",
    lines: text`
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
`,
    words: [
      "parse_pairs / read_config / load_pairs",
      "input / source / text",
      "line / row / entry",
      "key value / name amount / label count",
      "'=' / ':' / '~'",
      "'#' / ';' / '!'",
    ],
    orders: [["‹line.is_empty()› || ‹line.starts_with('#')›"]],
  },
  {
    id: "rust-shapes",
    language: "rust",
    lines: text`
pub enum Shape {
    Circle { radius: f64 },
    Rect { width: f64, height: f64 },
}

impl Shape {
    /// The area in square units.
    pub fn area(&self) -> f64 {
        match self {
            Shape::Circle { radius } => 3.14159 * radius * radius,
            Shape::Rect { width, height } => width * height,
        }
    }
}
`,
    words: [
      "Shape / Figure / Outline",
      "area / surface / size",
      "Rect / Panel / Tile",
      "Circle / Disc / Round",
    ],
    orders: [
      [
        `    ‹Circle { radius: f64 }›,
    ‹Rect { width: f64, height: f64 }›,`,
        `            ‹Shape::Circle { radius } => 3.14159 * radius * radius›,
            ‹Shape::Rect { width, height } => width * height›,`,
      ],
    ],
  },
  {
    id: "rust-iter",
    language: "rust",
    lines: text`
struct Order {
    item: String,
    price: u32,
    paid: bool,
}

/// Adds up what is owed, with 5 off for large orders.
fn owed(orders: &[Order]) -> u32 {
    orders
        .iter()
        .filter(|o| !o.paid && !o.item.is_empty())
        .map(|o| if o.price > 100 { o.price - 5 } else { o.price })
        .sum()
}
`,
    words: [
      "Order orders / Invoice invoices / Ticket tickets",
      "owed / unpaid / amount_due",
      "price / cost / fee",
      "5 100 / 10 250 / 20 500",
    ],
    orders: [
      ["    ‹item: String›,\n    ‹price: u32›,\n    ‹paid: bool›,"],
      ["‹!o.paid› && ‹!o.item.is_empty()›"],
    ],
  },
  {
    id: "rust-counter",
    language: "rust",
    lines: text`
use std::collections::BTreeMap;

fn main() {
    let words = ["ash", "oak", "elm", "oak", "ash", "oak"];
    let mut counts: BTreeMap<&str, usize> = BTreeMap::new();
    for word in words {
        *counts.entry(word).or_insert(0) += 1;
    }
    for (word, count) in &counts {
        println!("{word:<6} {count}");
    }
    assert_eq!(counts["oak"], 3);
}
`,
    words: [
      '"ash" "oak" "elm" / "red" "tan" "sky" / "cod" "eel" "ray"',
      "words word / names name / kinds kind",
      "counts / totals / tally",
    ],
  },
  {
    id: "rust-error",
    language: "rust",
    lines: text`
use std::{fs, io, num::ParseIntError};

#[derive(Debug)]
pub enum LoadError {
    Io(io::Error),
    Parse(ParseIntError),
}

pub fn load_limit(path: &str) -> Result<u32, LoadError> {
    let text = fs::read_to_string(path).map_err(LoadError::Io)?;
    let limit = text.trim().parse().map_err(LoadError::Parse)?;
    Ok(if limit == 0 { 50 } else { limit })
}
`,
    words: [
      "LoadError / ConfigError / ReadError",
      "load_limit limit / read_count count / get_size size",
      "50 / 25 / 80 / 120",
      "text / content / source",
    ],
    orders: [["    ‹Io(io::Error)›,\n    ‹Parse(ParseIntError)›,"]],
  },
  {
    id: "rust-celsius",
    language: "rust",
    lines: text`
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Celsius(pub f64);

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Fahrenheit(pub f64);

impl From<Celsius> for Fahrenheit {
    fn from(degrees: Celsius) -> Self {
        Fahrenheit(degrees.0 * 9.0 / 5.0 + 32.0)
    }
}

fn main() {
    println!("{:?}", Fahrenheit::from(Celsius(21.5)));
}
`,
    words: ["degrees / value / reading", "21.5 / 36.6 / 12.0 / 4.5"],
    orders: [
      [
        "‹pub struct Celsius(pub f64);›\n\n#[derive(Clone, Copy, Debug, PartialEq)]\n‹pub struct Fahrenheit(pub f64);›",
      ],
    ],
  },
  {
    id: "rust-args",
    language: "rust",
    lines: text`
use std::env;

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let (name, times) = match args.as_slice() {
        [] => ("world", 1),
        [name] => (name.as_str(), 1),
        [name, n, ..] => (name.as_str(), n.parse().unwrap_or(1)),
    };
    for i in 1..=times {
        println!("{i}: Hello, {name}!");
    }
}
`,
    words: [
      '"world" / "reader" / "friend"',
      "times / count / repeat",
      "Hello / Welcome / Goodbye",
      "name / who / guest",
    ],
  },
  {
    id: "long-rust-bank",
    language: "rust",
    lines: text`
//! Accounts that hold money, and transfers between them.

use std::collections::HashMap;
use std::fmt;

#[derive(Debug, PartialEq)]
pub enum BankError {
    NoAccount(u32),
    TooLittle { needed: u64, available: u64 },
    SameAccount,
}

type Outcome = Result<(), BankError>;

impl fmt::Display for BankError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            BankError::NoAccount(id) => write!(f, "no account {id}"),
            BankError::TooLittle { needed, available } => {
                write!(f, "needs {needed} but has {available}")
            }
            BankError::SameAccount => write!(f, "nothing to move"),
        }
    }
}

#[derive(Debug, Clone)]
pub struct Account {
    owner: String,
    cents: u64,
}

#[derive(Default)]
pub struct Bank {
    accounts: HashMap<u32, Account>,
    next: u32,
}

impl Bank {
    pub fn open(&mut self, owner: &str) -> u32 {
        self.next += 1;
        let account = Account { owner: owner.to_string(), cents: 0 };
        self.accounts.insert(self.next, account);
        self.next
    }

    fn find(&mut self, id: u32) -> Result<&mut Account, BankError> {
        self.accounts.get_mut(&id).ok_or(BankError::NoAccount(id))
    }

    pub fn deposit(&mut self, id: u32, cents: u64) -> Outcome {
        self.find(id)?.cents += cents;
        Ok(())
    }

    pub fn withdraw(&mut self, id: u32, cents: u64) -> Outcome {
        let account = self.find(id)?;
        if account.cents < cents {
            return Err(BankError::TooLittle {
                needed: cents,
                available: account.cents,
            });
        }
        account.cents -= cents;
        Ok(())
    }

    pub fn send(&mut self, from: u32, to: u32, sum: u64) -> Outcome {
        if from == to {
            return Err(BankError::SameAccount);
        }
        self.find(to)?;
        self.withdraw(from, sum)?;
        self.deposit(to, sum)
    }

    pub fn richest(&self) -> Option<&str> {
        self.accounts
            .values()
            .max_by_key(|account| account.cents)
            .map(|account| account.owner.as_str())
    }
}
`,
    words: [
      "Bank BankError / Vault VaultError / Ledger LedgerError",
      "cents / pence / coins",
      "owner / holder / client",
      "deposit withdraw / credit debit / pay_in pay_out",
      "send / shift / pass",
      "TooLittle / Short / LowFunds",
    ],
    orders: [
      ["‹use std::collections::HashMap;›\n‹use std::fmt;›"],
      ["    ‹owner: String›,\n    ‹cents: u64›,"],
    ],
  },
  {
    id: "long-rust-grid",
    language: "rust",
    lines: text`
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
`,
    words: [
      "Grid grid / Board board / Field field",
      "Dead Alive / Empty Full / Off On",
      "'#' '.' / '@' '-' / 'O' '_'",
      "neighbours / adjacent / around",
      "count / total / near",
    ],
    orders: [["pub struct Grid {\n    ‹width: usize›,\n    ‹height: usize›,"]],
  },
]);
