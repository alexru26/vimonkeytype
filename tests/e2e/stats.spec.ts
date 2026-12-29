import { expect, test } from "@playwright/test";
import { open, presetSettings, solveTask } from "./practice";
import { storeResults } from "./results-data";

const GOAL_5 = { mode: "goal", kind: "tasks", count: 5 } as const;

test("the stats page says when there is nothing to show yet", async ({
  page,
}) => {
  await page.goto("/stats/");
  await expect(page).toHaveTitle("stats - vimonkeytype");
  await expect(page.getByTestId("stats-empty")).toContainText("no results yet");
  await page.getByRole("link", { name: "practice page" }).click();
  await expect(page.locator(".practice")).toBeAttached({ timeout: 20_000 });
});

test("the stats page shows bests, skills and history, and filters them", async ({
  page,
}) => {
  await storeResults(page, [
    { day: 1, tpm: 10, efficiency: 0.4 },
    { day: 2, tpm: 30, efficiency: 0.6 },
    { day: 3, tpm: 20, efficiency: 0.8 },
    { day: 4, tpm: 50, test: { mode: "time", seconds: 60 }, hints: false },
    { day: 5, tpm: 5, groups: ["surround"] },
  ]);
  await page.reload();
  const history = page.getByTestId("history").locator("tbody tr");
  await expect(history).toHaveCount(5);
  // The newest is first.
  await expect(history.first()).toContainText("surround");
  await expect(history.last()).toContainText("Jan 1, 2026");
  const tiles = page.getByTestId("tiles");
  await expect(tiles).toContainText("tests5");
  await expect(tiles).toContainText("best tpm50");
  await expect(page.getByTestId("stats-charts").locator("svg")).toHaveCount(2);

  // One best for each way of testing, the most practiced first.
  const bests = page.getByTestId("bests").locator("tbody tr");
  await expect(bests).toHaveCount(3);
  await expect(bests.first()).toContainText("goal 10");
  await expect(bests.first()).toContainText("beginner movement");
  await expect(bests.first()).toContainText("30");
  await expect(bests.first()).toContainText("3 tests");

  const trends = page.getByTestId("trends").locator("tbody tr");
  await expect(trends).toHaveCount(3);

  await page.getByLabel("test", { exact: true }).selectOption("time 60");
  await expect(history).toHaveCount(1);
  await expect(tiles).toContainText("best tpm50");
  // One test makes no line.
  await expect(page.getByTestId("stats-charts")).toHaveCount(0);
  await page.getByLabel("hints", { exact: true }).selectOption("on");
  await expect(page.getByTestId("stats-empty")).toContainText("no results");
  await page.getByLabel("test", { exact: true }).selectOption("every test");
  await expect(history).toHaveCount(4);
  await page.getByLabel("skills", { exact: true }).selectOption("surround");
  await expect(history).toHaveCount(1);
});

test("the skills filter tells selections of the same name apart", async ({
  page,
}) => {
  const shared = ["basic-movement", "word-motions", "line-positions"];
  await storeResults(page, [
    { day: 1, tpm: 10, groups: [...shared, "find-in-line"] },
    { day: 2, tpm: 20, groups: [...shared, "line-jumps"] },
    { day: 3, tpm: 30, groups: ["surround"] },
  ]);
  await page.reload();
  const skills = page.getByLabel("skills", { exact: true });
  await expect(skills.getByRole("option")).toHaveText([
    "all skills",
    "basic movement and 3 more with find in line",
    "basic movement and 3 more with line jumps",
    "surround",
  ]);
  await skills.selectOption("basic movement and 3 more with line jumps");
  const history = page.getByTestId("history").locator("tbody tr");
  await expect(history).toHaveCount(1);
  await expect(history).toContainText("Jan 2, 2026");
});

test("a chart names the point under the pointer or the arrow keys", async ({
  page,
}) => {
  await storeResults(page, [
    { day: 1, tpm: 10 },
    { day: 2, tpm: 20 },
    { day: 3, tpm: 30 },
  ]);
  await page.reload();
  const plot = page.getByTestId("stats-charts").locator(".chart-plot").first();
  const tip = plot.locator(".chart-tip");
  await expect(plot).toBeVisible();
  await expect(tip).toHaveCount(0);
  const box = (await plot.boundingBox())!;
  await plot.hover({ position: { x: box.width - 5, y: 40 } });
  await expect(tip).toContainText("30");
  await expect(tip).toContainText("Jan 3, 2026");
  await plot.hover({ position: { x: 45, y: 40 } });
  await expect(tip).toContainText("10");
});

test("the history shows more at a time", async ({ page }) => {
  await storeResults(
    page,
    Array.from({ length: 25 }, (_, i) => ({ day: i + 1, tpm: 10 + i })),
  );
  await page.reload();
  const history = page.getByTestId("history").locator("tbody tr");
  await expect(history).toHaveCount(20);
  await page.getByRole("button", { name: "show more" }).click();
  await expect(history).toHaveCount(25);
  await expect(page.getByRole("button", { name: "show more" })).toHaveCount(0);
});

test("the stats page fits narrow screens", async ({ page }) => {
  await storeResults(page, [
    { day: 1, tpm: 10 },
    { day: 2, tpm: 20, groups: ["basic-movement", "line-positions"] },
  ]);
  for (const width of [375, 768, 1280]) {
    await page.setViewportSize({ width, height: 760 });
    await page.reload();
    await expect(page.getByTestId("history")).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      ),
    ).toBeLessThanOrEqual(0);
  }
});

test("results compare with the best test like them", async ({ page }) => {
  test.slow();
  await storeResults(page, [
    { day: 1, tpm: 1, test: GOAL_5 },
    // Another kind of test, so not one to beat.
    { day: 2, tpm: 5000, test: { mode: "time", seconds: 60 } },
  ]);
  await presetSettings(page, { test: GOAL_5 });
  await open(page);
  for (let n = 0; n < 5; n++) await solveTask(page);
  const best = page.getByTestId("best");
  await expect(best).toHaveText("new best, up from 1");
  await expect(best).toHaveAttribute("data-new", "true");
  await expect(page.getByTestId("results-charts").locator("svg")).toHaveCount(
    2,
  );
  // Nothing scrolls when the results replace the editor.
  expect(
    await page.evaluate(
      () => document.documentElement.scrollHeight - window.innerHeight,
    ),
  ).toBeLessThanOrEqual(0);
  await page.getByRole("link", { name: "stats" }).click();
  await expect(page.getByTestId("history").locator("tbody tr")).toHaveCount(3);
});
