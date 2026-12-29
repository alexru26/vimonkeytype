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

test("the stats page shows totals, skills and history, and filters them", async ({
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
  await page.getByLabel("skills", { exact: true }).selectOption("plugins");
  await expect(history).toHaveCount(1);
});

test("the skills filter shows one group's part of every test", async ({
  page,
}) => {
  await storeResults(page, [
    { day: 1, tpm: 10, groups: ["word-motions", "join", "surround"] },
    { day: 2, tpm: 20, groups: ["delete-operator", "join", "macros"] },
    { day: 3, tpm: 30 },
  ]);
  await page.reload();
  const skills = page.getByLabel("skills", { exact: true });
  await expect(skills.getByRole("option")).toHaveText([
    "all skills",
    "movement",
    "editing",
    "registers",
    "plugins",
  ]);
  const history = page.getByTestId("history").locator("tbody tr");
  const tiles = page.getByTestId("tiles");
  await expect(tiles).toContainText("tasks8");
  await expect(tiles).toContainText("best tpm30");

  await skills.selectOption("editing");
  await expect(history).toHaveCount(2);
  await expect(tiles).toContainText("tasks3");
  // One task in 6 seconds, then two in 6.
  await expect(tiles).toContainText("average tpm15");
  await expect(page.getByTestId("stats-scope")).toContainText("editing skills");
  await expect(page.getByTestId("trends").locator("tbody th")).toHaveText([
    "delete operator",
    "join",
  ]);

  await skills.selectOption("all skills");
  await expect(history).toHaveCount(3);
  await expect(page.getByTestId("stats-scope")).toHaveCount(0);
});

test("the tables say how much of each group a test had", async ({ page }) => {
  const shared = ["basic-movement", "word-motions", "delete-operator"];
  await storeResults(page, [
    { day: 1, tpm: 10, groups: [...shared, "find-in-line"] },
    { day: 2, tpm: 20, groups: [...shared, "line-jumps"] },
  ]);
  await page.reload();
  const label = /movement\s3\/\d+, editing\s1\/\d+/;
  const history = page.getByTestId("history").locator("tbody tr");
  await expect(history).toHaveText([label, label]);
});

test("a chosen group keeps the label of a test's whole selection", async ({
  page,
}) => {
  await storeResults(page, [
    {
      day: 1,
      tpm: 10,
      groups: ["basic-movement", "word-motions", "delete-operator", "join"],
    },
    {
      day: 2,
      tpm: 20,
      groups: ["word-motions", "delete-operator"],
      chosen: [
        "basic-movement",
        "word-motions",
        "line-positions",
        "find-in-line",
        "delete-operator",
        "change-operator",
        "yank-put",
        "case-operators",
        "indent",
      ],
    },
  ]);
  await page.reload();
  const history = page.getByTestId("history");
  const labels = history.locator(".cell-skills");
  const whole = [
    "operators and motions",
    /^movement\s2\/\d+, editing\s2\/\d+$/,
  ];
  await expect(labels).toHaveText(whole);

  await page.getByLabel("skills", { exact: true }).selectOption("movement");
  await expect(page.getByTestId("tiles")).toContainText("tasks3");
  await expect(labels).toHaveText(whole);
  // What it opens to keeps to the group.
  await history.getByRole("button", { name: /Jan 2, 2026/ }).click();
  const detail = history.locator(".history-detail");
  await expect(detail.locator("tbody th")).toHaveText(["word motions"]);
  await expect(detail.locator("p")).toHaveText(
    "chosen, but in no task: basic movement, line positions, find in line",
  );
});

test("a past test opens to show each of its skills", async ({ page }) => {
  await storeResults(page, [
    { day: 1, tpm: 10 },
    { day: 2, tpm: 20, groups: ["word-motions", "join", "macros"] },
  ]);
  await page.reload();
  const history = page.getByTestId("history");
  const detail = history.locator(".history-detail");
  const button = history.getByRole("button", { name: /Jan 2, 2026/ });
  await expect(button).toHaveAttribute("aria-expanded", "false");

  // Anywhere on the row will do.
  await history.locator(".history-row").first().getByText("goal 10").click();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await expect(detail.locator("tbody th")).toHaveText([
    "word motions",
    "join",
    "macros",
  ]);
  await expect(detail.locator("tbody tr").first()).toContainText("50%");
  await expect(detail.locator("tbody tr").first()).toContainText("3.0s");

  await button.focus();
  await page.keyboard.press("Enter");
  await expect(detail).toHaveCount(0);
  await page.keyboard.press("Space");
  await expect(detail).toHaveCount(1);
});

test("the date of a past test opens and closes it while text is selected", async ({
  page,
}) => {
  await storeResults(page, [{ day: 1, tpm: 10 }]);
  await page.reload();
  const history = page.getByTestId("history");
  const button = history.getByRole("button", { name: /Jan 1, 2026/ });
  const selected = () => page.evaluate(() => getSelection()?.toString().trim());

  // The first click opens the row, and the second only selects a word.
  await history.getByText("goal 10").dblclick();
  expect(await selected()).not.toBe("");
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "false");
  expect(await selected()).not.toBe("");
  await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "true");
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
    {
      day: 2,
      tpm: 20,
      groups: ["basic-movement", "line-positions", "sentence-objects"],
    },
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
    // An opened test is all in view, without scrolling sideways.
    await page.getByRole("button", { name: /Jan 2, 2026/ }).click();
    const skills = page.locator(".history-skills");
    await expect(skills).toContainText("per task");
    await expect(skills).toBeInViewport({ ratio: 0.2 });
    expect(
      await skills.evaluate((e) => e.scrollWidth - e.clientWidth),
    ).toBeLessThanOrEqual(0);
  }
});

