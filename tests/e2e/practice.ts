import { expect, type Page } from "@playwright/test";

export const SETTINGS_KEY = "vimonkeytype.settings";

export type TestSetting =
  | { mode: "time"; seconds: number }
  | { mode: "goal"; kind: "tasks" | "document"; count: number }
  | { mode: "unlimited" };

export interface SettingsInput {
  groups?: string[];
  test?: TestSetting;
  hints?: boolean;
  flavor?: "neovim" | "vim";
  sources?: string[];
}

/** Saves settings as the site stores them, before any page script runs. */
export async function presetSettings(
  page: Page,
  settings: SettingsInput,
): Promise<void> {
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [
    SETTINGS_KEY,
    JSON.stringify({
      version: 1,
      groups: ["basic-movement", "word-motions"],
      test: { mode: "unlimited" },
      hints: true,
      ...settings,
    }),
  ] as const);
}

/**
 * Makes the page's `Math.random` a seeded generator (mulberry32), before any
 * page script runs, so the tasks a test gets are the same on every run.
 */
export async function seedRandom(page: Page, seed: number): Promise<void> {
  await page.addInitScript((start) => {
    let a = start >>> 0;
    Math.random = () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }, seed);
}

/** Opens the page and waits until the first task is ready for keys. */
export async function open(page: Page): Promise<void> {
  await page.goto("/");
  await waitForReady(page);
}

/** Waits for a test ready for its first key, not one fading out. */
export async function waitForReady(page: Page): Promise<void> {
  await expect(
    page.locator(
      '.runner:not([data-fading="true"]) .practice[data-ready=true][data-phase="ready"]',
    ),
  ).toBeAttached({ timeout: 20_000 });
}

export async function press(page: Page, ...keys: string[]): Promise<void> {
  for (const key of keys) await page.keyboard.press(key);
}

export const cursor = (page: Page) => page.getByTestId("cursor");
export const rows = (page: Page) => page.getByTestId("row");
export const target = (page: Page) => page.getByTestId("target");

/** Playwright's names for the special keys a hint may show. */
const PLAYWRIGHT_KEYS: Readonly<Record<string, string>> = {
  "<Esc>": "Escape",
  "<CR>": "Enter",
  "<BS>": "Backspace",
  "<Tab>": "Tab",
};

/** A vim key as Playwright names it: `<C-w>` as `Control+w`. */
export function playwrightKey(key: string): string {
  const named = PLAYWRIGHT_KEYS[key];
  if (named) return named;
  const ctrl = /^<C-(.)>$/.exec(key);
  return ctrl ? `Control+${ctrl[1]?.toLowerCase()}` : key;
}

/** The hint's keys, as Playwright key names. */
export async function hintKeys(page: Page): Promise<string[]> {
  const keys = await page
    .getByTestId("hint-step")
    .locator("kbd")
    .evaluateAll((kbds) => kbds.map((k) => k.getAttribute("data-key") ?? ""));
  return keys.map(playwrightKey);
}

/**
 * Solves the current task by typing its hint, then waits until the next task
 * (or the results) shows, which may still be being made when this one ends.
 * Returns the number of keys typed.
 */
export async function solveTask(page: Page): Promise<number> {
  await expect(page.getByTestId("hint-step").first()).toBeVisible({
    timeout: 20_000,
  });
  const before = await page.locator(".practice").getAttribute("data-task");
  const keys = await hintKeys(page);
  expect(keys.length).toBeGreaterThanOrEqual(2);
  await press(page, ...keys);
  await page.waitForFunction(
    (was) =>
      document.querySelector('[data-testid="results"]') !== null ||
      (document.querySelector<HTMLElement>(".practice")?.dataset.task !== was &&
        document.querySelector('[data-testid="hint-step"]') !== null),
    before,
    { timeout: 20_000 },
  );
  return keys.length;
}

/** Every stored test result, read straight from IndexedDB. */
export async function storedResults(page: Page): Promise<unknown[]> {
  return page.evaluate(
    () =>
      new Promise<unknown[]>((resolve, reject) => {
        const request = indexedDB.open("vimonkeytype");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains("results")) {
            db.close();
            resolve([]);
            return;
          }
          const all = db.transaction("results").objectStore("results").getAll();
          all.onsuccess = () => {
            db.close();
            resolve(all.result);
          };
          all.onerror = () => reject(all.error);
        };
      }),
  );
}
