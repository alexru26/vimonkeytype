/**
 * The bookkeeping of the movement solver's searches: the states a search
 * reached with the best way to each, and the heap it takes them from.
 *
 * A search on a long text reaches hundreds of thousands of states and looks
 * at each many times, so they are numbers in flat arrays, and become objects
 * only when asked for.
 */

/** No state, step or window. */
export const NONE = -1;

/** Keystrokes of a state not reached: above those of any path. */
export const UNREACHED = 255;
/** The cost of a state not reached, likewise. */
export const MAX_COST = 2 ** 31 - 1;

function grown(array: Int32Array): Int32Array<ArrayBuffer> {
  const bigger = new Int32Array(2 * array.length);
  bigger.set(array);
  return bigger;
}

/** The states reached so far, numbered in the order they were reached. */
export class Paths {
  size = 0;
  /** What identifies a state: a place, and the search slot it remembers. */
  place = new Int32Array(256);
  slot = new Int32Array(256);
  cost = new Int32Array(256);
  keystrokes = new Int32Array(256);
  /** The state before, and the step from there; `NONE` at the start. */
  parent = new Int32Array(256);
  step = new Int32Array(256);
  /** Open addressing: states by place and slot, plus one; 0 is free. */
  private table = new Int32Array(1024);
  /** The first state of the current layer. */
  private first = 0;

  /** Starts a layer: states from here on are apart from earlier ones. */
  startLayer(): void {
    this.first = this.size;
    this.table = new Int32Array(1024);
  }

  private home(place: number, slot: number): number {
    const hash = Math.imul(place, 0x9e3779b1) ^ Math.imul(slot, 0x85ebca6b);
    return (hash ^ (hash >>> 15)) & (this.table.length - 1);
  }

  /**
   * Records a way to a state unless one as cheap is known. Returns the
   * state's number, or `NONE` when the way is no better.
   */
  offer(
    place: number,
    slot: number,
    cost: number,
    keystrokes: number,
    parent: number,
    step: number,
  ): number {
    const mask = this.table.length - 1;
    let at = this.home(place, slot);
    let id = NONE;
    for (;;) {
      id = (this.table[at] ?? 0) - 1;
      if (id === NONE) break;
      if (this.place[id] === place && this.slot[id] === slot) break;
      at = (at + 1) & mask;
    }
    if (id === NONE) {
      if (this.size === this.place.length) this.grow();
      id = this.size++;
      this.place[id] = place;
      this.slot[id] = slot;
      this.table[at] = id + 1;
      if (2 * (this.size - this.first) > this.table.length) this.rehash();
    } else if ((this.cost[id] ?? 0) <= cost) {
      return NONE;
    }
    this.cost[id] = cost;
    this.keystrokes[id] = keystrokes;
    this.parent[id] = parent;
    this.step[id] = step;
    return id;
  }

  private grow(): void {
    this.place = grown(this.place);
    this.slot = grown(this.slot);
    this.cost = grown(this.cost);
    this.keystrokes = grown(this.keystrokes);
    this.parent = grown(this.parent);
    this.step = grown(this.step);
  }

  private rehash(): void {
    this.table = new Int32Array(4 * this.table.length);
    const mask = this.table.length - 1;
    for (let id = this.first; id < this.size; id++) {
      let at = this.home(this.place[id] ?? 0, this.slot[id] ?? 0);
      while (this.table[at] !== 0) at = (at + 1) & mask;
      this.table[at] = id + 1;
    }
  }

  /** Drops what only a search under way needs. */
  finish(): void {
    this.table = new Int32Array(0);
  }
}

/** A number for each base, in each window a search keeps apart. */
export class Pages {
  private readonly pages: (Int32Array | undefined)[] = [];

  constructor(private readonly unset: number) {}

  /** The numbers for `top`, with room for `bases`; `unset` until set. */
  page(top: number, bases: number): Int32Array {
    const known = this.pages[top];
    if (known && known.length >= bases) return known;
    const page = new Int32Array(Math.max(bases, 2 * (known?.length ?? 0)));
    page.fill(this.unset);
    if (known) page.set(known);
    this.pages[top] = page;
    return page;
  }
}

/** A heap of states by cost. */
export class MinHeap {
  size = 0;
  private costs = new Int32Array(256);
  private ids = new Int32Array(256);

  push(cost: number, id: number): void {
    if (this.size === this.costs.length) {
      this.costs = grown(this.costs);
      this.ids = grown(this.ids);
    }
    const { costs, ids } = this;
    let i = this.size++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      const above = costs[parent] ?? 0;
      if (above <= cost) break;
      costs[i] = above;
      ids[i] = ids[parent] ?? 0;
      i = parent;
    }
    costs[i] = cost;
    ids[i] = id;
  }

  /** Removes the cheapest entry and returns its id. */
  pop(): number {
    const { costs, ids } = this;
    const top = ids[0] ?? NONE;
    const n = --this.size;
    if (n === 0) return top;
    const lastCost = costs[n] ?? 0;
    const lastId = ids[n] ?? 0;
    let i = 0;
    for (;;) {
      let child = 2 * i + 1;
      if (child >= n) break;
      const right = child + 1;
      if (right < n && (costs[right] ?? 0) < (costs[child] ?? 0)) child = right;
      const below = costs[child] ?? 0;
      if (below >= lastCost) break;
      costs[i] = below;
      ids[i] = ids[child] ?? 0;
      i = child;
    }
    costs[i] = lastCost;
    ids[i] = lastId;
    return top;
  }
}
