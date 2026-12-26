import { describe, expect, it } from "vitest";
import { seededRandom } from "@/tasks/random";
import { MinHeap, NONE, Pages, Paths } from "./paths";

describe("Paths", () => {
  it("keeps the cheapest way to each state, as it grows", () => {
    const paths = new Paths();
    const random = seededRandom(1);
    const best = new Map<string, number>();
    for (let n = 0; n < 20_000; n++) {
      const place = Math.floor(random() * 3000);
      const slot = Math.floor(random() * 4);
      const cost = Math.floor(random() * 1000);
      const key = `${place}:${slot}`;
      const better = cost < (best.get(key) ?? Infinity);
      const id = paths.offer(place, slot, cost, 1, NONE, NONE);
      expect(id !== NONE).toBe(better);
      if (better) best.set(key, cost);
    }
    expect(paths.size).toBe(best.size);
    for (let id = 0; id < paths.size; id++)
      expect(paths.cost[id]).toBe(
        best.get(`${paths.place[id] ?? NONE}:${paths.slot[id] ?? NONE}`),
      );
  });

  it("keeps the states of layers apart", () => {
    const paths = new Paths();
    expect(paths.offer(7, 0, 10, 1, NONE, NONE)).toBe(0);
    paths.startLayer();
    expect(paths.offer(7, 0, 20, 2, 0, NONE)).toBe(1);
    expect(paths.offer(7, 0, 30, 3, 0, NONE)).toBe(NONE);
    expect([paths.cost[0], paths.cost[1]]).toEqual([10, 20]);
  });
});

describe("Pages", () => {
  it("keeps what it holds as more bases come", () => {
    const pages = new Pages(9);
    pages.page(2, 3)[1] = 5;
    expect([...pages.page(2, 6)].slice(0, 6)).toEqual([9, 5, 9, 9, 9, 9]);
    expect([...pages.page(0, 2)]).toEqual([9, 9]);
  });
});

describe("MinHeap", () => {
  it("gives the cheapest first", () => {
    const heap = new MinHeap();
    const random = seededRandom(2);
    const costs = Array.from({ length: 1000 }, () =>
      Math.floor(random() * 500),
    );
    costs.forEach((cost, id) => heap.push(cost, id));
    const out: number[] = [];
    while (heap.size > 0) out.push(costs[heap.pop()] ?? NONE);
    expect(out).toEqual(costs.toSorted((a, b) => a - b));
  });
});
