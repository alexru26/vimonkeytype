import { describe, expect, it } from "vitest";
import {
  THEME_KEY,
  THEME_SCRIPT,
  applyTheme,
  readTheme,
  saveTheme,
} from "./theme";

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}

const blocked = {
  getItem: (): string | null => {
    throw new Error("SecurityError");
  },
  setItem: (): void => {
    throw new Error("SecurityError");
  },
  removeItem: (): void => {
    throw new Error("SecurityError");
  },
};

describe("readTheme", () => {
  it("reads a saved theme and falls back to the system one", () => {
    expect(readTheme(memoryStorage({ [THEME_KEY]: "dark" }))).toBe("dark");
    expect(readTheme(memoryStorage())).toBe("system");
    expect(readTheme(memoryStorage({ [THEME_KEY]: "sepia" }))).toBe("system");
    expect(readTheme(blocked)).toBe("system");
  });
});

describe("saveTheme", () => {
  it("saves light and dark and forgets the choice for system", () => {
    const storage = memoryStorage();
    saveTheme(storage, "light");
    expect(readTheme(storage)).toBe("light");
    saveTheme(storage, "system");
    expect(storage.items.has(THEME_KEY)).toBe(false);
    expect(() => saveTheme(blocked, "dark")).not.toThrow();
  });
});

describe("applyTheme", () => {
  it("pins light or dark with data-theme and removes it for system", () => {
    const root = { dataset: {} as DOMStringMap } as HTMLElement;
    applyTheme(root, "dark");
    expect(root.dataset.theme).toBe("dark");
    applyTheme(root, "system");
    expect(root.dataset.theme).toBeUndefined();
  });
});

describe("THEME_SCRIPT", () => {
  const run = (localStorage: unknown): DOMStringMap => {
    const documentElement = { dataset: {} as DOMStringMap };
    new Function("localStorage", "document", THEME_SCRIPT)(localStorage, {
      documentElement,
    });
    return documentElement.dataset;
  };

  it("applies a saved theme the way applyTheme does", () => {
    expect(run(memoryStorage({ [THEME_KEY]: "light" })).theme).toBe("light");
    expect(run(memoryStorage({ [THEME_KEY]: "dark" })).theme).toBe("dark");
    expect(run(memoryStorage({ [THEME_KEY]: "x" })).theme).toBeUndefined();
    expect(run(memoryStorage()).theme).toBeUndefined();
  });

  it("does nothing when storage is blocked", () => {
    expect(run(blocked).theme).toBeUndefined();
  });
});
