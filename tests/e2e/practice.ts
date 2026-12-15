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

/** Opens the page and waits until the first task is ready for keys. */
export async function open(page: Page): Promise<void> {
  await page.goto("/");
  await waitForReady(page);
}

export async function waitForReady(page: Page): Promise<void> {
  await expect(
    page.locator('.practice[data-ready=true][data-phase="ready"]'),
  ).toBeAttached({ timeout: 20_000 });
}

export async function press(page: Page, ...keys: string[]): Promise<void> {
  for (const key of keys) await page.keyboard.press(key);
}

export const cursor = (page: Page) => page.getByTestId("cursor");
export const rows = (page: Page) => page.getByTestId("row");
export const target = (page: Page) => page.getByTestId("target");

/** The current target as `line:col`, or null between tasks. */
export async function targetCell(page: Page): Promise<string | null> {
  const mark = target(page);
  if ((await mark.count()) === 0) return null;
  return `${await mark.getAttribute("data-line")}:${await mark.getAttribute("data-col")}`;
}

/** The hint's keys, as Playwright key names. */
export async function hintKeys(page: Page): Promise<string[]> {
  const keys = await page
    .getByTestId("hint-step")
    .locator("kbd")
    .allTextContents();
  return keys.map((k) => (k === "space" ? " " : k));
}

/**
 * Solves the current task by typing its hint, then waits for the next task
 * (or the results). Returns the number of keys typed.
 */
export async function solveTask(page: Page): Promise<number> {
  await expect(target(page)).toHaveCount(1, { timeout: 20_000 });
  const before = await targetCell(page);
  const keys = await hintKeys(page);
  expect(keys.length).toBeGreaterThanOrEqual(2);
  await press(page, ...keys);
  await page.waitForFunction(
    (was) => {
      if (document.querySelector('[data-testid="results"]')) return true;
      const mark = document.querySelector<HTMLElement>(
        '[data-testid="target"]',
      );
      return (
        mark !== null && `${mark.dataset.line}:${mark.dataset.col}` !== was
      );
    },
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
