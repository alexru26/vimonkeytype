/** JavaScript and TypeScript texts. */
import { text, texts } from "./text";

export const JS_TS = texts("code", [
  {
    id: "ts-debounce",
    language: "typescript",
    lines: text`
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
`,
    words: [
      "debounce / settle / coalesce",
      "wait / delay / pause",
      "timer / handle / pending",
      "fn / callback / action",
    ],
    orders: [["  ‹fn: (...args: T) => void›,\n  ‹wait: number›,"]],
  },
  {
    id: "js-cart",
    language: "javascript",
    lines: text`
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
`,
    words: [
      "cart / basket / order",
      "subtotal / netPrice / sumUp",
      '"tea" 4.5 / "jam" 3.2 / "oats" 2.75',
      "TAX_RATE 0.08 / VAT_RATE 0.21 / LEVY 0.05",
      "coupon / voucher / discount",
    ],
    orders: [
      ["‹item.price› * ‹item.qty›"],
      [`{ ‹name: "tea"›, ‹price: 4.5›, ‹qty: 2› }`],
    ],
  },
  {
    id: "ts-queue",
    language: "typescript",
    lines: text`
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
`,
    words: [
      "Queue / Line / Fifo",
      "items / entries / values",
      "head / front / start",
      "size / count / waiting",
    ],
    orders: [["  ‹private items: T[] = [];›\n  ‹private head = 0;›"]],
  },
  {
    id: "js-slug",
    language: "javascript",
    lines: text`
const MAX_LENGTH = 48;
const SMALL_WORDS = new Set(["a", "an", "the", "of", "to"]);

// Turns a title into the last part of its address.
export function slugify(title) {
  const words = title
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, "")
    .split(" ")
    .filter((word) => word !== "" && !SMALL_WORDS.has(word));
  return words.join("-").slice(0, MAX_LENGTH);
}

console.log(slugify("The Art of Tea (2nd Edition)"));
`,
    words: [
      "MAX_LENGTH 48 / LONGEST 60 / SIZE_LIMIT 32",
      "slugify / toSlug / addressOf",
      "Tea 2nd / War 3rd / Rest 5th",
      "SMALL_WORDS / SKIPPED / STOP_WORDS",
    ],
    orders: [
      [`[‹"a"›, ‹"an"›, ‹"the"›, ‹"of"›, ‹"to"›]`],
      [`‹word !== ""› && ‹!SMALL_WORDS.has(word)›`],
    ],
  },
  {
    id: "js-fetch",
    language: "javascript",
    lines: text`
const API = "https://api.example.com/v2";

export async function getUser(id, { token, timeout = 5000 } = {}) {
  const response = await fetch(\`\${API}/users/\${id}\`, {
    headers: { Accept: "application/json", Authorization: token },
    signal: AbortSignal.timeout(timeout),
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(\`Request failed: \${response.status}\`);
  }
  const { name, email } = await response.json();
  return { id, name, email };
}
`,
    words: [
      "getUser users / loadAuthor authors / findMember members",
      "response / reply / answer",
      "timeout 5000 / timeout 2500 / timeout 800",
      "email / avatar / city",
    ],
    orders: [
      [`{ ‹Accept: "application/json"›, ‹Authorization: token› }`],
      ["{ ‹token›, ‹timeout = 5000› }"],
    ],
  },
  {
    id: "js-events",
    language: "javascript",
    lines: text`
export function createEmitter() {
  const listeners = new Map();
  return {
    on(event, listener) {
      const list = listeners.get(event) ?? [];
      listeners.set(event, [...list, listener]);
    },
    off(event, listener) {
      const list = listeners.get(event) ?? [];
      listeners.set(event, list.filter((l) => l !== listener));
    },
    emit(event, ...args) {
      listeners.get(event)?.forEach((listener) => listener(...args));
    },
  };
}
`,
    words: [
      "createEmitter / makeBus / newChannel",
      "event / topic / signal",
      "listener listeners / handler handlers / callback callbacks",
      "emit / send / fire",
      "list / known / found",
    ],
  },
  {
    id: "ts-shapes",
    language: "typescript",
    lines: text`
type Shape =
  | { kind: "circle"; radius: number }
  | { kind: "square"; side: number }
  | { kind: "box"; width: number; height: number };

export function area(shape: Shape): number {
  switch (shape.kind) {
    case "circle":
      return Math.PI * shape.radius ** 2;
    case "square":
      return shape.side ** 2;
    case "box":
      return shape.width * shape.height;
  }
}
`,
    words: [
      "Shape shape / Figure figure / Tile tile",
      "area / surface / sizeOf",
      "side / edge / length",
      '"box" / "rect" / "panel"',
    ],
    orders: [
      [
        `  | ‹{ kind: "circle"; radius: number }›
  | ‹{ kind: "square"; side: number }›
  | { kind: "box"`,
        `‹    case "circle":
      return Math.PI * shape.radius ** 2;›
‹    case "square":
      return shape.side ** 2;›`,
      ],
      ["‹width: number›; ‹height: number›", "‹shape.width› * ‹shape.height›"],
    ],
  },
  {
    id: "ts-group",
    language: "typescript",
    lines: text`
/** Sorts the items into groups, by the key each one has. */
export function groupBy<T, K>(
  items: readonly T[],
  keyOf: (item: T) => K,
): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}
`,
    words: [
      "groupBy / sortInto / splitBy",
      "group groups / shelf shelves / pile piles",
      "item items / value values / row rows",
      "keyOf / getKey / pickKey",
    ],
    orders: [["  ‹items: readonly T[]›,\n  ‹keyOf: (item: T) => K›,"]],
  },
  {
    id: "ts-config",
    language: "typescript",
    lines: text`
interface ServerConfig {
  readonly host: string;
  readonly port: number;
  readonly debug: boolean;
}

const DEFAULTS = { host: "localhost", port: 8080, debug: false };

export function readConfig(env: Record<string, string>): ServerConfig {
  return {
    host: env["HOST"] ?? DEFAULTS.host,
    port: Number(env["PORT"] ?? DEFAULTS.port),
    debug: env["DEBUG"] === "1",
  };
}
`,
    words: [
      "ServerConfig readConfig / AppOptions readOptions / Setup loadSetup",
      "8080 / 3000 / 5432 / 9090",
      "DEFAULTS / FALLBACK / INITIAL",
      'debug "DEBUG" / trace "TRACE" / quiet "QUIET"',
    ],
    orders: [
      [
        `  ‹readonly host: string;›
  ‹readonly port: number;›
  ‹readonly debug: boolean;›`,
        `{ ‹host: "localhost"›, ‹port: 8080›, ‹debug: false› }`,
        `    ‹host: env["HOST"] ?? DEFAULTS.host›,
    ‹port: Number(env["PORT"] ?? DEFAULTS.port)›,
    ‹debug: env["DEBUG"] === "1"›,`,
      ],
    ],
  },
  {
    id: "ts-clock",
    language: "typescript",
    lines: text`
const MINUTE = 60;
const HOUR = 60 * MINUTE;

const pad = (value: number) => String(value).padStart(2, "0");

/** Shows a number of seconds as a clock does, such as "1:05:09". */
export function formatClock(seconds: number): string {
  const hours = Math.floor(seconds / HOUR);
  const minutes = Math.floor((seconds % HOUR) / MINUTE);
  const rest = pad(seconds % MINUTE);
  if (hours === 0) return \`\${minutes}:\${rest}\`;
  return \`\${hours}:\${pad(minutes)}:\${rest}\`;
}
`,
    words: [
      "formatClock / showTime / clockText",
      "pad / twoDigits / fill",
      "rest / left / tail",
      "value / part / count",
      '"1:05:09" / "2:14:30" / "9:00:45"',
    ],
  },
  {
    id: "long-js-tasks",
    language: "javascript",
    lines: text`
// A task list in a file, with commands to add, finish and show.

import { readFile, writeFile } from "node:fs/promises";

const FILE = "tasks.json";
const PRIORITIES = ["low", "normal", "high"];

async function load() {
  try {
    return JSON.parse(await readFile(FILE, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function save(tasks) {
  await writeFile(FILE, JSON.stringify(tasks, null, 2));
}

function nextId(tasks) {
  return Math.max(0, ...tasks.map((task) => task.id)) + 1;
}

function describe(task) {
  const box = task.done ? "[x]" : "[ ]";
  const mark = task.priority === "high" ? " (!)" : "";
  return \`\${box} \${task.id}. \${task.title}\${mark}\`;
}

const commands = {
  async add(title, priority = "normal") {
    if (!PRIORITIES.includes(priority)) {
      throw new Error(\`Unknown priority: \${priority}\`);
    }
    const tasks = await load();
    const task = { id: nextId(tasks), title, priority, done: false };
    await save([...tasks, task]);
    return describe(task);
  },

  async finish(id) {
    const tasks = await load();
    const task = tasks.find((t) => t.id === Number(id));
    if (!task) throw new Error(\`No task has the number \${id}\`);
    task.done = true;
    await save(tasks);
    return describe(task);
  },

  async show(filter = "open") {
    const tasks = await load();
    const shown = tasks.filter((t) => filter === "all" || !t.done);
    if (shown.length === 0) return "Nothing to do.";
    return shown.map(describe).join("\n");
  },
};

const [name = "show", ...args] = process.argv.slice(2);
const command = commands[name];

if (!command) {
  console.error(\`Usage: tasks <\${Object.keys(commands).join("|")}>\`);
  process.exitCode = 1;
} else {
  console.log(await command(...args));
}
`,
    words: [
      'task tasks "tasks.json" / chore chores "chores.json" / job jobs "jobs.json"',
      "describe / summary / lineFor",
      "nextId / freshId / newId",
      "finish / close / complete",
      "FILE / STORE / SAVED",
      '"normal" "high" / "medium" "urgent" / "usual" "top"',
    ],
    orders: [
      [
        `const ‹FILE = "tasks.json"›;
const ‹PRIORITIES = ["low", "normal", "high"]›;`,
      ],
    ],
  },
  {
    id: "long-ts-queue",
    language: "typescript",
    lines: text`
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
`,
    words: [
      "JobQueue / TaskRunner / WorkList",
      "retries 3 / tries 5 / limit 2",
      "backoff 250 / delay 400 / pause 150",
      "drain / work / proceed",
      "attempt / start / execute",
      "DEFAULTS / USUAL / FALLBACK",
    ],
    orders: [
      ["{ ‹retries: 3›, ‹backoff: 250› }"],
      [
        `  ‹private readonly results = new Map<string, T>();›
  ‹private readonly failures = new Map<string, unknown>();›`,
      ],
    ],
  },
]);