test("the skills table has the best average of ten tasks in a row", async ({
  page,
}) => {
  // The first task of each test, of basic movement, is left out.
  const groups = ["basic-movement", "word-motions"];
  await storeResults(page, [
    ...Array.from({ length: 10 }, (_, i) => ({ day: i + 1, tpm: 20, groups })),
    { day: 11, tpm: 60, groups, efficiency: 1 },
  ]);
  await page.reload();
  const rows = page.getByTestId("trends").locator("tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(rows.first().locator("td").last()).toHaveText("");
  // Nine tasks of 3 seconds and one of 1.
  await expect(rows.last().locator("td").last()).toHaveText("2.8s");
  await expect(page.getByTestId("tiles")).toContainText("perfect in a row2");
});

test("results name the skills with a new best", async ({ page }) => {
  test.slow();
  const slow = ["line-positions", "basic-movement", "word-motions"];
  await storeResults(
    page,
    Array.from({ length: 10 }, (_, i) => ({
      day: i + 1,
      tpm: 1,
      groups: slow,
    })),
  );
  await presetSettings(page, { test: GOAL_5 });
  await open(page);
  // Where the line under the new best is after every change to the page.
  await page.evaluate(() => {
    const seen = { empty: new Set<number>(), named: new Set<number>() };
    Object.assign(window, { seen });
    new MutationObserver(() => {
      const best = document.querySelector('[data-testid="best"]');
      const below = document.querySelector(".results-details");
      if (below)
        seen[best?.textContent ? "named" : "empty"].add(
          below.getBoundingClientRect().top,
        );
    }).observe(document.body, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  });
  for (let n = 0; n < 5; n++) await solveTask(page);
  await expect(page.getByTestId("best")).toHaveText(
    /^new best: (basic movement|word motions)( and (basic movement|word motions))?$/,
  );
  const { empty, named } = await page.evaluate(() => {
    const { seen } = window as unknown as {
      seen: Record<"empty" | "named", Set<number>>;
    };
    return { empty: [...seen.empty], named: [...seen.named] };
  });
  expect(empty).toHaveLength(1);
  expect(named).toEqual(empty);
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
  await expect(page.getByTestId("history").locator("tbody tr")).toHaveCount(11);
});
