/** A small, fast, seedable random number generator (mulberry32). */
export type Random = () => number;

export function seededRandom(seed: number): Random {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pick<T>(random: Random, items: readonly T[]): T {
  if (items.length === 0) throw new Error("Cannot pick from nothing");
  return items[Math.floor(random() * items.length)] as T;
}

/** Picks a key with probability proportional to its weight. */
export function pickWeighted<T>(
  random: Random,
  weights: ReadonlyMap<T, number>,
): T {
  let total = 0;
  for (const w of weights.values()) total += w;
  let roll = random() * total;
  let last: T | undefined;
  for (const [item, w] of weights) {
    last = item;
    roll -= w;
    if (roll < 0) return item;
  }
  if (last === undefined) throw new Error("Cannot pick from nothing");
  return last;
}

export function shuffle<T>(random: Random, items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}
