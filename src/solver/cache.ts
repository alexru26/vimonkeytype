import { flatText } from "./diff";

/**
 * Keeps what `make` works out about a text for the `limit` texts used last.
 * Solving fills these in by tens of megabytes a text, so they cannot all stay.
 */
export class TextCache<T> {
  /** Least recently used first. */
  private readonly entries = new Map<string, T>();

  constructor(
    private readonly limit: number,
    private readonly make: (lines: readonly string[]) => T,
  ) {}

  get(lines: readonly string[]): T {
    const key = flatText(lines);
    const value = this.entries.get(key) ?? this.make(lines);
    this.entries.delete(key);
    this.entries.set(key, value);
    const [oldest] = this.entries.keys();
    if (oldest !== undefined && this.entries.size > this.limit)
      this.entries.delete(oldest);
    return value;
  }
}
