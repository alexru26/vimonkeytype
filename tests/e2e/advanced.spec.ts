import { expect, test, type Page } from "@playwright/test";
import {
  SETTINGS_KEY,
  open,
  presetSettings,
  press,
  seedRandom,
  solveTask,
} from "./practice";

/** Solves `count` tasks of a goal test by their hints, then checks it was perfect. */
async function solveAll(page: Page, count: number): Promise<void> {
  for (let n = 0; n < count; n++) await solveTask(page);
  await expect(page.getByTestId("results")).toBeVisible();
  await expect(page.getByTestId("efficiency")).toHaveText("100%");
}

test("long texts scroll, and typing the hints with search and screen commands is perfect", async ({
  page,
}) => {
  await presetSettings(page, {
    groups: ["basic-movement", "search", "screen-scrolling"],
    test: { mode: "goal", kind: "tasks", count: 4 },
  });
  await open(page);
  // The window shows 16 rows of a text longer than that.
  await expect(page.getByTestId("row")).toHaveCount(16);
  await expect(page.locator(".row.end")).toHaveCount(0);
  await solveAll(page, 4);
});

test("a search shows on the command line and highlights as the flavor does", async ({
  page,
}) => {
  await presetSettings(page, { groups: ["basic-movement", "search"] });
  await open(page);
  await press(page, "/", "e");
  await expect(page.getByTestId("mode")).toHaveText("COMMAND");
  await expect(page.getByTestId("cmdline")).toHaveText("/e ");
  await expect(page.locator(".incsearch").first()).toBeVisible();
  await press(page, "Enter");
  await expect(page.getByTestId("mode")).toHaveText("NORMAL");
  await expect(page.getByTestId("cmdline")).toHaveCount(0);
  // Neovim keeps every match highlighted ('hlsearch').
  await expect(page.locator(".search").first()).toBeVisible();

  await press(page, "/", "z", "q", "x", "j", "Enter");
  await expect(page.getByTestId("message")).toHaveText(
    "E486: Pattern not found: zqxj",
  );
  // The next key clears the message.
  await press(page, "l");
  await expect(page.getByTestId("message")).toHaveCount(0);
});

test("Vim flavor does not keep search matches highlighted", async ({
  page,
}) => {
  await presetSettings(page, {
    groups: ["basic-movement", "search"],
    flavor: "vim",
  });
  await open(page);
  await press(page, "/", "e");
  // Vim's defaults.vim turns on 'incsearch', not 'hlsearch'.
  await expect(page.locator(".incsearch").first()).toBeVisible();
  await press(page, "Enter");
  await expect(page.getByTestId("mode")).toHaveText("NORMAL");
  await expect(page.locator(".search")).toHaveCount(0);
});

test("the statusline shows a macro being recorded", async ({ page }) => {
  await presetSettings(page, {
    groups: ["basic-movement", "insert-append", "macros"],
  });
  await open(page);
  await press(page, "q", "a");
  await expect(page.getByTestId("recording")).toHaveText("recording @a");
  await press(page, "q");
  await expect(page.getByTestId("recording")).toHaveCount(0);
});

test("round trips number their targets, and typing the hints is perfect", async ({
  page,
}) => {
  await presetSettings(page, {
    groups: ["word-motions", "line-jumps", "marks-jumplist"],
    test: { mode: "goal", kind: "tasks", count: 4 },
  });
  // A run of tasks with round trips among them.
  await seedRandom(page, 1);
  await open(page);
  let trips = 0;
  for (let n = 0; n < 4; n++) {
    await expect(page.getByTestId("hint-step").first()).toBeVisible({
      timeout: 20_000,
    });
    if ((await page.locator(".numbered").count()) > 0) trips++;
    await solveTask(page);
  }
  expect(trips).toBeGreaterThan(0);
  await expect(page.getByTestId("results")).toBeVisible();
  await expect(page.getByTestId("efficiency")).toHaveText("100%");
});

test("register tasks are perfect when typed as hinted", async ({ page }) => {
  await presetSettings(page, {
    groups: ["basic-movement", "yank-put", "named-registers"],
    test: { mode: "goal", kind: "tasks", count: 2 },
  });
  await open(page);
  await solveAll(page, 2);
});

test("macro tasks are perfect when typed as hinted", async ({ page }) => {
  await presetSettings(page, {
    groups: ["basic-movement", "insert-append", "macros"],
    test: { mode: "goal", kind: "tasks", count: 2 },
  });
  await open(page);
  await solveAll(page, 2);
});

test("comment tasks are perfect when typed as hinted", async ({ page }) => {
  await presetSettings(page, {
    groups: ["basic-movement", "commenting"],
    test: { mode: "goal", kind: "tasks", count: 3 },
  });
  await open(page);
  await solveAll(page, 3);
});

test("the flavor toggle switches to Vim, which has no Neovim skills", async ({
  page,
}) => {
  await presetSettings(page, { groups: ["basic-movement", "commenting"] });
  await open(page);
  const categories = page.locator(".bar-category");
  await expect(categories.filter({ hasText: /^neovim$/ })).toHaveCount(1);
  const toggle = page.getByTestId("flavor-toggle");
  await toggle.getByRole("radio", { name: "vim", exact: true }).click();
  await expect(
    toggle.getByRole("radio", { name: "vim", exact: true }),
  ).toHaveAttribute("aria-checked", "true");
  await expect(categories.filter({ hasText: /^neovim$/ })).toHaveCount(0);
  // Commenting is Neovim's alone, so it is left out of the test.
  await expect(page.getByTestId("idle")).toHaveCount(0);
  // Saved with the other settings.
  expect(
    await page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key) ?? "{}").flavor,
      SETTINGS_KEY,
    ),
  ).toBe("vim");

  await presetSettings(page, { groups: ["commenting"], flavor: "vim" });
  await page.reload();
  await expect(page.getByTestId("notice")).toHaveText(
    "vim does not have these skills. choose another skill or switch to neovim",
  );
});
