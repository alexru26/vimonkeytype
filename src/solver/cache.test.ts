import { describe, expect, it } from "vitest";
import { TextCache } from "./cache";

describe("TextCache", () => {
  it("keeps the texts used last and makes the others again", () => {
    let made = 0;
    const cache = new TextCache(2, (lines) => ({ lines, n: made++ }));
    const a = cache.get(["a"]);
    const b = cache.get(["b"]);
    expect(cache.get(["a"])).toBe(a);
    // `b` was used longest ago, so it goes.
    const c = cache.get(["c"]);
    expect(cache.get(["a"])).toBe(a);
    expect(cache.get(["c"])).toBe(c);
    expect(cache.get(["b"])).not.toBe(b);
    expect(made).toBe(4);
  });

  it("finds a text by its lines, whatever array holds them", () => {
    const cache = new TextCache(2, (lines) => [...lines]);
    expect(cache.get(["a", "b"])).toBe(cache.get(["a", "b"]));
    expect(cache.get(["a", "b"])).not.toBe(cache.get(["a", "c"]));
  });
});
