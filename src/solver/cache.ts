import { flatText } from "./diff";

/**
 * Keeps what `make` works out about the texts used last, up to `limit`
 * lines of them: solving fills these in by tens of megabytes a text, more
 * the longer it is, so they cannot all stay. The text used last always
 * stays, however long.
 */
export class TextCache<T> {
  /** Least recently used first. */
  private readonly entries = new Map<string, { value: T; lines: number }>();
  private lines = 0;

  constructor(
    private readonly limit: number,
    private readonly make: (lines: readonly string[]) => T,
  ) {}

  get(lines: readonly string[]): T {
    const key = flatText(lines);
    const entry = this.entries.get(key) ?? {
      value: this.make(lines),
      lines: lines.length,
    };
    if (this.entries.delete(key)) this.lines -= entry.lines;
    this.entries.set(key, entry);
    this.lines += entry.lines;
    for (const [oldest, { lines: size }] of this.entries) {
      if (this.lines <= this.limit || this.entries.size === 1) break;
      this.entries.delete(oldest);
      this.lines -= size;
    }
    return entry.value;
  }
}
