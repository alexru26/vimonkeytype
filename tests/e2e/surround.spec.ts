import { expect, test, type Page } from "@playwright/test";
import {
  hintKeys,
  open,
  presetSettings,
  press,
  seedRandom,
  solveTask,
} from "./practice";

const mode = (page: Page) => page.getByTestId("mode");
const cmdline = (page: Page) => page.getByTestId("cmdline");
const lines = (page: Page) => page.locator(".row .text").allTextContents();

/** Solves tasks until the hint of the current one matches `wanted`. */
async function reach(page: Page, wanted: RegExp): Promise<string[]> {
  for (let n = 0; n < 20; n++) {
    const keys = await hintKeys(page);
    if (wanted.test(keys.join(""))) return keys;
    await solveTask(page);
  }
  throw new Error(`No task with a hint like ${wanted.source}`);
}

test("surround tasks are perfect when typed as hinted", async ({ page }) => {
  await presetSettings(page, {
    groups: ["surround"],
    test: { mode: "goal", kind: "tasks", count: 4 },
  });
  await open(page);
  for (let n = 0; n < 4; n++) await solveTask(page);
  await expect(page.getByTestId("results")).toBeVisible();
  await expect(page.getByTestId("efficiency")).toHaveText("100%");
});

test("what a surround works on shows until its key is typed", async ({
  page,
}) => {
  await seedRandom(page, 3);
  await presetSettings(page, { groups: ["surround", "word-objects"] });
  await open(page);
  const keys = await reach(page, /^ysiw[^tf]$/);
  await press(page, ...keys.slice(0, 2));
  await expect(page.getByTestId("showcmd")).toHaveText("ys");
  await expect(page.locator(".selected")).toHaveCount(0);
  await press(page, ...keys.slice(2, 4));
  await expect(page.locator(".selected").first()).toBeVisible();
  expect((await page.locator(".selected").allTextContents()).join("")).toMatch(
    /^\w+$/,
  );
  await press(page, ...keys.slice(4));
  await expect(page.locator(".practice")).not.toHaveAttribute("data-task", "0");
  await expect(page.locator(".selected")).toHaveCount(0);
});

test("a name is asked for on the command line, and Escape takes it back", async ({
  page,
}) => {
  await seedRandom(page, 3);
  await presetSettings(page, { groups: ["surround"] });
  await open(page);
  const keys = await reach(page, /^(yss|cs[^tf])[tf]\w+Enter$/);
  const prompt = {
    t: "Enter the HTML tag: ",
    f: "Enter the function name: ",
  }[keys[3] ?? ""];
  const before = await lines(page);
  await press(page, ...keys.slice(0, 4));
  await expect(mode(page)).toHaveText("COMMAND");
  await expect(cmdline(page)).toHaveText(`${prompt} `);
  await press(page, ...keys.slice(4, -1));
  await expect(cmdline(page)).toHaveText(
    `${prompt}${keys.slice(4, -1).join("")} `,
  );
  await press(page, "Escape");
  await expect(mode(page)).toHaveText("NORMAL");
  expect(await lines(page)).toEqual(before);
  await press(page, ...keys);
  await expect(mode(page)).toHaveText("NORMAL");
  await expect(cmdline(page)).toHaveCount(0);
});

test("a selection is surrounded with S", async ({ page }) => {
  await seedRandom(page, 4);
  await presetSettings(page, {
    groups: ["surround", "visual-char", "visual-block", "word-motions"],
  });
  await open(page);
  const keys = await reach(page, /S.$/);
  await press(page, ...keys.slice(0, -1));
  // The region stays shown while the key for it is awaited.
  await expect(page.locator(".selected").first()).toBeVisible();
  await press(page, ...keys.slice(-1));
  await expect(page.locator(".selected")).toHaveCount(0);
});

test("the plugins are Neovim's, so Vim does not offer them", async ({
  page,
}) => {
  await presetSettings(page, { groups: ["basic-movement", "surround"] });
  await open(page);
  const plugins = page.locator(".bar-category", { hasText: /^plugins$/ });
  await plugins.click();
  const picker = page.getByRole("dialog", { name: "plugins skills" });
  await expect(
    picker.getByRole("checkbox", { name: "surround" }),
  ).toBeChecked();
  await page.keyboard.press("Escape");
  await page
    .getByTestId("flavor-toggle")
    .getByRole("radio", { name: "vim", exact: true })
    .click();
  await expect(plugins).toHaveCount(0);
  await expect(page.getByTestId("idle")).toHaveCount(0);
});

test("the skill categories fit narrow screens", async ({ page }) => {
  for (const width of [375, 600, 1280]) {
    await page.setViewportSize({ width, height: 760 });
    await presetSettings(page, { groups: ["surround"] });
    await open(page);
    for (const button of await page.locator(".bar-category").all()) {
      const box = (await button.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  }
});
