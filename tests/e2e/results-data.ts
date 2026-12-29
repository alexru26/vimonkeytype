import type { Page } from "@playwright/test";
import type { TestSetting } from "./practice";

export interface PastTest {
  day: number;
  tpm: number;
  efficiency?: number;
  test?: TestSetting;
  groups?: string[];
  /** The test's whole selection, when some of it is in no task. */
  chosen?: string[];
  hints?: boolean;
  flavor?: "neovim" | "vim";
}

/** A result as the site stores it, of one task for each skill. */
export function pastTest({
  day,
  tpm,
  efficiency = 0.5,
  test = { mode: "goal", kind: "tasks", count: 10 },
  groups = ["basic-movement", "word-motions"],
  chosen = groups,
  hints = true,
  flavor = "neovim",
}: PastTest) {
  const ms = 60_000 / tpm;
  const keystrokes = 20;
  const optimal = keystrokes * efficiency;
  const scores = groups.map((group) => ({
    group,
    tasks: 1,
    efficiency,
    msPerTask: ms,
  }));
  return {
    schema: 1,
    date: new Date(Date.UTC(2026, 0, day, 12)).toISOString(),
    test,
    groups: chosen,
    hints,
    flavor,
    sources: ["english"],
    results: {
      tasks: groups.length,
      durationMs: ms * groups.length,
      tasksPerMinute: tpm,
      efficiency,
      keystrokes: keystrokes * groups.length,
      optimal: optimal * groups.length,
      msPerTask: ms,
      mistakes: 0,
      byGroup: scores,
    },
    tasks: groups.map((group, task) => ({
      task,
      kind: "move",
      optimal,
      keystrokes,
      ms,
      groups: [group],
      mistakes: 0,
    })),
  };
}

/** Stores results, once a page of the site has made its database. */
export async function storeResults(
  page: Page,
  tests: readonly PastTest[],
): Promise<void> {
  await page.goto("/stats/");
  await page.getByTestId("stats-empty").waitFor();
  await page.evaluate(
    (records) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("vimonkeytype");
        request.onerror = () => reject(new Error("could not open"));
        request.onsuccess = () => {
          const db = request.result;
          const change = db.transaction("results", "readwrite");
          for (const r of records) change.objectStore("results").add(r);
          change.onerror = () => reject(new Error("could not add"));
          change.oncomplete = () => {
            db.close();
            resolve();
          };
        };
      }),
    tests.map(pastTest),
  );
}
